package com.openodeon.app

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.FavoriteSet
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.FavoriteKeys
import com.openodeon.app.blocks.LineupModel
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.MarkdownParser
import com.openodeon.app.blocks.MdBlock
import com.openodeon.app.blocks.MdInline
import com.openodeon.app.blocks.Remaining
import com.openodeon.app.blocks.ScheduleDates
import com.openodeon.app.blocks.ScheduleMode
import com.openodeon.app.blocks.ScheduleModel
import com.openodeon.app.blocks.TimetableModel
import com.openodeon.app.blocks.VideoLinks
import com.openodeon.app.content.MediaUrls
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Links
import com.openodeon.app.navigation.Navigator
import com.openodeon.app.navigation.ResolvedLink
import com.openodeon.app.navigation.Route
import com.openodeon.app.navigation.Tabs
import com.openodeon.app.sync.CoreBridge
import com.openodeon.app.sync.Feeds
import com.openodeon.app.sync.decodeSnapshot
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.app.update.Gate
import com.openodeon.app.update.KillSwitches
import com.openodeon.generated.AppDensity
import com.openodeon.generated.Capabilities
import com.openodeon.generated.CountdownBlock
import com.openodeon.generated.CountdownProps
import com.openodeon.generated.CountdownTarget
import com.openodeon.generated.DataQuery
import com.openodeon.generated.QuerySource
import com.openodeon.generated.LayoutSnapshot
import com.openodeon.generated.Link
import com.openodeon.generated.LinkKind
import com.openodeon.generated.LinkTarget
import com.openodeon.generated.LinkTargetKind
import com.openodeon.generated.Maintenance
import com.openodeon.generated.MediaUpsert
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.ScheduleBlock
import com.openodeon.generated.ScheduleGroupBy
import com.openodeon.generated.ScheduleProps
import com.openodeon.generated.SessionUpsert
import com.openodeon.generated.SnapshotEvent
import com.openodeon.generated.SnapshotSeason
import com.openodeon.generated.DataQueryFilter
import com.openodeon.core.neededFeeds
import com.openodeon.core.resolveQuery
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import com.openodeon.generated.ThemeColors
import com.openodeon.generated.ThemeMotion
import com.openodeon.generated.ThemeRadius
import com.openodeon.generated.PublicationStatus
import com.openodeon.generated.SessionBilling
import com.openodeon.generated.SessionParticipant
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.util.Locale

/** The shell's decisions that need no screen: gates, moments, theme, registry, feeds, days, links. */
class LogicTest {
    private val bundled: LayoutSnapshot = decodeSnapshot(Fixtures.data("en", "snapshot.json"))

    // ------------------------------------------------------------------ gates

    /** One case per input `Gate.of` hands the core; their order is the gate vectors' (crates/sync/tests/policy.rs). */
    @Test
    fun theGateReadsEveryInput() {
        val s = bundled.copy(minSupportedBuild = 0, recommendedBuild = 0, maintenance = null)
        assertEquals(Gate.Open, Gate.of(3, s))
        assertEquals(Gate.Open, Gate.of(3, null))
        assertEquals(Gate.ForceUpdate, Gate.of(3, s.copy(minSupportedBuild = 4)))
        assertEquals(Gate.ForceUpdate, Gate.of(3, s, pointerMinSupportedBuild = 4))
        assertEquals(Gate.ForceUpdate, Gate.of(3, s, pointerProto = 2))
        assertEquals(Gate.Open, Gate.of(3, s, pointerProto = 1))
        assertEquals(Gate.RecommendUpdate, Gate.of(3, s.copy(recommendedBuild = 4)))
        assertEquals(Gate.RecommendUpdate, Gate.of(3, s, pointerRecommendedBuild = 4))
        assertEquals(Gate.Maintenance("x"), Gate.of(3, s.copy(recommendedBuild = 4, maintenance = Maintenance("x")), dismissedRecommendedBuild = 4))
        assertEquals(Gate.Maintenance(null), Gate.of(3, s, suspended = true))
    }

    @Test
    fun killSwitches() {
        val k = KillSwitches.of(bundled.copy(killSwitches = listOf("block:news@1")))
        assertTrue(k.isBlockOff("news@1"))
        assertFalse(k.isBlockOff("form@1"))
        assertFalse(KillSwitches.of(bundled).isBlockOff("news@1"))
        assertFalse(KillSwitches.NONE.isBlockOff("news@1"))
    }

    // ------------------------------------------------------------------ moments

    /** One case of lifecycle.json, which crates/core/tests/vectors.rs runs in full. */
    @Test
    fun theMomentComesFromTheCore() {
        val event = SnapshotEvent(
            id = "e7e00000-0000-4000-8000-000000000001",
            perpetual = false,
            timeZone = "Europe/Paris",
            defaultLocale = "en",
            enabledLocales = listOf("en"),
            startsOn = "2027-07-09",
            endsOn = "2027-07-09",
            dayStartsAt = "06:00",
        )
        val at = CoreBridge.moment(event, Instant.parse("2027-07-09T12:00:00Z"))
        assertEquals(Moment.During, at.moment)
        assertEquals(Instant.parse("2027-07-10T04:00:00Z"), at.nextTransition)
    }

    /** A venue is always open: no transition, and nothing for a countdown to the edition. */
    @Test
    fun aVenueIsOpen() {
        val event = SnapshotEvent(
            id = "e7e00000-0000-4000-8000-000000000001",
            perpetual = true,
            timeZone = "Europe/Paris",
            defaultLocale = "en",
            enabledLocales = listOf("en"),
            dayStartsAt = "00:00",
        )
        val at = CoreBridge.moment(event, Instant.parse("2027-07-09T12:00:00Z"))
        assertEquals(Moment.Open, at.moment)
        assertNull(at.nextTransition)
        assertNull(Remaining.target(CountdownBlock(id = "c", props = CountdownProps(to = CountdownTarget.EditionStart)), event))
        assertEquals(
            Instant.parse("2027-08-01T20:00:00Z"),
            Remaining.target(CountdownBlock(id = "c", props = CountdownProps(to = CountdownTarget.Custom, at = "2027-08-01T20:00:00Z")), event),
        )
    }

