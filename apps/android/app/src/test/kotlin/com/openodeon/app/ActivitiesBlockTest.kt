package com.openodeon.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.blocks.ActivitiesModel
import com.openodeon.app.blocks.FilterOption
import com.openodeon.app.blocks.Formats
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeEach
import com.openodeon.generated.DataQuery
import com.openodeon.generated.DataQueryFilter
import com.openodeon.generated.QuerySource
import com.openodeon.generated.QueryWhen
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/**
 * `activities@1` over the schema's fixtures (Saturday 10 July 2027, 14:00 in Paris): each
 * activity's when line (next, on now, untimed, cancelled, a finished edition), the filters, their
 * options, picks and counts, and the grouping by type.
 */
class ActivitiesBlockTest {
    private val lookups = SchemaFixtures.lookups()
    private val formats = Formats(Locale.ENGLISH, ZoneId.of("Europe/Paris"), true, "06:00")
    private val words = ActivitiesModel.Words(now = "Now", days = { a, b -> "$a – $b" })
    private val sessions = SchemaFixtures.feeds["sessions"]!!.decodeEach(ItemTypes.sessions).sortedBy { it.startsAt ?: "~" }
    private val byActivity = ActivitiesModel.byActivity(sessions)
    private val activities = SchemaFixtures.feeds["activities"]!!.decodeEach(ItemTypes.activities).sortedBy { it.position }
    private val place = { id: String -> lookups.places[id]?.name }

    private val making = "ac710000-0000-4000-8000-000000000001"
    private val sound = "ac710000-0000-4000-8000-000000000002"
    private val choir = "ac710000-0000-4000-8000-000000000003"
    private val opera = "ac710000-0000-4000-8000-000000000004"
    private val talk = "ac770000-0000-4000-8000-000000000001"
    private val show = "ac770000-0000-4000-8000-000000000002"
    private val electronic = "7a900000-0000-4000-8000-000000000001"
    private val mainStage = "91ace000-0000-4000-8000-000000000003"
    private val tent = "91ace000-0000-4000-8000-000000000005"

    private fun line(id: String, now: Instant = SchemaFixtures.now, theirs: List<com.openodeon.generated.SessionUpsert> = byActivity[id].orEmpty()) =
        ActivitiesModel.whenLine(theirs, now, formats, words, place)

    private fun facts(now: Instant = SchemaFixtures.now) = ActivitiesModel.facts(activities, byActivity, now, formats, words, place)

    @Test
    fun theWhenLineIsTheNextSessionNotOverWithItsPlaceLast() {
        assertEquals("Sat 10 · 16:00 · Talks tent", line(sound))
        // Twice on: the first that is not over.
        assertEquals("Sat 10 · 23:30 · Main stage", line(choir))
        assertEquals("Sun 11 · 20:00 · Main stage", line(choir, Instant.parse("2027-07-10T23:00:00Z")))
        // Its one session is over: that session still says when it was.
        assertEquals("Fri 9 · 17:00 · Talks tent", line(making))
        // No session: no line.
        assertNull(line(opera))
    }

    @Test
    fun whileItsSessionRunsTheLineSaysNow() {
        assertEquals("Now · Talks tent", line(sound, Instant.parse("2027-07-10T14:30:00Z")))
        val placeless = byActivity.getValue(sound).map { it.copy(placeId = null) }
        assertEquals("Now", line(sound, Instant.parse("2027-07-10T14:30:00Z"), placeless))
    }

    @Test
    fun aFinishedEditionShowsItsDaysNeverANextOne() {
        val after = Instant.parse("2027-08-01T12:00:00Z")
        assertEquals("Sat 10 – Sun 11", line(choir, after))
        assertEquals("Sat 10 · 16:00 · Talks tent", line(sound, after))
    }

