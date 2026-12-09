package com.openodeon.app

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.content.decodeEach
import com.openodeon.app.map.MapCamera
import com.openodeon.app.map.MapSheetModel
import com.openodeon.app.map.MapStyles
import com.openodeon.app.map.mapLimitReaching
import com.openodeon.app.map.mapOpeningBox
import com.openodeon.app.navigation.AppLink
import com.openodeon.app.navigation.AppLinks
import com.openodeon.app.navigation.Destination
import com.openodeon.app.navigation.LinkConfig
import com.openodeon.app.navigation.Route
import com.openodeon.app.sync.Feeds
import com.openodeon.core.MapFeatureSummary
import com.openodeon.core.MapLayer
import com.openodeon.core.MapLngLatBounds
import com.openodeon.core.MapShape
import com.openodeon.core.SearchHit
import com.openodeon.core.mapFeatures
import com.openodeon.core.syncRequestEveryFeed
import com.openodeon.core.syncRequestFeed
import com.openodeon.generated.PlaceKind

/**
 * The map's logic without a view: the sheet's rows, chips and search, map links and
 * routes, the camera, attribution, and which feeds a map makes a round read.
 */
class MapTest {
    private fun item(
        id: String,
        name: String?,
        position: Double,
        place: String? = null,
        entity: String? = place?.let { "place" },
    ) = MapFeatureSummary(
        id = id, name = name, label = name, targetEntity = entity, targetId = place, icon = "pin", iconKind = null, iconMediaId = null,
        size = "m", color = null, layer = MapLayer.ICONS, shape = MapShape.POINT, position = position, minZoom = 0.0, center = null, bounds = null,
    )

    /** The schema's fixture feeds (scripts/export-fixtures.ts), through the core's `map-features`. */
    private fun fixtureFeatures(): List<MapFeatureSummary> {
        val feeds = SchemaFixtures.feeds
        val input = Fixtures.obj(
            "map" to feeds["maps"]!!.first(),
            "features" to feeds["map-features"]!!,
            "places" to feeds["places"]!!,
            "tags" to feeds["tags"]!!,
        )
        return mapFeatures(input.toString()).items
    }

    @Test
    fun theSheetListsNamedFeaturesByPositionThenName() {
        val rows = MapSheetModel.listed(listOf(item("b", "Bar", 2.0), item("s", null, 0.0), item("a", "Stage", 1.0), item("c", "Arena", 1.0)))
        assertEquals(listOf("c", "a", "b"), rows.map { it.id })
    }

    @Test
    fun theFixtureMapListsItsFeaturesAndPlacesDrawnAsPoints() {
        val items = fixtureFeatures()
        val listed = MapSheetModel.listed(items).map { it.name }
        // By position: the river walk (scenery), the main stage's raised area, the gate's point. The
        // grounds are the map's venue, not a spot on it.
        assertEquals(listOf("River walk", "Main stage", "Main gate"), listed)
    }

    @Test
    fun chipsAreTheTagsOfTheKindMostPlacesCarry() {
        val places = SchemaFixtures.lookups().places.values.associateBy { it.id }
        val tags = SchemaFixtures.lookups().tags
        val ids = places.keys.toList()
        val food = tags.values.first { it.kind == "place-type" }
        val genre = tags.values.filter { it.kind == "genre" }
        // Three places: two carry place types, one a genre.
        val tagged = mapOf(
            ids[0] to places[ids[0]]!!.copy(tagIds = listOf(food.id, genre[0].id)),
            ids[1] to places[ids[1]]!!.copy(tagIds = listOf(genre[1].id)),
            ids[2] to places[ids[2]]!!.copy(tagIds = listOf(genre[0].id)),
        )
        val items = tagged.keys.mapIndexed { i, p -> item("f$i", "P$i", i.toDouble(), p) } + item("s", "Lake", 9.0)
        val chips = MapSheetModel.chips(items, tagged, tags) { it.wire }
        assertEquals("genre", chips.tagKind)
        assertEquals(genre.sortedBy { it.position }.map { "tag:${it.id}" }, chips.options.map { it.id })
        val rows = MapSheetModel.rows(items, "", emptySet(), "tag:${genre[1].id}", chips)
        assertEquals(listOf("f1"), rows.map { it.id })
        assertEquals(4, MapSheetModel.rows(items, "", emptySet(), null, chips).size)
    }

    @Test
    fun withoutTwoTagsOfAKindChipsArePlaceKinds() {
        val places = SchemaFixtures.lookups().places
        val items = places.values.mapIndexed { i, p -> item("f$i", p.name, i.toDouble(), p.id) }
        val chips = MapSheetModel.chips(items, places, emptyMap()) { it.wire }
        assertNull(chips.tagKind)
        assertEquals(listOf("kind:venue", "kind:stage", "kind:room", "kind:poi"), chips.options.map { it.id })
        val stages = MapSheetModel.rows(items, "", emptySet(), "kind:stage", chips)
        assertTrue(stages.isNotEmpty() && stages.all { places[it.targetId]!!.kind == PlaceKind.Stage })
        // One kind alone filters nothing: no chips.
        val one = MapSheetModel.chips(items.take(1), places, emptyMap()) { it.wire }
        assertTrue(one.options.isEmpty())
    }