    @Test
    fun blocksShowInTheirMoments() {
        val block = bundled.screens.flatMap { it.blocks }.first { it is ScheduleBlock && it.moments == listOf(Moment.During) }
        assertTrue(BlockRegistry.shows(block, Moment.During))
        assertFalse(BlockRegistry.shows(block, Moment.Before))
        val always = bundled.screens.first { it.id == "schedule" }.blocks.first()
        assertTrue(Moment.known.all { BlockRegistry.shows(always, it) })
    }

    // ------------------------------------------------------------------ theme

    @Test
    fun themeTokensMapToMaterial() {
        val light = ThemeColors(background = "#ffffff", text = "#18181b", primary = "#4f46e5", onPrimary = "#ffffff", muted = "#52525b", border = "#e4e4e7")
        val scheme = ThemeEngine.colorScheme(light)
        assertEquals(Color(0xFF4F46E5), scheme.primary)
        assertEquals(Color(0xFFFFFFFF), scheme.onPrimary)
        assertEquals(Color(0xFF18181B), scheme.onBackground)
        assertEquals(Color(0xFF52525B), scheme.onSurfaceVariant)
        assertEquals(Color(0xFFE4E4E7), scheme.outlineVariant)
        // An absent or invalid token keeps the shell's own.
        assertEquals(ThemeEngine.colorScheme(null).secondary, ThemeEngine.colorScheme(ThemeColors(accent = "blue")).secondary)
        assertEquals(0.dp, ThemeEngine.radii(ThemeRadius.None).large)
        assertTrue(ThemeEngine.radii(ThemeRadius.Large).large > ThemeEngine.radii(ThemeRadius.Small).large)
        assertTrue(ThemeEngine.spacing(AppDensity.Compact).gutter < ThemeEngine.spacing(AppDensity.Comfortable).gutter)
        // The palette is dark or light by its background, whatever the device's mode.
        assertFalse(ThemeEngine.isDark(light))
        assertFalse(ThemeEngine.isDark(null))
        assertFalse(ThemeEngine.isDark(ThemeColors(background = "#f4f4f5")))
        assertTrue(ThemeEngine.isDark(ThemeColors(background = "#09090b")))
        assertTrue(ThemeEngine.isDark(ThemeColors(background = "#1e1b4b")))
    }

    @Test
    fun theSystemAnimatorScaleWinsOverTheThemesMotion() {
        assertEquals(1f, ThemeEngine.motion(ThemeMotion.Full, 1f).scale)
        assertEquals(0.5f, ThemeEngine.motion(ThemeMotion.Subtle, 1f).scale)
        assertFalse(ThemeEngine.motion(ThemeMotion.Full, 0f).enabled)
        assertFalse(ThemeEngine.motion(ThemeMotion.Off, 1f).enabled)
        assertEquals(0, ThemeEngine.motion(ThemeMotion.Full, 0f).ms(300))
    }

    // ------------------------------------------------------------------ registry

    @Test
    fun theRegistryRendersEveryAppSurfaceType() {
        assertEquals(ClientInfo.RENDERED.toSet(), BlockRegistry.views.keys)
        assertEquals(Capabilities.BLOCK_TYPES.toSet(), BlockRegistry.views.keys + ClientInfo.NOT_RENDERED)
        assertEquals(ClientInfo.RENDERED, ClientInfo("1", 1).blockTypes)
        assertEquals(ClientInfo.RENDERED_HASH, ClientInfo("1", 1).capsHash)
        // Every app-surface type is drawn (promo@1 included): the hash is the generated one, which
        // the server knows without a record.
        assertEquals(emptySet<String>(), ClientInfo.NOT_RENDERED)
        assertEquals(Capabilities.CAPS_HASH, ClientInfo.RENDERED_HASH)
    }

    @Test
    fun anUnknownOrUndecodableBlockIsSkippedAndTheOthersRender() {
        val json = """
            {"id":"s","title":"T","blocks":[
              {"id":"a","type":"weather@1","props":{}},
              {"id":"b","type":"schedule@1","props":{"query":{"source":"sessions"}}},
              {"id":"c","type":"schedule@1","props":{"query":42}},
              {"id":"d","type":"schedule@9","props":{}},
              {"id":"h","type":"button@1","props":{"link":{"kind":"teleport"}},"moments":["someday"]}
            ]}
        """.trimIndent()
        val screen = OpenodeonJson.decodeFromString(com.openodeon.generated.Screen.serializer(), json)
        assertEquals(listOf("b", "h"), screen.blocks.map { it.id })
        // A moment this build does not know never matches; the block shows in none of the known ones.
        assertTrue(BlockRegistry.visible(screen.blocks, BlockEnv(moment = Moment.During)).none { it.id == "h" })
    }

    // ------------------------------------------------------------------ feeds and plans

    @Test
    fun theFeedsASnapshotNeeds() {
        val needed = neededFeeds(Fixtures.data("en", "snapshot.json"), emptyList(), emptyList())
        assertEquals(listOf("sessions", "participants", "activities", "activity-types", "places", "categories", "tags", "partners", "articles", "faqs", "ticket-types", "forms", "promos", "maps", "map-features", "collections", "media", "collection:campsites", "collection:food-stalls"), needed)
        // The bundle carries what the bundled snapshot needs, and whatever else
        // packages/schema/src/bundle-feeds.json always lists (the collections' definitions, ticket types).
        assertTrue(Fixtures.manifest().feeds.containsAll(needed + "collections"))
        assertEquals("feeds/collections/menu", Feeds.path("collection:menu"))
        assertEquals("collection-menu.json", Feeds.fileName("collection:menu"))
    }

