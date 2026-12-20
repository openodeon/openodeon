package com.openodeon.app.golden

import android.app.Application
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.unit.dp
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.Fixtures
import com.openodeon.app.SchemaFixtures
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.content.ContentSource
import com.openodeon.app.sync.Feeds
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.tickets.Availability
import com.openodeon.app.tickets.ClaimStatus
import com.openodeon.app.tickets.DeviceTicket
import com.openodeon.app.tickets.LocalTickets
import com.openodeon.app.tickets.PassSession
import com.openodeon.app.tickets.TicketsState
import com.openodeon.app.ui.PassBookingView
import com.openodeon.app.ui.PassOption
import com.openodeon.app.ui.SessionTicketButton
import com.openodeon.app.ui.SessionTickets
import com.openodeon.app.ui.TicketsPage
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.SessionUpsert
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.time.ZoneId

/**
 * Tickets in the event's app: My tickets in its three groups with a claim's note, and a session's
 * ticket button, its tickets and "Book with my pass" in each state. In English.
 * `scripts/test.sh --record` writes src/test/snapshots/tickets/.
 */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class)
class TicketGoldenTest {
    @get:Rule val compose = createComposeRule()

    private val event = SchemaFixtures.event.copy(ticketsUrl = "https://festival.example/tickets", ticketsCurrency = "EUR")

    /** The fixture feeds with a day ticket on sale later and one with few left, and `ticketTypes()` over them. */
    private val content: ContentSource = run {
        val base = SchemaFixtures.content()
        val extra = listOf(
            Fixtures.obj("id" to "day-sat", "name" to "Saturday", "description" to "Saturday only, every stage.", "kind" to "admission", "scope" to "days", "days" to listOf("2027-07-10"), "price" to 6500, "position" to 2, "status" to "published", "schemaVersion" to 1, "updatedAt" to "2027-07-01T00:00:00Z"),
            Fixtures.obj("id" to "day-sun", "name" to "Sunday", "kind" to "admission", "scope" to "days", "days" to listOf("2027-07-11"), "price" to 6500, "saleFrom" to "2027-07-10T16:00:00Z", "position" to 3, "status" to "published", "schemaVersion" to 1, "updatedAt" to "2027-07-01T00:00:00Z"),
            Fixtures.obj("id" to "kids", "name" to "Under 12", "kind" to "admission", "scope" to "edition", "price" to 0, "position" to 4, "status" to "published", "schemaVersion" to 1, "updatedAt" to "2027-07-01T00:00:00Z"),
            Fixtures.obj("id" to "adult", "name" to "Adult", "kind" to "admission", "scope" to "session", "price" to 1200, "position" to 5, "status" to "published", "schemaVersion" to 1, "updatedAt" to "2027-07-01T00:00:00Z"),
            Fixtures.obj("id" to "reduced", "name" to "Reduced", "description" to "Students and over 65s, with proof at the door.", "kind" to "admission", "scope" to "session", "price" to 800, "position" to 6, "status" to "published", "schemaVersion" to 1, "updatedAt" to "2027-07-01T00:00:00Z"),
            Fixtures.obj("id" to "front", "name" to "Front row", "kind" to "admission", "scope" to "session", "price" to 2500, "position" to 7, "status" to "published", "schemaVersion" to 1, "updatedAt" to "2027-07-01T00:00:00Z"),
        )
        object : ContentSource by base {
            override fun ticketTypes(): List<JsonElement> = SchemaFixtures.feeds.getValue(Feeds.TICKET_TYPES) + JsonArray(extra)
        }
    }

    private val availability = Availability(
        open = true,
        sessions = mapOf(
            "s-few" to Availability.SessionState("fewLeft"),
            "s-checkout" to Availability.SessionState("inCheckout"),
            "s-sheet" to Availability.SessionState("fewLeft", mapOf("adult" to "fewLeft", "front" to "soldOut")),
        ),
        ticketTypes = mapOf("day-sat" to "fewLeft", "kids" to "soldOut"),
        fetchedAt = 1,
    )

    private fun ticket(id: String, vararg pairs: Pair<String, Any?>): DeviceTicket = DeviceTicket.decode(
        Fixtures.obj("id" to id, "ticketTypeId" to "t", "name" to "Day ticket", "state" to "valid", "test" to false, "price" to 1200, "orderCode" to "K7Q2MX", "capability" to "manage", "personalized" to false, *pairs).toString(),
    )!!

    private fun session(id: String, title: String, start: String, end: String, place: String? = "Main stage", cancelled: Boolean = false) =
        mapOf("id" to id, "title" to title, "startsAt" to start, "endsAt" to end, "placeName" to place, "cancelled" to cancelled)

