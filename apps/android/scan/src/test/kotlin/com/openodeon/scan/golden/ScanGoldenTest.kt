package com.openodeon.scan.golden

import android.app.Application
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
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
import com.openodeon.core.ScanLocalReason
import com.openodeon.core.ScanOwnScan
import com.openodeon.core.ScanProfile
import com.openodeon.core.ScanResult
import com.openodeon.core.ScanStatus
import com.openodeon.core.ScanTicketMatch
import com.openodeon.core.ScanUnpairReason
import com.openodeon.core.TicketRecordState
import com.openodeon.scan.PairingProblem
import com.openodeon.scan.PairingUi
import com.openodeon.scan.Phase
import com.openodeon.scan.RecentScan
import com.openodeon.scan.ScanState
import com.openodeon.scan.Screen
import com.openodeon.scan.SearchUi
import com.openodeon.scan.ShownResult
import com.openodeon.scan.ui.CameraAccess
import com.openodeon.scan.ui.DeviceScreen
import com.openodeon.scan.ui.Formats
import com.openodeon.scan.ui.ListsScreen
import com.openodeon.scan.ui.PairingActions
import com.openodeon.scan.ui.PairingScreen
import com.openodeon.scan.ui.ResultOverlay
import com.openodeon.scan.ui.ScanTheme
import com.openodeon.scan.ui.ScannerActions
import com.openodeon.scan.ui.ScannerScreen
import com.openodeon.scan.ui.SearchScreen
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.Instant
import java.time.ZoneId

/**
 * openodeon Scan's screens as a gate sees them: the result of every kind (ok, ok with the type's
 * check-in text, already used with its first scan, refused, a test ticket, decided on the device),
 * pairing after a revocation, the lists, the scanner with its header offline, the device and
 * search. In English, and the result and lists at twice the font size. The camera is a black
 * stand-in. `scripts/test.sh --record` writes scan/src/test/snapshots/.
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

    private fun result(
        outcome: CheckInOutcome,
        decided: ScanDecidedBy = ScanDecidedBy.Server,
        checkInText: String? = null,
        holder: String? = "Ada Lovelace",
        first: PriorScan? = null,
        count: UInt = 0u,
        queued: Boolean = false,
    ) = ShownResult(
        1,
        ScanResult(
            outcome, decided, "n1", outcome == CheckInOutcome.OK, queued, "t1", "seed", 1u.toUShort(), "Concert", checkInText, "s1",
            "Opening night: Lee Fields", holder, holder?.let { "K7QX" }, first, count, 312u,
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

    private fun overlay(name: String, r: ShownResult) = shot("result-$name") { ResultOverlay(r, formats) {} }

    @Test fun resultOk() = overlay("ok", result(CheckInOutcome.OK))

    @Test fun resultCheckInText() = overlay("check-in-text", result(CheckInOutcome.OK, checkInText = "Check student card"))

    @Test fun resultAlreadyUsed() = overlay(
        "already-used",
        result(CheckInOutcome.ALREADY_USED, first = PriorScan(ms("2027-07-09T17:42:00Z"), "Door 2 (South)"), count = 2u),
    )

    @Test fun resultRefused() = overlay("wrong-list", result(CheckInOutcome.WRONG_LIST, holder = null))

    @Test fun resultUnknown() = overlay("unknown", ShownResult(1, result(CheckInOutcome.UNKNOWN).result.copy(typeName = null, sessionTitle = null, holderName = null, orderCode = null)))

    @Test fun resultTest() = overlay("test", result(CheckInOutcome.TEST, holder = null))

    @Test fun resultOnDevice() = overlay("on-device", result(CheckInOutcome.OK, ScanDecidedBy.Device(ScanLocalReason.NO_ANSWER), holder = null, queued = true))

    @Config(qualifiers = "en-w411dp-h891dp-xhdpi", fontScale = 2f)
    @Test fun resultLargeText() = overlay("already-used-large", result(CheckInOutcome.ALREADY_USED, first = PriorScan(ms("2027-07-09T17:42:00Z"), "Door 2 (South)"), count = 2u))

    @Test fun pairingAfterRevocation() = shot("pairing") {
        PairingScreen(PairingUi(problem = PairingProblem.Unpaired(ScanUnpairReason.REVOKED)), CameraAccess.Unknown, false, PairingActions()) {}
    }

    @Test fun lists() = shot("lists") { ListsScreen(paired.copy(screen = Screen.Lists, listId = null), now, formats, {}, {}, {}) }

    @Config(qualifiers = "en-w411dp-h891dp-xhdpi", fontScale = 2f)
    @Test fun listsLargeText() = shot("lists-large") { ListsScreen(paired.copy(screen = Screen.Lists, listId = null), now, formats, {}, {}, {}) }

    @Test fun scannerOffline() = shot("scanner-offline") {
        val offline = paired.copy(
            status = status.copy(connectivity = ScanConnectivity.Offline, lastSyncAtMs = now - 4 * 60_000, queued = 3u),
            counts = ScanCounts("l1", 41u, null, emptyList()),
            recent = listOf(RecentScan(ScanOwnScan("n1", "l1", now - 60_000, "t1"), "Ada Lovelace · Concert")),
        )
        ScannerScreen(offline, now, formats, ScannerActions()) { m -> Box(m.background(Color(0xFF202020))) }
    }

    /** The automatic edition-wide list, which has no name. */
    @Test fun scannerEdition() = shot("scanner-edition") {
        ScannerScreen(paired.copy(listId = "l5", counts = ScanCounts("l5", 980u, null, emptyList())), now, formats, ScannerActions()) { m -> Box(m.background(Color(0xFF202020))) }
    }

    @Test fun device() = shot("device") { DeviceScreen(paired.copy(screen = Screen.Device), formats, "0.1.0", {}, {}) }

    @Test fun search() = shot("search") {
        val matches = listOf(
            ScanTicketMatch("t1", TicketRecordState.VALID, 1u.toUShort(), "Concert", null, "s1", "Opening night", "Ada Lovelace", "K7QX", emptyList()),
            ScanTicketMatch("t2", TicketRecordState.VALID, 1u.toUShort(), "Concert", null, "s1", "Opening night", "Ada Byron", "K7QY", listOf(PriorScan(ms("2027-07-09T17:42:00Z"), "Door 2 (South)"))),
            ScanTicketMatch("t3", TicketRecordState.CANCELLED, 2u.toUShort(), "Student", null, "s1", "Opening night", "Adam Smith", "P2RT", emptyList()),
        )
        SearchScreen(paired.copy(screen = Screen.Search, search = SearchUi(query = "ada", matches = matches)), formats, {}, {}, {})
    }
}