    // ------------------------------------------------------------------ days and times

    private fun session(id: String, start: String?, day: String? = null) = SessionUpsert(
        id = id, title = id, startsAt = start, day = day, position = 0,
        status = PublicationStatus.Published, schemaVersion = 1, updatedAt = "2026-01-01T00:00:00Z",
    )

    @Test
    fun aSessionOpensItsOnlyHeadlinerWhenItNamesNothingElseAndALabelAloneOpensNothing() {
        val doors = session("doors", "2026-11-28T18:00:00Z").copy(label = "Doors open")
        assertNull(Destination.opening(doors))
        val set = session("set", "2026-11-28T20:00:00Z").copy(participants = listOf(SessionParticipant("p", SessionBilling.Headliner)))
        assertEquals(Destination.Participant("p"), Destination.opening(set))
        assertEquals(Destination.Session("set"), Destination.opening(set.copy(links = listOf(Link(kind = LinkKind.Website, url = "https://example.org")))))
        assertEquals(Destination.Session("set"), Destination.opening(set.copy(label = "Late show")))
        assertEquals(Destination.Session("set"), Destination.opening(set.copy(participants = set.participants!! + SessionParticipant("q", SessionBilling.Support))))
        assertEquals(Destination.Session("set"), Destination.opening(set.copy(activityIds = listOf("film"))))
        assertEquals(Destination.Session("film"), Destination.opening(session("film", null).copy(activityIds = listOf("film"))))
    }

    @Test
    fun aSetAfterMidnightBelongsToTheEveningBefore() {
        val paris = ZoneId.of("Europe/Paris")
        val f = Formats(Locale.ENGLISH, paris, true, "06:00")
        val sessions = listOf(
            session("evening", "2026-11-28T20:00:00Z"),
            // 00:30 in Paris on the 29th: still the 28th's festival day.
            session("late", "2026-11-28T23:30:00Z"),
            session("morning", "2026-11-29T09:00:00Z"),
            session("untimed", null, "2026-11-30"),
        )
        val groups = ScheduleModel.group(sessions, ScheduleGroupBy.Day, f, { null }, "-")
        assertEquals(listOf("2026-11-28", "2026-11-29", "2026-11-30"), groups.map { it.key })
        assertEquals(listOf("evening", "late"), groups[0].sessions.map { it.id })
        assertEquals(LocalDate.parse("2026-11-28"), f.festivalDay(Instant.parse("2026-11-29T04:59:00Z")))
        assertEquals(LocalDate.parse("2026-11-29"), f.festivalDay(Instant.parse("2026-11-29T05:00:00Z")))
        assertEquals("00:30", f.time("2026-11-28T23:30:00Z"))
        assertTrue(f.isOn("2026-11-28T20:00:00Z", "2026-11-28T21:00:00Z", Instant.parse("2026-11-28T20:30:00Z")))
    }

    @Test
    fun aScheduleShowsOneDayAtATimeWhereItIsAScreenOrATimetable() {
        val paris = ZoneId.of("Europe/Paris")
        val f = Formats(Locale.ENGLISH, paris, true, "06:00")
        val sessions = listOf(
            session("fri", "2026-11-27T20:00:00Z"),
            session("sat", "2026-11-28T20:00:00Z"),
            session("late", "2026-11-28T23:30:00Z"),
            session("sun", "2026-11-29T20:00:00Z"),
            session("anytime", null),
        )
        fun block(variant: String?, groupBy: ScheduleGroupBy?) =
            ScheduleBlock(id = "b", variant = variant, props = ScheduleProps(query = DataQuery(source = QuerySource.Sessions), groupBy = groupBy))
        val env = BlockEnv(now = { Instant.parse("2026-11-28T21:00:00Z") }, favoriteSet = FavoriteSet(setOf(FavoriteKeys.session("late"), FavoriteKeys.session("sun"))))
        fun data(variant: String?, groupBy: ScheduleGroupBy?, screen: Boolean, day: String? = null, favoritesOnly: Boolean = false, mode: ScheduleMode = ScheduleMode.Grid) =
            ScheduleModel.data(block(variant, groupBy), screen, sessions, day, emptyList(), favoritesOnly, mode, env, f)

        // A list inside a page keeps every day.
        val inline = data(null, ScheduleGroupBy.Day, screen = false)
        assertFalse(inline.scoped)
        assertEquals(5, inline.shown.size)

        // As the screen, it opens on the current festival day; a session without a day shows under each.
        val screen = data(null, ScheduleGroupBy.Day, screen = true)
        assertTrue(screen.scoped)
        assertFalse(screen.timetable)
        assertEquals(LocalDate.parse("2026-11-28"), screen.day)
        assertEquals(listOf("sat", "late", "anytime"), screen.shown.map { it.id })
        assertEquals(mapOf(LocalDate.parse("2026-11-28") to 1, LocalDate.parse("2026-11-29") to 1), screen.favoriteCounts)

        // A picked day wins, one the sessions do not have does not, and the favorites filter narrows the day.
        assertEquals(listOf("fri", "anytime"), data(null, ScheduleGroupBy.Day, screen = true, day = "2026-11-27").shown.map { it.id })
        assertEquals(LocalDate.parse("2026-11-28"), data(null, ScheduleGroupBy.Day, screen = true, day = "2026-12-24").day)
        assertEquals(listOf("late"), data(null, ScheduleGroupBy.Day, screen = true, favoritesOnly = true).shown.map { it.id })
        assertTrue(data(null, ScheduleGroupBy.Day, screen = true, day = "2026-11-27", favoritesOnly = true).shown.isEmpty())

        // A timetable is one day wherever it is, as a grid or as a list; grouped by place, a screen's list is not.
        assertTrue(data("timetable", null, screen = false).isGrid)
        val asList = data("timetable", null, screen = false, mode = ScheduleMode.List)
        assertTrue(asList.scoped && asList.timetable && !asList.isGrid)
        assertFalse(data(null, ScheduleGroupBy.Place, screen = true).scoped)

        // Over on the current festival day, not on another one.
        val now = Instant.parse("2026-11-28T21:00:00Z")
        assertTrue(f.isOverToday("2026-11-28T19:00:00Z", "2026-11-28T20:00:00Z", null, now))
        assertFalse(f.isOverToday("2026-11-27T19:00:00Z", "2026-11-27T20:00:00Z", null, now))
        assertFalse(f.isOverToday("2026-11-28T20:30:00Z", null, null, now))
    }