    @Test
    fun cancelledAndPostponedSessionsAreSkippedAndUntimedOnesCountByTheirDay() {
        val (first, second) = byActivity.getValue(choir)
        assertEquals("Sun 11 · 20:00 · Main stage", line(choir, theirs = listOf(first.copy(cancelledAt = "2027-07-01T00:00:00Z"), second)))
        assertEquals("Sun 11 · 20:00 · Main stage", line(choir, theirs = listOf(first.copy(postponedAt = "2027-07-01T00:00:00Z"), second)))
        // Every session cancelled: its days, as after the edition.
        val cancelled = listOf(first, second).map { it.copy(cancelledAt = "2027-07-01T00:00:00Z") }
        assertEquals("Sat 10 – Sun 11", line(choir, theirs = cancelled))
        // Untimed on today's festival day: on, without a time.
        val untimed = first.copy(startsAt = null, endsAt = null, day = "2027-07-10")
        assertEquals("Sat 10 · Main stage", line(choir, theirs = listOf(untimed)))
        assertEquals("Sat 10 · Main stage", line(choir, Instant.parse("2027-08-01T12:00:00Z"), listOf(untimed)))
        // Neither a time nor a day: no line.
        assertNull(line(choir, theirs = listOf(first.copy(startsAt = null, endsAt = null, day = null))))
    }

    @Test
    fun factsCountTimesDaysAndPlaces() {
        val f = facts()
        assertEquals(2, f.getValue(choir).times)
        assertEquals(listOf("2027-07-10", "2027-07-11"), f.getValue(choir).days.map { it.toString() })
        assertEquals(listOf(mainStage), f.getValue(choir).places)
        assertEquals(0, f.getValue(opera).times)
    }

    @Test
    fun theFiltersOfferWhatTheActivitiesHoldInOrder() {
        val f = facts()
        assertEquals(listOf("Talk", "Show"), ActivitiesModel.typeOptions(activities, lookups).map { it.label })
        assertEquals(listOf("Main stage", "Talks tent"), ActivitiesModel.placeOptions(f.values, lookups).map { it.label })
        assertEquals(listOf("2027-07-09", "2027-07-10", "2027-07-11"), ActivitiesModel.dayOptions(f.values, formats).map { it.value })
    }

    private val props = com.openodeon.generated.ActivitiesProps(
        query = DataQuery(source = QuerySource.Activities),
        filterByType = true,
        filterByTagKinds = listOf(com.openodeon.generated.ActivityTagFilter(id = "g", tagKind = "genre"), com.openodeon.generated.ActivityTagFilter(id = "s", tagKind = "stage-section", label = "Section")),
        filterByDay = true,
        filterByPlace = true,
    )

    private fun filters(f: Map<String, ActivitiesModel.Facts> = facts()) = ActivitiesModel.filters(
        props, activities, f, lookups,
        { kind -> lookups.tags.values.filter { it.kind == kind && activities.any { a -> it.id in a.tagIds.orEmpty() } }.sortedBy { it.position }.map { FilterOption(it.id, it.name) } },
        formats, ActivitiesModel.Names("Type", "Day", "Place"),
    )

    @Test
    fun theFiltersAreTypeEachTagFilterDayAndPlaceNamedByTheirLabelElseTheKind() {
        val all = filters()
        assertEquals(listOf("type", "tag.g", "tag.s", "day", "place"), all.map { it.key })
        assertEquals(listOf("Type", "Genre", "Section", "Day", "Place"), all.map { it.name })
        // A kind no activity holds offers nothing.
        assertTrue(all.single { it.key == "tag.s" }.options.isEmpty())
    }

