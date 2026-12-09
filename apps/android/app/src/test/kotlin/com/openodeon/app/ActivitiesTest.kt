package com.openodeon.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.blocks.ActivityModel
import com.openodeon.app.blocks.CollectionPart
import com.openodeon.app.blocks.CollectionValues
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.SessionModel
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeEach
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.navigation.Links
import com.openodeon.app.navigation.Route
import com.openodeon.core.CollectionFieldValue
import com.openodeon.core.CollectionScalarValue
import com.openodeon.core.Credit
import com.openodeon.core.presentActivityFields
import com.openodeon.generated.ActivityParticipant
import com.openodeon.generated.SessionBilling
import com.openodeon.generated.SessionParticipant
import java.time.ZoneId
import java.util.Locale

/**
 * Activities in the app over the schema's fixtures: a session's headliners, support, minimum age
 * and line, an activity's facts, fields (through the core's `presentActivityFields`) and roles,
 * and the links that open an activity.
 */
class ActivitiesTest {
    private val lookups = SchemaFixtures.lookups()
    private val sessions = SchemaFixtures.feeds["sessions"]!!.decodeEach(ItemTypes.sessions).associateBy { it.id }
    private val formats = Formats(Locale.ENGLISH, ZoneId.of("Europe/Paris"), true, "06:00")
    private val words = SessionModel.Words(
        list = { it.joinToString(" and ") },
        with = { "with $it" },
        presentedWith = { "Presented with $it" },
        times = { "$it times" },
    )

    private fun session(n: Int) = sessions["5e550000-0000-4000-8000-0000000000%02d".format(n)]!!

    private val choir = "ac710000-0000-4000-8000-000000000003"
    private val opera = "ac710000-0000-4000-8000-000000000004"
    private val show = "ac770000-0000-4000-8000-000000000002"

    @Test
    fun presentActivityFieldsGivesTheTypesFieldsWithCreditsThroughTheBinding() {
        val fields = presentActivityFields(
            """{"type":"object","properties":{"country":{"type":"string","title":"Country"},"credits":{"type":"array","title":"Credits","x-odeon-credits":true,"items":{"type":"object","properties":{"role":{"type":"string"},"names":{"type":"array","items":{"type":"string"}}}}}},"x-odeon-order":["credits","country"]}""",
            """{"country":"France","credits":[{"role":"Director","names":["Lena Aubry"]},{"role":"Cast","names":["Jeanne Folie","Ada Renard"]},{"role":"","names":["Nobody"]}]}""",
        )
        assertEquals(listOf("credits", "country"), fields.map { it.name })
        assertEquals(
            CollectionFieldValue.Credits(listOf(Credit("Director", listOf("Lena Aubry")), Credit("Cast", listOf("Jeanne Folie", "Ada Renard")))),
            fields[0].value,
        )
        assertEquals(CollectionFieldValue.Single(CollectionScalarValue.Text("France")), fields[1].value)
        // No type, or no schema: no fields.
        assertEquals(emptyList<Any>(), presentActivityFields("null", """{"country":"France"}"""))
    }

    @Test
    fun anActivitysFieldsAreItsTypesWithEachCreditARowOfItsOwn() {
        val a = lookups.activities[choir]!!
        val type = lookups.activityTypes[show]!!
        assertEquals(type, SessionModel.type(a, lookups))
        val entries = CollectionValues.entries(ActivityModel.fields(a, type), formats, emptyMap())
        assertEquals(listOf("Country" to "France", "Conductor" to "Inès Laurent"), entries.map { e -> e.label to (e.parts.single() as CollectionPart.Text).text })
        assertEquals(emptyList<Any>(), ActivityModel.fields(a, null))
    }

    @Test
    fun anActivitysFactsSummaryAndRoles() {
        val a = lookups.activities[opera]!!
        val length = formats.duration(150)
        assertEquals(listOf(length, "8+"), ActivityModel.facts(a, lookups, formats) { "$it+" })
        assertEquals(listOf(length), ActivityModel.facts(a, lookups, formats, age = null))
        assertEquals("Show · $length", ActivityModel.summary(a, SessionModel.type(a, lookups), formats))
        // Aurore leads the opera: the role's label is the type's.
        val aurore = "9a470000-0000-4000-8000-000000000003"
        assertEquals(listOf<Pair<String?, List<String>>>("Lead" to listOf(aurore)), ActivityModel.participantGroups(a, lookups))
        assertEquals(listOf(opera), ActivityModel.of(aurore, lookups).map { it.first.id })
        assertEquals(listOf("Lead"), ActivityModel.of(aurore, lookups).single().second)
        assertNull(ActivityModel.roleLabel("gone", SessionModel.type(a, lookups)))
        // A heading per role in the type's order, a participant under each of theirs; no role, or one the type no longer has, last.
        val talk = lookups.activities["ac710000-0000-4000-8000-000000000001"]!!
        val ids = lookups.participants.keys.toList()
        val mixed = talk.copy(
            participants = listOf(
                ActivityParticipant(ids[0], "moderator"), ActivityParticipant(ids[1], "speaker"), ActivityParticipant(ids[0], "speaker"),
                ActivityParticipant(ids[2]), ActivityParticipant(ids[2], "gone"), ActivityParticipant("nobody", "speaker"),
            ),
        )
        assertEquals(
            listOf<Pair<String?, List<String>>>("Speaker" to listOf(ids[1], ids[0]), "Moderator" to listOf(ids[0]), null to listOf(ids[2])),
            ActivityModel.participantGroups(mixed, lookups),
        )
    }