    @Test
    fun aCalendarMonthStartsOnTheLocalesFirstWeekdayAndOpensOnTodaysMonth() {
        assertEquals(java.time.DayOfWeek.SUNDAY, ScheduleDates.firstWeekday(Locale.US))
        assertEquals(java.time.DayOfWeek.MONDAY, ScheduleDates.firstWeekday(Locale.GERMANY))
        // July 2027 starts on a Thursday.
        val july = YearMonth.of(2027, 7)
        val sunday = ScheduleDates.grid(july, java.time.DayOfWeek.SUNDAY)
        assertEquals(5, sunday.size)
        assertEquals(listOf(null, null, null, null) + (1..3).map { july.atDay(it) }, sunday[0])
        val monday = ScheduleDates.grid(july, java.time.DayOfWeek.MONDAY)
        assertEquals(listOf(null, null, null) + (1..4).map { july.atDay(it) }, monday[0])
        assertEquals((26..31).map { july.atDay(it) } + listOf(null), monday.last())
        assertEquals(29, ScheduleDates.grid(YearMonth.of(2028, 2), java.time.DayOfWeek.MONDAY).flatten().filterNotNull().size)

        val days = listOf("2027-05-14", "2027-07-09", "2027-07-16", "2027-08-06").map(LocalDate::parse)
        assertEquals(july, ScheduleDates.openingMonth(days, LocalDate.parse("2027-07-10")))
        assertEquals(YearMonth.of(2027, 8), ScheduleDates.openingMonth(days, LocalDate.parse("2027-07-20")))
        assertEquals(YearMonth.of(2027, 8), ScheduleDates.openingMonth(days, LocalDate.parse("2027-12-01")))
        assertEquals(YearMonth.of(2027, 5), ScheduleDates.openingMonth(days, LocalDate.parse("2026-01-01")))
        assertNull(ScheduleDates.openingMonth(emptyList(), LocalDate.parse("2027-07-10")))
        val inJuly = days.filter { YearMonth.from(it) == july }
        assertEquals(LocalDate.parse("2027-07-16"), ScheduleDates.selectedDay(july, inJuly, LocalDate.parse("2027-07-10"), null))
        assertEquals(LocalDate.parse("2027-07-09"), ScheduleDates.selectedDay(july, inJuly, LocalDate.parse("2027-07-20"), null))
        assertEquals(LocalDate.parse("2027-07-02"), ScheduleDates.selectedDay(july, inJuly, LocalDate.parse("2027-07-10"), LocalDate.parse("2027-07-02")))
        assertEquals(LocalDate.parse("2027-07-16"), ScheduleDates.selectedDay(july, inJuly, LocalDate.parse("2027-07-10"), LocalDate.parse("2027-08-02")))
    }

    @Test
    fun anAgendaGroupsByMonthThenDayAndTheSeasonChipsLeaveSomethingOut() {
        val f = Formats(Locale.ENGLISH, ZoneId.of("Europe/Paris"), true, "06:00")
        val dayOf = { s: SessionUpsert -> f.sessionDay(s.startsAt, s.day) }
        val sessions = listOf(
            session("a", "2027-07-16T18:00:00Z"), session("b", "2027-07-16T20:00:00Z"),
            session("c", "2027-08-06T18:00:00Z"), session("d", "2027-07-01T18:00:00Z"), session("e", null),
        )
        val months = ScheduleDates.months(sessions, dayOf)
        assertEquals(listOf("2027-07", "2027-08", "2027-07", null), months.map { it.month?.toString() })
        assertEquals(listOf("a", "b"), months[0].days.single().sessions.map { it.id })
        assertEquals(listOf("e"), months[3].days.single().sessions.map { it.id })

        val venue = Formats(Locale.ENGLISH, ZoneId.of("Europe/Paris"), true, "06:00", venueNow = Instant.parse("2027-07-10T12:00:00Z"))
        assertEquals("July", venue.monthLabel(YearMonth.of(2027, 7)))
        assertTrue(venue.monthLabel(YearMonth.of(2028, 1)).contains("2028"))
        assertEquals("January", f.monthLabel(YearMonth.of(2028, 1)))

        val seasons = mapOf(
            "s1" to SnapshotSeason(name = "2026/27", startsOn = "2026-09-01", endsOn = "2027-06-30"),
            "s2" to SnapshotSeason(name = "2027/28", startsOn = "2027-09-01", endsOn = "2028-06-30"),
        )
        val shows = listOf(session("june", "2027-06-11T17:00:00Z"), session("july", "2027-07-16T18:00:00Z"), session("sept", "2027-09-10T17:30:00Z"))
        val all = ScheduleDates.seasons(shows, true, seasons, null, dayOf)
        assertEquals(listOf("2026/27", "2027/28"), all.options.map { it.label })
        assertEquals(listOf("sept"), ScheduleDates.seasons(shows, true, seasons, "s2", dayOf).sessions.map { it.id })
        assertEquals(3, ScheduleDates.seasons(shows, true, seasons, "nope", dayOf).sessions.size)
        assertTrue(ScheduleDates.seasons(listOf(shows[2]), true, seasons, null, dayOf).options.isEmpty())
        assertEquals(listOf("s2"), ScheduleDates.seasons(shows.drop(1), true, seasons, null, dayOf).options.map { it.value })
        assertTrue(ScheduleDates.seasons(shows, false, seasons, null, dayOf).options.isEmpty())

        // A lineup's day chips are months past 14 days.
        val many = (0L until 15L).map { LocalDate.parse("2027-01-08").plusWeeks(it) }
        assertEquals(listOf("2027-01", "2027-02", "2027-03", "2027-04"), LineupModel.dayOptions(many, f).map { it.value })
        assertEquals(14, LineupModel.dayOptions(many.take(14), f).size)
    }