    private val pass = ticket("pass", "name" to "Festival pass", "holderName" to "Ana Ruiz", "personalized" to true, "secret" to "PASS0123456789ABCDEFGHIJKLMNOPQRSTUV", "pass" to mapOf("uses" to 2, "maxUses" to 5, "usesLeft" to 3), "shareUrl" to "https://festival.example/ticket/pass.m.x")
    private val tickets = listOf(
        ticket("t-sat", "sessionId" to "s1", "name" to "Adult", "holderName" to "Ana Ruiz", "secret" to "6BFOXN*TS0BI\$ZD.P9KM+5W6W0A1", "session" to session("s1", "Midnight Orchestra", "2027-07-10T20:00:00Z", "2027-07-10T21:30:00Z"), "shareUrl" to "https://festival.example/ticket/x"),
        ticket("b1", "sessionId" to "s2", "name" to "Adult", "bookedWith" to "pass", "secret" to "BOOKING0123456789", "session" to session("s2", "Lake Choir", "2027-07-11T15:00:00Z", "2027-07-11T16:00:00Z", "Lake stage")),
        pass,
        ticket("day", "name" to "Saturday", "secret" to "DAY0123456789", "test" to true),
        ticket("t-old", "sessionId" to "s0", "name" to "Adult", "secret" to "OLD0123456789", "session" to session("s0", "Opening night", "2027-07-09T20:00:00Z", "2027-07-09T22:00:00Z")),
        ticket("t-cancel", "sessionId" to "s3", "name" to "Adult", "state" to "cancelled", "session" to session("s3", "Sunset Duo", "2027-07-11T19:00:00Z", "2027-07-11T20:00:00Z")),
        ticket("t-moved", "sessionId" to "s4", "name" to "Adult", "secret" to "MOVED0123", "session" to session("s4", "Brass Night", "2027-07-11T21:00:00Z", "2027-07-11T22:00:00Z", cancelled = true)),
    )

    private val state = TicketsState(loaded = true, emailAvailable = true, tickets = tickets, claim = ClaimStatus.Done(listOf("t-sat", "pass")), availability = availability)

    private fun render(name: String, body: @Composable () -> Unit) {
        compose.setContent {
            val env = BlockEnv(
                content = content,
                lookups = SchemaFixtures.lookups(),
                event = event,
                locale = LocalConfiguration.current.locales[0],
                zone = ZoneId.of(event.timeZone),
                moment = Moment.During,
                now = { SchemaFixtures.now },
                live = false,
                loadImages = false,
                playVideo = false,
                drawMaps = false,
            )
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env, LocalTickets provides state) {
                    Surface(Modifier.fillMaxSize().testTag("golden"), color = MaterialTheme.colorScheme.background) { body() }
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/tickets/$name.png", roborazziOptions = goldenOptions)
    }

    @Test
    @Config(qualifiers = "en-w411dp-h2000dp-xhdpi")
    fun myTickets() = render("my-tickets-en") { TicketsPage(isRoot = false, PaddingValues()) }

    private fun sessionItem(id: String, vararg pairs: Pair<String, Any?>): SessionUpsert = OpenodeonJson.decodeFromString(
        SessionUpsert.serializer(),
        Fixtures.obj("id" to id, "title" to "Show", "schemaVersion" to 1, "position" to 0, "status" to "published", "updatedAt" to "2027-07-01T00:00:00Z", "sellsNatively" to true, "saleUntil" to "2027-07-11T20:00:00Z", "availability" to "onSale", *pairs).toString(),
    )

    private fun option(state: String, vararg pairs: Pair<String, Any?>) = PassOption(
        pass,
        OpenodeonJson.decodeFromString(PassSession.serializer(), Fixtures.obj("session" to mapOf("id" to "s1", "cancelled" to false), "state" to state, *pairs).toString()),
    )

    /** A session's ticket parts in every state, one under the other, each named for the reviewer. */
    @Test
    @Config(qualifiers = "en-w411dp-h2600dp-xhdpi")
    fun sessionStates() = render("session-en") {
        val cases: List<Pair<String, @Composable () -> Unit>> = listOf(
            "on sale" to { SessionTicketButton(sessionItem("s-on"), null) },
            "few left" to { SessionTicketButton(sessionItem("s-few"), null) },
            "in checkouts" to { SessionTicketButton(sessionItem("s-checkout"), null) },
            "sold out" to { SessionTicketButton(sessionItem("s-sold", "availability" to "soldOut"), null) },
            "coming soon" to { SessionTicketButton(sessionItem("s-soon", "onSaleAt" to "2027-07-10T18:00:00Z"), null) },
            "not native" to { SessionTicketButton(sessionItem("s-ext", "sellsNatively" to false), "https://tickets.example/x") },
            "held tickets" to { SessionTickets("s1") },
            "bookable" to { PassBookingView(listOf(option("bookable")), offline = false, busy = false, refused = null, onBook = {}, onCancel = { _, _ -> }) },
            "booked" to { PassBookingView(listOf(option("booked", "bookingId" to "b1")), offline = false, busy = false, refused = null, onBook = {}, onCancel = { _, _ -> }) },
            "overlaps" to { PassBookingView(listOf(option("overlaps", "conflict" to mapOf("bookingId" to "b1", "sessionId" to "s2", "title" to "Lake Choir", "startsAt" to "2027-07-11T15:00:00Z"))), offline = false, busy = false, refused = null, onBook = {}, onCancel = { _, _ -> }) },
            "no uses left" to { PassBookingView(listOf(option("noUsesLeft")), offline = false, busy = false, refused = null, onBook = {}, onCancel = { _, _ -> }) },
            "closed" to { PassBookingView(listOf(option("closed")), offline = false, busy = false, refused = null, onBook = {}, onCancel = { _, _ -> }) },
            "offline" to { PassBookingView(null, offline = true, busy = false, refused = null, onBook = {}, onCancel = { _, _ -> }) },
            "several passes" to { PassBookingView(listOf(option("bookable"), option("soldOut")), offline = false, busy = false, refused = "sold_out", onBook = {}, onCancel = { _, _ -> }) },
        )
        Column(Modifier.fillMaxWidth().padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            cases.forEachIndexed { i, (label, view) ->
                if (i > 0) HorizontalDivider()
                // The case's name, for whoever reviews the image; not app text.
                Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.outline, modifier = Modifier.padding(horizontal = 8.dp)) // i18n-ignore
                view()
            }
        }
    }
}