    @Test
    fun picksKeepAnyOptionOfAFilterAndEveryFilterAndTheSearchIgnoresCaseAndAccents() {
        val f = facts()
        val all = filters(f)
        fun ids(picks: Map<String, List<String>> = emptyMap(), search: String = "") = ActivitiesModel.filter(activities, f, all, picks, search).kept.map { it.id }
        assertEquals(listOf(making, sound, choir, opera), ids())
        assertEquals(listOf(choir, opera), ids(mapOf("type" to listOf(show))))
        // Within a filter: any of the options picked.
        assertEquals(listOf(making, sound, choir, opera), ids(mapOf("type" to listOf(talk, show))))
        assertEquals(listOf(choir), ids(mapOf("tag.g" to listOf(electronic))))
        assertEquals(listOf(choir), ids(mapOf("day" to listOf("2027-07-11"))))
        assertEquals(listOf(making, choir), ids(mapOf("day" to listOf("2027-07-09", "2027-07-11"))))
        // A month, where the days are offered by month: every activity on a day of it.
        val months = all.map { if (it.key == "day") it.copy(options = listOf(FilterOption("2027-07", "July"), FilterOption("2027-08", "August"))) else it }
        assertEquals(listOf(making, sound, choir), ActivitiesModel.filter(activities, f, months, mapOf("day" to listOf("2027-07"))).kept.map { it.id })
        assertEquals(listOf(making, sound), ids(mapOf("place" to listOf(tent))))
        assertEquals(listOf(choir), ids(search = "  MÍDNIGHT "))
        // Across filters: every one.
        assertEquals(emptyList<String>(), ids(mapOf("type" to listOf(talk), "place" to listOf(mainStage))))
        assertEquals(listOf(sound), ids(mapOf("type" to listOf(talk), "day" to listOf("2027-07-10"))))
        // A pick the filter does not offer is no pick.
        assertEquals(listOf(making, sound, choir, opera), ids(mapOf("place" to listOf("gone"))))
    }

    @Test
    fun eachOptionCountsWhatItWouldKeepWithTheOtherFiltersPicksAndTheSearch() {
        val f = facts()
        val applied = ActivitiesModel.filter(activities, f, filters(f), mapOf("type" to listOf(talk)))
        // The type's own options count without its pick.
        assertEquals(mapOf(talk to 2, show to 2), applied.counts["type"])
        assertEquals(mapOf(mainStage to 0, tent to 2), applied.counts["place"])
        val searched = ActivitiesModel.filter(activities, f, filters(f), emptyMap(), search = "midnight")
        assertEquals(mapOf(talk to 0, show to 1), searched.counts["type"])
    }

    @Test
    fun activitiesGoUnderTheirTypesUnlessOneTypeIsPickedOrHeld() {
        val groups = ActivitiesModel.groups(activities, lookups, typePicked = false, other = "Other")
        assertEquals(listOf("Talks" to listOf(making, sound), "Shows" to listOf(choir, opera)), groups.map { (h, a) -> h to a.map { it.id } })
        assertEquals(listOf<String?>(null), ActivitiesModel.groups(activities, lookups, typePicked = true, other = "Other").map { it.first })
        // One type held: no heading, even beside activities without a type.
        val shows = activities.filter { it.activityTypeId == show } + activities.first().copy(id = "x", activityTypeId = null)
        assertEquals(listOf<String?>(null), ActivitiesModel.groups(shows, lookups, typePicked = false, other = "Other").map { it.first })
        // Two types and one without: that one last, under "Other".
        val mixed = activities + activities.first().copy(id = "x", activityTypeId = null)
        assertEquals(listOf("Talks", "Shows", "Other"), ActivitiesModel.groups(mixed, lookups, typePicked = false, other = "Other").map { it.first })
    }

    @Test
    fun aQueryWithALimitOrNowOrNextIsAPreview() {
        assertTrue(ActivitiesModel.isPreview(DataQuery(source = QuerySource.Activities, limit = 4)))
        assertTrue(ActivitiesModel.isPreview(DataQuery(source = QuerySource.Activities, filter = DataQueryFilter(`when` = QueryWhen.Next))))
        assertFalse(ActivitiesModel.isPreview(DataQuery(source = QuerySource.Activities, filter = DataQueryFilter(`when` = QueryWhen.Upcoming))))
        assertFalse(ActivitiesModel.isPreview(DataQuery(source = QuerySource.Activities)))
    }
}
