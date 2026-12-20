package com.openodeon.scan.golden

import android.app.Application
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import com.dropbox.differ.SimpleImageComparator
import com.github.takahirom.roborazzi.RoborazziOptions
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.core.CheckInAdmits
import com.openodeon.core.CheckInOutcome
import com.openodeon.core.PriorScan
import com.openodeon.core.ScanConnectivity
import com.openodeon.core.ScanCounts
import com.openodeon.core.ScanDecidedBy
import com.openodeon.core.ScanDevice
import com.openodeon.core.ScanEdition
import com.openodeon.core.ScanList
import com.openodeon.core.ScanProfile
import com.openodeon.core.ScanResult
import com.openodeon.core.ScanStatus
import com.openodeon.scan.Phase
import com.openodeon.scan.ScanState
import com.openodeon.scan.Screen
import com.openodeon.scan.ShownResult
import com.openodeon.scan.ui.Formats
import com.openodeon.scan.ui.ListsScreen
import com.openodeon.scan.ui.ResultOverlay
import com.openodeon.scan.ui.ScanTheme
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Instant
import java.time.ZoneId

/**
 * Two of openodeon Scan's screens as a gate sees them, in English: the result of a ticket already
 * used, with its first scan, and the lists. `scripts/test.sh --record` writes
 * scan/src/test/snapshots/.
 */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class, qualifiers = "en-w411dp-h891dp-xhdpi")
class ScanGoldenTest {
    @get:Rule val compose = createComposeRule()

    private val options = RoborazziOptions(
        compareOptions = RoborazziOptions.CompareOptions(imageComparator = SimpleImageComparator(maxDistance = 0.02f)),
    )
    private val formats = Formats(ZoneId.of("Europe/Paris"))
    private fun ms(s: String) = Instant.parse(s).toEpochMilli()
    private val now = ms("2027-07-09T18:00:00Z")

    private val device = ScanDevice("d1", "e1", "ed1", "Door 1", "North", ScanProfile.NAMES, emptyList(), ms("2027-07-18T22:00:00Z"))
    private val status = ScanStatus(device, ScanConnectivity.Online, now - 120_000, 0u, ms("2027-07-18T22:00:00Z"))
    private val lists = listOf(
        ScanList("l1", null, true, CheckInAdmits.Session(7u), "s1", "Opening night: Lee Fields", ms("2027-07-09T19:00:00Z"), null, "Main stage", false, null, ms("2027-07-09T17:00:00Z"), ms("2027-07-09T23:00:00Z"), false),
        ScanList("l2", "Friday", false, CheckInAdmits.Day("2027-07-09"), null, null, null, null, null, false, null, null, null, true),
        ScanList("l3", null, true, CheckInAdmits.Session(8u), "s2", "Late show", ms("2027-07-09T23:30:00Z"), null, "Dub club", false, null, ms("2027-07-09T22:30:00Z"), ms("2027-07-10T02:00:00Z"), false),
        ScanList("l4", null, true, CheckInAdmits.Session(9u), "s3", "Matinee", ms("2027-07-09T11:00:00Z"), null, "Tent", true, null, ms("2027-07-09T10:00:00Z"), ms("2027-07-09T14:00:00Z"), false),
        // The automatic list of an edition that sells passes: no name.
        ScanList("l5", null, true, CheckInAdmits.Edition, null, null, null, null, null, false, null, null, null, false),
        ScanList("l6", null, false, CheckInAdmits.Day("2027-07-10"), null, null, null, null, null, false, null, null, null, false),
    )
    private val paired = ScanState(
        phase = Phase.Paired,
        status = status,
        edition = ScanEdition("ed1", "e1", "Europe/Paris", "06:00", "2027-07-08", "2027-07-11", null),
        lists = lists,
        screen = Screen.Scanner,
        listId = "l1",
        counts = ScanCounts("l1", 312u, 1200u, emptyList()),
    )

    private fun result(outcome: CheckInOutcome, first: PriorScan? = null, count: UInt = 0u) = ShownResult(
        1,
        ScanResult(
            outcome, ScanDecidedBy.Server, "n1", outcome == CheckInOutcome.OK, false, "t1", "seed", 1u.toUShort(), "Concert", null, "s1",
            "Opening night: Lee Fields", "Ada Lovelace", "K7QX", first, count, 312u,
        ),
    )

    private fun shot(name: String, content: @Composable () -> Unit) {
        compose.setContent {
            ScanTheme {
                Surface(Modifier.fillMaxSize().testTag("golden"), color = MaterialTheme.colorScheme.background) { content() }
            }
        }
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/$name.png", roborazziOptions = options)
    }

    @Test fun resultAlreadyUsed() = shot("result-already-used") {
        ResultOverlay(result(CheckInOutcome.ALREADY_USED, first = PriorScan(ms("2027-07-09T17:42:00Z"), "Door 2 (South)"), count = 2u), formats) {}
    }

    @Test fun lists() = shot("lists") { ListsScreen(paired.copy(screen = Screen.Lists, listId = null), now, formats, {}, {}, {}) }
}