    @Test
    fun searchMatchesNamesAsTypedAndWhatTheStoreFound() {
        val items = listOf(item("a", "Café du Lac", 0.0, "p1"), item("b", "Main stage", 1.0, "p2"), item("c", "Toilets", 2.0), item("d", "Truck", 3.0, "t1", "collection:food-trucks"))
        assertEquals(listOf("a"), MapSheetModel.rows(items, "cafe LAC", emptySet(), null, MapSheetModel.chips(items, emptyMap(), emptyMap()) { "" }).map { it.id })
        // The store's search found the place behind a feature (its description), and a custom item.
        val hits = listOf(
            SearchHit("places", "p2", 1.0, "{}"),
            SearchHit("collection:food-trucks", "t1", 1.0, "{}"),
            SearchHit("sessions", "s1", 1.0, "{}"),
        ).mapNotNull(MapSheetModel::hitKey).toSet()
        assertEquals(setOf("place:p2", "collection:food-trucks:t1"), hits)
        assertEquals(listOf("b", "d"), MapSheetModel.rows(items, "open air", hits, null, com.openodeon.app.map.MapChips.NONE).map { it.id })
        assertEquals("c", MapSheetModel.rows(items, "toil", emptySet(), null, com.openodeon.app.map.MapChips.NONE).single().id)
        assertEquals("scenery is found by its own id", "x", MapSheetModel.hitKey(SearchHit("map-features", "x", 1.0, "{}")))
    }

    @Test
    fun mapLinksOpenTheMapOnAFeature() {
        assertEquals(AppLink.To(Destination.EventMap("m1", "place:p1")), AppLinks.fromTarget("map/m1?feature=place:p1"))
        assertEquals(AppLink.To(Destination.EventMap(null, "f1")), AppLinks.fromTarget("map?feature=f1"))
        assertEquals(AppLink.To(Destination.EventMap(null, null)), AppLinks.fromTarget("MAP?feature="))
        // Shared in the scheme's form without link hosts, as an app link on the first host with them.
        val scheme = LinkConfig(scheme = "fete")
        assertEquals("fete://map/m1?feature=place%3Ap1", AppLinks.mapUri(scheme, "m1", "place:p1"))
        assertEquals("fete://map?feature=a%20b", AppLinks.mapUri(scheme, null, "a b"))
        assertNull(AppLinks.mapUri(LinkConfig(), "m1", "f1"))
        val web = LinkConfig("fete", listOf("fete.example.org", "app.fete.example"), "/app")
        assertEquals("https://fete.example.org/app/map/m1?feature=place%3Ap1", AppLinks.mapUri(web, "m1", "place:p1"))
        assertEquals("https://fete.example.org/app/map?feature=a%20b", AppLinks.mapUri(web.copy(scheme = ""), null, "a b"))
        // Each form reads back as the map it was made from.
        for (config in listOf(scheme, web)) {
            assertEquals(AppLink.To(Destination.EventMap("m1", "place:p1")), AppLinks.fromAddress(AppLinks.mapUri(config, "m1", "place:p1"), config))
            assertEquals(AppLink.To(Destination.EventMap(null, "f_1")), AppLinks.fromAddress(AppLinks.mapUri(config, null, "f_1"), config))
            // A feature id the grammar refuses is shared but opens nothing, on either platform.
            assertNull(AppLinks.fromAddress(AppLinks.mapUri(config, null, "a b"), config))
        }
        // A map route survives saving and restoring the back stack, a place id with its colon included.
        for (route in listOf(Route.Map("m1", "place:p1"), Route.Map(null, null), Route.Map(null, "f"))) {
            assertEquals(route, Route.of(route.key))
        }
        assertEquals(Route.Map("m1", "f1"), Route.of(Destination.EventMap("m1", "f1")))
    }

    @Test
    fun theCameraOpensOnTheCoresOpeningViewElseTheStylesCamera() {
        val map = SchemaFixtures.feeds["maps"]!!.first()
        val features = mapFeatures(Fixtures.obj("map" to map, "places" to SchemaFixtures.feeds["places"]!!).toString())
        // What the store's map_data gives: the box, its padding and closest zoom, the map's turn.
        val box = MapLngLatBounds(4.8312, 45.7569, 4.8331, 45.7583)
        val opening = com.openodeon.core.MapOpeningView(box, 40.0, 17.0, 15.0, 30.0)
        val opened = MapCamera.of(com.openodeon.core.MapData(map.toString(), "m", null, null, opening, features))
        assertEquals(box, opened.fit)
        assertEquals(40.0, opened.padding, 0.0)
        assertEquals(17.0, opened.maxZoom, 0.0)
        assertEquals(15.0, opened.bearing, 0.0)
        assertEquals(30.0, opened.pitch, 0.0)
        // Nothing to frame: the style's camera.
        val own = MapCamera.of(com.openodeon.core.MapData(map.toString(), "m", null, null, null, features))
        assertNull(own.fit)
        assertEquals(16.5, own.zoom!!, 0.0)
        // A places block frames its own places, with the map's turn.
        val places = opened.framing(listOf())
        assertEquals(opened, places)
    }

