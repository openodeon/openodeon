package com.openodeon.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.FavoriteSet
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.FavoriteKeys
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.ScheduleMode
import com.openodeon.app.blocks.ScheduleModel
import com.openodeon.app.blocks.TimetableModel
import com.openodeon.app.blocks.VideoLinks
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.Links
import com.openodeon.app.navigation.Navigator
import com.openodeon.app.navigation.ResolvedLink
import com.openodeon.app.navigation.Route
import com.openodeon.app.navigation.Tabs
import com.openodeon.app.sync.decodeSnapshot
import com.openodeon.app.update.KillSwitches
import com.openodeon.generated.Capabilities
import com.openodeon.generated.DataQuery
import com.openodeon.generated.QuerySource
import com.openodeon.generated.LayoutSnapshot
import com.openodeon.generated.LinkTarget
import com.openodeon.generated.LinkTargetKind
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.ScheduleBlock
import com.openodeon.generated.ScheduleGroupBy
import com.openodeon.generated.ScheduleProps
import com.openodeon.generated.SessionUpsert
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import com.openodeon.generated.PublicationStatus
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

/** The shell's decisions that need no screen: gates, moments, theme, registry, feeds, days, links. */
class LogicTest {
    private val bundled: LayoutSnapshot = decodeSnapshot(Fixtures.data("en", "snapshot.json"))

    // ------------------------------------------------------------------ gates

    @Test
    fun killSwitches() {
        val k = KillSwitches.of(bundled.copy(killSwitches = listOf("block:news@1")))
        assertTrue(k.isBlockOff("news@1"))
        assertFalse(k.isBlockOff("form@1"))
        assertFalse(KillSwitches.of(bundled).isBlockOff("news@1"))
        assertFalse(KillSwitches.NONE.isBlockOff("news@1"))
    }

    // ------------------------------------------------------------------ moments

    // ------------------------------------------------------------------ theme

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

    // ------------------------------------------------------------------ days and times

    private fun session(id: String, start: String?, day: String? = null) = SessionUpsert(
        id = id, title = id, startsAt = start, day = day, position = 0,
        status = PublicationStatus.Published, schemaVersion = 1, updatedAt = "2026-01-01T00:00:00Z",
    )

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
}