    @Test
    fun aSessionsHeadlinersSupportAndMinimumAge() {
        val double = session(13)
        assertEquals(listOf("9a470000-0000-4000-8000-000000000001"), SessionModel.headliners(double))
        assertEquals(listOf("9a470000-0000-4000-8000-000000000003"), SessionModel.support(double))
        // Nobody billed headliner: everyone headlines, and nobody is support.
        val unbilled = double.copy(participants = double.participants!!.map { it.copy(billing = SessionBilling.Support) })
        assertEquals(2, SessionModel.headliners(unbilled).size)
        assertEquals(emptyList<String>(), SessionModel.support(unbilled))
        // Its own minimum age, else the highest of its activities'.
        val opera = session(8).copy(activityIds = listOf(choir, opera))
        assertEquals(8, SessionModel.minimumAge(opera, lookups))
        assertEquals(16, SessionModel.minimumAge(opera.copy(minimumAge = 16), lookups))
        assertNull(SessionModel.minimumAge(session(8), lookups))
    }

    @Test
    fun aParticipantIsOnTheSessionsOfTheActivitiesTheyTakePartIn() {
        val aurore = "9a470000-0000-4000-8000-000000000003"
        // The opera names nobody itself: Aurore, its lead, is on it through the activity.
        val night = session(8).copy(id = "night", activityIds = listOf(opera), participants = null)
        assertEquals(listOf(aurore), SessionModel.participantIds(night, lookups.activities))
        // Its own participants first, then the activities', each once.
        val double = session(13).copy(activityIds = listOf(opera))
        assertEquals(listOf("9a470000-0000-4000-8000-000000000001", aurore), SessionModel.participantIds(double, lookups.activities))
        val theirs = SessionModel.byParticipant(listOf(night, double), lookups.activities)
        assertEquals(listOf("night", double.id), theirs[aurore]!!.map { it.id })
        // Without the activity in the lookups, only the session's own participants.
        assertEquals(emptyList<String>(), SessionModel.participantIds(night, emptyMap()))
    }

    @Test
    fun aRowSaysItsPlaceLabelWhoElseIsOnAndHowManyTimes() {
        // Midnight Choir is on twice: alone, then at the closing concert.
        assertEquals(2, lookups.sessionCounts[choir])
        assertEquals("Main stage · 2 times", SessionModel.line(session(8), "Main stage", lookups, words))
        assertEquals("Main stage", SessionModel.line(session(8), "Main stage", lookups, words, countTimes = false))
        // Titled by its activity, its label beside it: its participants are "with", never its label.
        assertEquals("Closing concert · with Les Étoiles · 2 times", SessionModel.line(session(9), null, lookups, words))
        // Titled by its headliner: the support is "with".
        assertEquals("Main stage · with Aurore", SessionModel.line(session(13), "Main stage", lookups, words))
        // On an activity's screen: what else the session presents.
        val double = session(8).copy(activityIds = listOf(choir, opera))
        assertEquals("Presented with Summer opera", SessionModel.line(double, null, lookups, words, about = choir, countTimes = false))
        assertNull(SessionModel.line(session(1), null, lookups, words))
    }

    @Test
    fun aLabelOnlyRowOpensNothingAndAnActivitysRowOpensTheSession() {
        assertNull(Destination.opening(session(1)))
        assertEquals(Destination.Session(session(8).id), Destination.opening(session(8)))
        // One headliner and nothing else: their screen stands for the session's.
        assertEquals(Destination.Participant("9a470000-0000-4000-8000-000000000001"), Destination.opening(session(3)))
        assertEquals(
            Destination.Session(session(13).id),
            Destination.opening(session(13).copy(participants = listOf(SessionParticipant("9a470000-0000-4000-8000-000000000001", SessionBilling.Headliner), SessionParticipant("x", SessionBilling.Support)))),
        )
    }

    @Test
    fun anActivityIsOpenedByLinksPushAndMarkdown() {
        assertEquals(AppLink.To(Destination.Activity(choir)), AppLinks.fromTarget("activity/$choir"))
        assertEquals(AppLink.To(Destination.Activity(choir)), AppLinks.fromWebTarget("activity/$choir/more"))
        assertEquals(Destination.Activity(choir), Links.markdown("activity:$choir"))
        assertEquals(Route.Activity(choir), Route.of(Destination.Activity(choir)))
        assertEquals(Route.Activity(choir), Route.of("activity:$choir"))
        val config = LinkConfig(hosts = listOf("fest.example"), path = "/app")
        assertEquals("https://fest.example/app/activity/$choir", AppLinks.webUri(config, Destination.Activity(choir)))
    }
}