    @Test
    fun theOpeningBoxIsCutToTheCamerasLimit() {
        val limit = MapLngLatBounds(6.128, 45.897, 6.143, 45.906)
        // Features in town, south of the grounds: only the part inside the limit is framed.
        val features = MapLngLatBounds(6.130, 45.880, 6.140, 45.904)
        assertEquals(MapLngLatBounds(6.130, 45.897, 6.140, 45.904), mapOpeningBox(features, limit))
        // Inside the limit, or no limit: the box as it is.
        val inside = MapLngLatBounds(6.131, 45.899, 6.135, 45.901)
        assertEquals(inside, mapOpeningBox(inside, limit))
        assertEquals(features, mapOpeningBox(features, null))
        // Wholly outside: the limit itself.
        assertEquals(limit, mapOpeningBox(MapLngLatBounds(6.2, 45.8, 6.3, 45.85), limit))
    }

    @Test
    fun aFeatureBeyondTheLimitStretchesItJustEnough() {
        val limit = MapLngLatBounds(6.128, 45.897, 6.143, 45.906)
        assertEquals(MapLngLatBounds(6.128, 45.880, 6.143, 45.906), mapLimitReaching(limit, 45.880, 6.135))
        assertEquals(MapLngLatBounds(6.120, 45.897, 6.143, 45.910), mapLimitReaching(limit, 45.910, 6.120))
        assertEquals(limit, mapLimitReaching(limit, 45.900, 6.135))
    }

    @Test
    fun attributionIsTheStylesText() {
        assertEquals("© OpenStreetMap", MapStyles.attribution("""{"sources":{"basemap":{"attribution":"© OpenStreetMap"}}}"""))
        assertNull(MapStyles.attribution("""{"sources":{"features":{}}}"""))
    }

    @Test
    fun aMapFeaturesPageNamesTheCollectionsItsFeaturesStandFor() {
        val page = Fixtures.json(
            "upserts" to listOf(
                Fixtures.obj("id" to "f1", "target" to mapOf("entity" to "collection:food-trucks", "id" to "t1")),
                Fixtures.obj("id" to "f2", "target" to mapOf("entity" to "place", "id" to "p1")),
                Fixtures.obj("id" to "f3", "name" to "Lake"),
            ),
        )
        assertEquals(setOf("collection:food-trucks"), Feeds.mapTargets(page))
        assertFalse(Feeds.drawsMaps(null))
    }

    @Test
    fun liveMapEventsReadTheirFeedsAndTheCollectionsTheirFeaturesNewlyStandFor() = runBlocking {
        val store = Fixtures.store()
        store.seed(Fixtures.bundle, Fixtures.manifest(), 1) {}
        store.run { setLocale("en") }
        val stub = Stub()
        val feature = Fixtures.obj(
            "id" to "f1", "mapId" to "m1", "geometry" to mapOf("type" to "Point", "coordinates" to listOf(6.13, 45.9)),
            "target" to mapOf("entity" to "collection:stalls", "id" to "t1"), "position" to 0, "status" to "published",
            "schemaVersion" to 1, "updatedAt" to "2030-01-01T00:00:00Z",
        )
        stub.handler = { r ->
            val path = r.url.encodedPath.removePrefix("/v1/")
            when (path) {
                "feeds/map-features" -> Stub.Reply(body = Fixtures.feed("map-features", "c9", listOf(feature)))
                "feeds/collections/stalls" -> Stub.Reply(body = Fixtures.feed("collection:stalls", "c9"))
                else -> Stub.Reply(body = Fixtures.feed(path.removePrefix("feeds/"), "c9"))
            }
        }
        val syncer = Fixtures.syncer(stub, store)
        // `maps` and `map-features` are feeds like any other: an event asks a round for that feed.
        val outcome = syncer.sync("en", syncRequestFeed("map-features"))
        assertTrue(outcome.result.succeeded)
        // The bundled event has custom collections, so their definitions are stored: only the
        // collection a feature newly stands for is read.
        assertEquals(listOf("feeds/map-features", "feeds/collections/stalls"), stub.paths())
        // Kept: a later round of every feed reads the collection too.
        stub.handler = { r -> Stub.Reply(body = Fixtures.feed(r.url.encodedPath.substringAfterLast('/'), "c10")) }
        syncer.sync("en", syncRequestEveryFeed())
        assertTrue(stub.paths().containsAll(listOf("feeds/maps", "feeds/map-features", "feeds/collections/stalls")))
    }
}