    @Test
    fun timetableLanesRulerAndOpeningFollowTheSharedVectors() {
        val file = File(Fixtures.bundleDir, "../../../packages/schema/vectors/timetable.json")
        val cases = OpenodeonJson.parseToJsonElement(file.readText()).jsonObject["cases"]!!.jsonArray.map { it.jsonObject }
        assertTrue(cases.isNotEmpty())
        for (case in cases) {
            val name = case["name"]!!.jsonPrimitive.content
            val timed = case["sessions"]!!.jsonArray.map { it.jsonObject }.map { o ->
                session(o["id"]!!.jsonPrimitive.content, o["startsAt"]!!.jsonPrimitive.content)
                    .copy(endsAt = o["endsAt"]?.jsonPrimitive?.contentOrNull, placeId = o["placeId"]?.jsonPrimitive?.contentOrNull)
            }
            val places = case["places"]!!.jsonArray.map { it.jsonPrimitive.content }
            val now = case["now"]?.jsonPrimitive?.contentOrNull?.let(Instant::parse)
            val expected = case["expected"]!!.jsonObject
            val day = TimetableModel.day(timed, places, ZoneId.of(case["timeZone"]!!.jsonPrimitive.content), now)!!
            assertEquals(name, expected["lanes"]!!.jsonArray.map { it.jsonPrimitive.contentOrNull }, day.lanes.map { it.id })
            assertEquals(name, Instant.parse(expected["axisStart"]!!.jsonPrimitive.content), day.start)
            assertEquals(name, Instant.parse(expected["axisEnd"]!!.jsonPrimitive.content), day.end)
            assertEquals(name, Instant.parse(expected["opensAt"]!!.jsonPrimitive.content), day.opensAt)
            val rows = expected["rows"]!!.jsonObject.mapValues { it.value.jsonPrimitive.int }
            assertEquals(name, rows, day.lanes.flatMap { it.slots }.associate { it.session.id to it.row })
            for (lane in day.lanes) assertEquals(name, maxOf(1, lane.slots.maxOf { it.row } + 1), lane.rows)
        }
    }

    @Test
    fun timetableLanesKeepTheirSessionsAndPutSessionsAtNoKnownPlaceInOneLane() {
        fun at(id: String, place: String?, start: String, end: String?) = session(id, start).copy(placeId = place, endsAt = end)
        val timed = listOf(
            at("doors", "entrance", "2026-11-28T15:00:00Z", "2026-11-28T15:30:00Z"),
            at("open", null, "2026-11-28T14:00:00Z", null),
            at("gone", "unknown", "2026-11-28T14:00:00Z", "2026-11-28T15:00:00Z"),
            at("band", "main", "2026-11-28T19:00:00Z", "2026-11-28T20:00:00Z"),
        )
        val lanes = TimetableModel.day(timed, listOf("entrance", "main", "plaza"), ZoneId.of("UTC"), null)!!.lanes
        // A place without a session has no lane; the lane of no place starts first here, so it leads.
        assertEquals(listOf(null, "entrance", "main"), lanes.map { it.id })
        assertEquals(listOf("open", "gone"), lanes.first().slots.map { it.session.id })
        assertEquals(45L, lanes.first().slots.first().drawnMinutes)
        assertEquals(30L, lanes[1].slots.single().drawnMinutes)
        val short = TimetableModel.day(listOf(at("short", null, "2026-11-28T15:00:00Z", "2026-11-28T15:05:00Z")), emptyList(), ZoneId.of("UTC"), null)!!
        assertEquals(20L, short.lanes.single().slots.single().drawnMinutes)
        assertEquals(null, TimetableModel.day(emptyList(), listOf("main"), ZoneId.of("UTC"), null))
    }

    @Test
    fun aRowLeavesOutAPlaceTheSessionIsNamedAfter() {
        assertNull(ScheduleModel.placeLine("Wine Fair", "Wine Fair"))
        assertNull(ScheduleModel.placeLine("Mini Viña", "mini vina "))
        assertNull(ScheduleModel.placeLine("FERIA DEL VINO", "Feria del Vino"))
        assertEquals("Mini Viña", ScheduleModel.placeLine("Mini Viña: balloons and workshops", "Mini Viña"))
        assertNull(ScheduleModel.placeLine("Doors open", null))
    }

    @Test
    fun aVenuesDayOfAnotherYearNamesItsYear() {
        val paris = ZoneId.of("Europe/Paris")
        val venue = Formats(Locale.ENGLISH, paris, true, "06:00", venueNow = Instant.parse("2026-11-24T12:00:00Z"))
        assertEquals("Saturday 5 December", venue.dayLabel(LocalDate.parse("2026-12-05")))
        assertEquals("Friday 15 January 2027", venue.dayLabel(LocalDate.parse("2027-01-15")))
        // 05:00 in Paris on 1 January is still 31 December's festival day.
        val early = Formats(Locale.ENGLISH, paris, true, "06:00", venueNow = Instant.parse("2027-01-01T04:00:00Z"))
        assertEquals("Friday 1 January 2027", early.dayLabel(LocalDate.parse("2027-01-01")))
        // A festival's days never name their year.
        assertEquals("Friday 15 January", Formats(Locale.ENGLISH, paris, true, "06:00").dayLabel(LocalDate.parse("2027-01-15")))
    }

    @Test
    fun aQueryOfASeasonResolvesWithTheSnapshotsSeasons() {
        val event = SnapshotEvent(
            id = "e", perpetual = true, timeZone = "Europe/Paris", defaultLocale = "en", enabledLocales = listOf("en"),
            seasons = mapOf("s1" to SnapshotSeason(name = "2026/27", startsOn = "2026-09-01", endsOn = "2027-06-30")),
            dayStartsAt = "06:00",
        )
        // 04:00 in Paris on 1 September belongs to 31 August, before the season.
        val items = """[{"id":"before","startsAt":"2026-09-01T02:00:00Z"},{"id":"in","startsAt":"2026-09-01T04:30:00Z"}]"""
        fun ids(seasonId: String) = OpenodeonJson.parseToJsonElement(
            resolveQuery(CoreBridge.queryJson(DataQuery(source = QuerySource.Sessions, filter = DataQueryFilter(seasonId = seasonId))), items, CoreBridge.queryContext(event, Instant.parse("2026-11-24T12:00:00Z"))),
        ).jsonArray.map { it.jsonObject["id"]!!.jsonPrimitive.content }
        assertEquals(listOf("in"), ids("s1"))
        assertEquals(emptyList<String>(), ids("gone"))
    }

    @Test
    fun aTimetablesHourOnThe24HourClockReadsAsAnHour() {
        val paris = ZoneId.of("Europe/Paris")
        val f = Formats(Locale.ENGLISH, paris, true, "06:00")
        assertEquals("16h", f.hour(Instant.parse("2026-11-28T15:00:00Z")))
        assertEquals("9h", f.hour(Instant.parse("2026-11-28T08:00:00Z")))
        assertEquals("0h", f.hour(Instant.parse("2026-11-28T23:00:00Z")))
        assertEquals("4 PM", Formats(Locale.ENGLISH, paris, false, "06:00").hour(Instant.parse("2026-11-28T15:00:00Z")))
    }

    @Test
    fun durationsAndALineupRowsNextPerformance() {
        val paris = ZoneId.of("Europe/Paris")
        val f = Formats(Locale.ENGLISH, paris, false, "06:00")
        // The plain JVM has no ICU units (StringsTest checks the platform's): the numbers still read right.
        assertEquals("45 min", f.duration(45))
        assertEquals("1 h 15 min", f.duration(75))
        assertEquals("6 h", f.duration(360))
        fun s(id: String, start: String, end: String?, place: String?) = session(id, start).copy(endsAt = end, placeId = place)
        val theirs = listOf(
            s("fri", "2026-11-27T20:15:00Z", "2026-11-27T21:30:00Z", "vino"),
            s("sun", "2026-11-29T20:15:00Z", "2026-11-29T21:30:00Z", "vino"),
        )
        val places = mapOf("vino" to "Vino Stage")
        val label = { now: String -> LineupModel.performanceLabel(theirs, Instant.parse(now), f) { places[it] } }
        // The next one not over, else the last; the stage last, so a short row cuts it first.
        assertEquals("Fri 27 · 9:15 PM · Vino Stage", label("2026-11-27T21:00:00Z"))
        assertEquals("Sun 29 · 9:15 PM · Vino Stage", label("2026-11-27T22:00:00Z"))
        assertEquals("Sun 29 · 9:15 PM · Vino Stage", label("2026-12-01T00:00:00Z"))
        assertNull(LineupModel.performanceLabel(listOf(session("tba", null, "2026-11-28")), Instant.EPOCH, f) { null })
    }

    @Test
    fun aCountdownUnitIsItsPhraseWithoutTheNumber() {
        assertEquals("Tage", Remaining.unitOf("13 Tage", 13, Locale.GERMAN))
        assertEquals("hours", Remaining.unitOf("11 hours", 11, Locale.ENGLISH))
    }

    // ------------------------------------------------------------------ links and markdown

    @Test
    fun linksAndMarkdownDestinations() {
        assertEquals(Destination.Participant("p1"), Links.markdown("participant:p1"))
        assertEquals(Destination.Web("https://x.example/a"), Links.markdown("https://x.example/a"))
        assertEquals(Destination.Email("a@b.c"), Links.markdown("mailto:a@b.c"))
        assertNull(Links.markdown("page:abc"))
        assertNull(Links.markdown("javascript:alert(1)"))
        val env = com.openodeon.app.blocks.BlockEnv()
        assertEquals("tickets.example", Links.resolve(LinkTarget(kind = LinkTargetKind.Url, url = "https://www.tickets.example/x"), env)!!.label)
        assertNull(Links.resolve(LinkTarget(kind = LinkTargetKind.Page, pageId = "p"), env))
        assertNull(Links.resolve(LinkTarget(kind = LinkTargetKind.Url, url = "ftp://x"), env))
        // A block's link opens a screen of the app, named after it; a screen that is gone renders nothing.
        val appEnv = env.copy(screens = mapOf("info" to "Infos pratiques"))
        assertEquals(ResolvedLink("Infos pratiques", Destination.Screen("info")), Links.resolve(LinkTarget(kind = LinkTargetKind.Screen, screenId = "info"), appEnv))
        assertEquals("Infos", Links.resolve(LinkTarget(kind = LinkTargetKind.Screen, screenId = "info", label = "Infos"), appEnv)!!.label)
        assertNull(Links.resolve(LinkTarget(kind = LinkTargetKind.Screen, screenId = "missing"), appEnv))
        // It never opens a page of the website, even one the snapshot has an address for. Markdown does.
        val pages = mapOf("p" to "https://fete.example/fr/infos", "bad" to "javascript:x")
        val siteEnv = env.copy(event = bundled.event.copy(siteUrl = "https://fete.example", pageUrls = pages))
        assertNull(Links.resolve(LinkTarget(kind = LinkTargetKind.Page, pageId = "p", label = "Infos"), siteEnv))
        assertEquals(Destination.Web("https://fete.example/fr/infos"), Links.markdown("page:p", pages))
        assertNull(Links.markdown("page:missing", pages))
        assertEquals("dQw4w9WgXcQ", VideoLinks.youtubeId("https://youtu.be/dQw4w9WgXcQ"))
        assertEquals("76979871", VideoLinks.vimeoId("https://vimeo.com/76979871"))
    }

    @Test
    fun markdownSubset() {
        val blocks = MarkdownParser.parse("## Title\n\nSome **bold** and *it* [link](https://a.b).\n\n- one\n- two\n\n1. first\n2. second\n\n![Map](media:3ed1a000-0000-4000-8000-000000000001)")
        assertTrue(blocks[0] is MdBlock.Heading)
        val p = blocks[1] as MdBlock.Paragraph
        assertTrue(p.inlines.any { it is MdInline.Text && it.bold && it.text == "bold" })
        assertTrue(p.inlines.any { it is MdInline.Link && it.destination == "https://a.b" })
        assertEquals(false, (blocks[2] as MdBlock.Bullets).ordered)
        assertEquals(true, (blocks[3] as MdBlock.Bullets).ordered)
        assertEquals("3ed1a000-0000-4000-8000-000000000001", (blocks[4] as MdBlock.Image).mediaId)
        assertEquals("Title Some bold and it link. one two first second", MarkdownParser.excerpt("## Title\n\nSome **bold** and *it* [link](https://a.b).\n\n- one\n- two\n\n1. first\n2. second"))
    }

    @Test
    fun markdownLinkLabelEmphasis() {
        // A link whose label is bold, as an address in a place's description: bold, without its stars.
        val p = MarkdownParser.parse("[**370 Queen St W**](https://maps.example/1) and [*it* now](https://a.b)")[0] as MdBlock.Paragraph
        val links = p.inlines.filterIsInstance<MdInline.Link>()
        assertEquals(MdInline.Link("370 Queen St W", "https://maps.example/1", bold = true), links[0])
        assertEquals(MdInline.Link("it now", "https://a.b"), links[1])
        assertEquals("370 Queen St W and it now", MarkdownParser.excerpt("[**370 Queen St W**](https://maps.example/1) and [*it* now](https://a.b)"))
    }

    @Test
    fun mediaVariantsAndLoopbackRewrite() {
        val media = MediaUpsert(id = "m", fileId = "f", contentType = "image/png", size = 1, schemaVersion = 1, url = "http://localhost:3000/v1/media-files/o/m/s", updatedAt = "x")
        val urls = MediaUrls(okhttp3.HttpUrl.Builder().scheme("http").host("10.0.2.2").port(3300).build())
        assertEquals("http://10.0.2.2:3300/v1/media-files/o/m/s/w640.webp", urls.image(media, 700))
        assertEquals("http://localhost:3000/v1/media-files/o/m/s/w2560.webp", MediaUrls(null).image(media, 9000))
        assertNull(urls.image(media.copy(contentType = "application/pdf"), 100))
    }

    /** Views of about the same size ask for one file: a picture has four addresses in the app. */
    @Test
    fun viewsOfAboutTheSameSizeShareOneImage() {
        val urls = MediaUrls(null)
        fun picture(id: String, width: Int?, type: String = "image/jpeg") =
            MediaUpsert(id = id, fileId = "f", contentType = type, size = 1, width = width, height = width, schemaVersion = 1, url = "https://cdn.example/$id", updatedAt = "x")
        val photo = picture("m", 4000)
        fun width(px: Int, of: MediaUpsert = photo) = urls.image(of, px)?.let(MediaUrls::widthOf)
        // Every row's thumbnail, a grid's card, then a full-width card, a header and what is wider.
        assertEquals(listOf(288, 288, 288, 288), listOf(1, 126, 252, 316).map { width(it) })
        assertEquals(listOf(640, 640, 640), listOf(317, 500, 704).map { width(it) })
        assertEquals(listOf(1280, 1280, 1280), listOf(705, 1080, 1408).map { width(it) })
        assertEquals(listOf(2560, 2560), listOf(1409, 9000).map { width(it) })
        // No wider than the first that holds the whole picture: a wider one is the same pixels.
        val small = picture("s", 1000)
        assertEquals(listOf(288, 1280, 1280), listOf(150, 1080, 2400).map { width(it, small) })
        assertEquals("https://cdn.example/i/w288.webp", urls.image(picture("i", 200), 2400))
        assertEquals("https://cdn.example/m/w288.webp", urls.thumbnail(photo))
        assertEquals("https://cdn.example/m", MediaUrls.originalOf("https://cdn.example/m/w640.webp"))
        assertNull(MediaUrls.widthOf("https://cdn.example/m"))
        assertNull(MediaUrls.widthOf("https://cdn.example/m/w128-h128-cover.png"))
        // Fetched ahead: the heroes at the window's width first, then every picture's thumbnail.
        val media = mapOf("b" to picture("b", 3000), "a" to picture("a", 3000), "doc" to picture("doc", null, "application/pdf"))
        assertEquals(
            listOf("https://cdn.example/b/w1280.webp", "https://cdn.example/a/w288.webp", "https://cdn.example/b/w288.webp"),
            urls.ahead(media, listOf("b", "gone", "doc"), 1080),
        )
    }

    /** A ThumbHash decodes to the pixels the format's reference decoder gives. */
    @Test
    fun aThumbHashIsItsPicture() {
        val decode = { s: String -> com.openodeon.app.ui.ThumbHash.decode(java.util.Base64.getDecoder().decode(s))!! }
        val opaque = decode("HggKLJpwdndwd3d3d3aQgAn4hw==")
        assertEquals(32 to 18, opaque.width to opaque.height)
        assertEquals(listOf(0, 0, 61, 255, 0, 0, 65, 255), opaque.rgba.take(8))
        assertEquals(listOf(240, 227, 105, 255), opaque.rgba.takeLast(4))
        val clear = decode("YeiGPQhJU3ZAmHh4d2W/94yHf3WIeIiIeA==")
        assertEquals(32 to 32, clear.width to clear.height)
        assertEquals(listOf(208, 24, 43, 255, 208, 25, 43, 255), clear.rgba.take(8))
        assertEquals(listOf(195, 97, 167, 26), clear.rgba.takeLast(4))
        assertNull(com.openodeon.app.ui.ThumbHash.decode(byteArrayOf(0, 0)))
    }

    // ------------------------------------------------------------------ navigation

    @Test
    fun tabsMoreAndBackStacks() {
        val tabs = Tabs.of(bundled)
        assertEquals(listOf("home", "schedule", "lineup", "map", Tabs.MORE_ID), tabs.map { it.id })
        assertEquals(listOf("activities", "news", "info"), Tabs.moreOf(bundled).map { it.screenId })
        val nav = Navigator(tabs, Tabs.homeIndex(bundled, tabs))
        assertFalse(nav.canGoBack)
        nav.selectTab(1)
        nav.push(Route.Session("s1"))
        assertEquals(Route.Session("s1"), nav.current)
        nav.selectTab(2)
        nav.selectTab(1)
        assertEquals(Route.Session("s1"), nav.current)
        assertTrue(nav.pop())
        assertTrue(nav.pop())
        assertEquals(0, nav.currentTab)
        assertFalse(nav.pop())
        // The selected tab tapped again: back to its root, then the root back to its top.
        nav.push(Route.Session("s1"))
        nav.push(Route.Participant("p1"))
        nav.selectTab(0)
        assertEquals(listOf<Route>(Route.Screen("home")), nav.stack)
        assertEquals(0, nav.toTop)
        nav.selectTab(0)
        assertEquals(1, nav.toTop)
        nav.selectTab(1)
        assertEquals(1, nav.toTop)
        nav.selectTab(0)
        // Saved and restored with a snapshot that lost a tab.
        nav.selectTab(3)
        nav.push(Route.Place("p"))
        nav.push(Route.CollectionItem("food-trucks", "t1"))
        val restored = Navigator.restore(tabs.filter { it.id != "lineup" }, 0, nav.save())
        assertEquals(Route.CollectionItem("food-trucks", "t1"), restored.current)
        assertTrue(restored.pop())
        assertEquals(Route.Place("p"), restored.current)
        assertEquals(Route.CollectionItem("food-trucks", "t1"), Route.of(Destination.CollectionItem("food-trucks", "t1")))
        assertNull(Route.of("collection:Bad Key/t1"))
        assertNull(Route.of("collection:food-trucks/"))
    }

    @Test
    fun afterBackIsThePageBackBringsToTheFront() {
        val tabs = Tabs.of(bundled)
        val nav = Navigator(tabs, Tabs.homeIndex(bundled, tabs))
        assertNull(nav.afterBack)
        // Another tab's root: back leads to the home tab, as it stands.
        nav.push(Route.Session("s1"))
        nav.selectTab(1)
        assertEquals(Route.Session("s1"), nav.afterBack?.route)
        assertEquals(0 to 2, nav.afterBack?.let { it.tab to it.depth })
        // A pushed route: the one under it. A sheet in front: no page changes.
        nav.push(Route.Place("p"))
        val under = nav.afterBack
        assertEquals(Route.Screen("schedule"), under?.route)
        assertEquals(1 to 1, under?.let { it.tab to it.depth })
        nav.push(Route.Form("f"))
        assertNull(nav.afterBack)
        nav.pop()
        nav.pop()
        assertEquals(under?.entry, nav.baseEntry)
        assertEquals(under?.route, nav.base)
    }

    @Test
    fun myTicketsOpenUnderMore() {
        val tabs = Tabs.of(bundled)
        val nav = Navigator(tabs, Tabs.homeIndex(bundled, tabs))
        nav.push(Route.Session("s1"))
        nav.showMyTickets()
        assertEquals(tabs.indexOfFirst { it.root == Route.More }, nav.currentTab)
        assertEquals(listOf(Route.More, Route.Tickets), nav.stackOf(nav.currentTab))
        // Shown again: nothing more is pushed, and the home tab keeps its stack.
        nav.showMyTickets()
        assertEquals(listOf(Route.More, Route.Tickets), nav.stackOf(nav.currentTab))
        assertEquals(Route.Session("s1"), nav.stackOf(0).last())
        // Without a More tab: over the tab shown, once.
        val bare = Navigator(tabs.filter { it.root != Route.More }, 0)
        bare.showMyTickets()
        bare.showMyTickets()
        assertEquals(Route.Tickets, bare.current)
        assertEquals(2, bare.stackOf(0).size)
    }

    @Test
    fun placesAreFavoritesOfTheirOwnKind() {
        val keys = setOf(FavoriteKeys.place("p2"), FavoriteKeys.session("s1"), FavoriteKeys.place("p1"))
        assertEquals("place:p1", FavoriteKeys.place("p1"))
        assertEquals(listOf("p1", "p2"), FavoriteKeys.idsOf("place", keys).sorted())
        assertEquals(listOf("s1"), FavoriteKeys.idsOf("session", keys))
    }
}
