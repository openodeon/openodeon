package com.openodeon.app

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import com.openodeon.app.blocks.CollectionPart
import com.openodeon.app.blocks.CollectionValues
import com.openodeon.app.blocks.Formats
import com.openodeon.app.content.CollectionItems
import com.openodeon.app.content.StoreContentSource
import com.openodeon.app.map.MapSheetModel
import com.openodeon.app.navigation.Destination
import com.openodeon.app.sync.ContentBundle
import com.openodeon.app.sync.Feeds
import com.openodeon.app.sync.decodeSnapshot
import com.openodeon.core.CollectionField
import com.openodeon.core.CollectionFieldValue
import com.openodeon.core.CollectionScalarValue
import com.openodeon.core.MapFeatureSummary
import com.openodeon.core.MapLayer
import com.openodeon.core.MapShape
import com.openodeon.core.mergeSyncRequests
import com.openodeon.core.syncRequestFeed
import com.openodeon.core.syncRequestLinked
import com.openodeon.generated.BlockSerializer
import com.openodeon.generated.CollectionBlock
import com.openodeon.generated.DataQuery
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.QuerySort
import com.openodeon.generated.QuerySource
import java.io.ByteArrayInputStream
import java.io.File
import java.time.ZoneId
import java.util.Locale

/**
 * Custom collections: what a round syncs for them, how a `collection@1` block's query
 * and its collection's definition resolve (the schema fixtures, and the store seeded offline from
 * a bundle), what a card shows of the core's presentation, and a map feature's custom item.
 */
class CollectionTest {
    private val paris = ZoneId.of("Europe/Paris")
    private val en = Formats(Locale.ENGLISH, paris, true, null)

    private fun exhibitorsBlock(name: String): CollectionBlock {
        val b = SchemaFixtures.exhibitors["blocks"]!!.let { it as kotlinx.serialization.json.JsonArray }
            .map { it.jsonObject }.first { (it["name"] as kotlinx.serialization.json.JsonPrimitive).content == name }
        return OpenodeonJson.decodeFromJsonElement(BlockSerializer, b["block"]!!) as CollectionBlock
    }

    private val exhibitorsQuery = DataQuery(source = QuerySource.Custom, collection = "exhibitors", sort = QuerySort.Position)

    // ------------------------------------------------------------------ the planner

    @Test
    fun aCollectionBlockHasItsQueryAndTheCollectionsHaveTheirFiles() {
        val block = exhibitorsBlock("list")
        assertEquals(block.props.query, Feeds.queryOf(block))
        assertEquals("feeds/collections", Feeds.path(Feeds.COLLECTIONS))
        assertEquals("collections.json", Feeds.fileName(Feeds.COLLECTIONS))
    }

    // ------------------------------------------------------------------ resolution

    @Test
    fun theFixtureBlocksResolveTheirItemsAndTheCollectionsSchema() {
        val content = SchemaFixtures.content()
        val fixtures = SchemaFixtures.blocks.filter { it.second == CollectionBlock.TYPE }
        assertEquals(listOf("default", "vegetarian-list"), fixtures.map { it.first })
        for ((_, _, json) in fixtures) {
            val block = OpenodeonJson.decodeFromJsonElement(BlockSerializer, json) as CollectionBlock
            val cards = CollectionItems.cards(content, block.props.query, SchemaFixtures.now)
            // The draft "Burger Bus" is not served.
            assertEquals(listOf("La Crêpe Mobile"), cards.map { it.presentation.title })
            val p = cards.single().presentation
            assertEquals("Sweet and savoury crêpes.", p.text)
            assertEquals("collection:food-trucks", cards.single().feed)
            // `name` and `menu` carry roles; the rest are fields in the schema's order (by name).
            assertEquals(listOf("cuisines", "placeId", "priceFrom", "vegetarian"), p.fields.map { it.name })
            assertEquals(listOf("Cuisines", "Pitch", "Price from", "Vegetarian"), p.fields.map { it.label })
            // The pitch is a place the feeds do not serve: no name, so the card leaves it out.
            assertEquals(emptyMap<String, String>(), cards.single().names)
            val summary = CollectionValues.summary(p.fields, en, cards.single().names, 3)
            assertEquals(listOf("Cuisines" to "crepes", "Price from" to "4.5"), summary.values)
            assertEquals(listOf("Vegetarian"), summary.flags)
        }
    }

    @Test
    fun anItemIsPresentedFromItsCollectionsDefinitionAndItsRefsAreNamed() {
        val content = SchemaFixtures.content(SchemaFixtures.exhibitorFeeds)
        val cards = CollectionItems.cards(content, exhibitorsQuery, SchemaFixtures.now)
        assertEquals(listOf("Atelier Lumière", "Café Nomade", "Les Cordes Sensibles"), cards.map { it.presentation.title })
        val first = cards[0]
        val p = first.presentation
        assertEquals("Hand-made lamps", p.subtitle)
        assertEquals("3ed1a000-0000-4000-8000-000000000001", p.imageId)
        assertEquals("https://www.atelier-lumiere.example/stand", p.link)
        assertEquals(listOf("Lamps from recycled glass, made in Lyon.", "Workshops every afternoon."), CollectionValues.paragraphs(p.text!!))
        // x-odeon-order first; a role's property is no field.
        assertEquals(listOf("booth", "hall", "opens", "founded", "rating", "contact", "category", "organic", "stepFree"), p.fields.map { it.name })
        assertEquals(CollectionFieldValue.Single(CollectionScalarValue.Ref("participant", "9a470000-0000-4000-8000-000000000004")), p.fields.first { it.name == "contact" }.value)
        assertEquals(mapOf("participant:9a470000-0000-4000-8000-000000000004" to "Léa Martin"), first.names)
        // A participant the app does not hold has no name.
        assertEquals(emptyMap<String, String>(), cards[1].names)

        // The same items by id, in the order asked; one that is not there is left out.
        val byId = CollectionItems.cards(content, "collection:exhibitors", listOf("e0000000-0000-4000-8000-000000000003", "nope", "e0000000-0000-4000-8000-000000000001"))
        assertEquals(listOf("Les Cordes Sensibles", "Atelier Lumière"), byId.map { it.presentation.title })
    }

    @Test
    fun withoutItsDefinitionAnItemIsNamedByItsNameAndHasNoFields() {
        // The `collections` feed not stored yet: an empty schema.
        val content = SchemaFixtures.content(SchemaFixtures.exhibitorFeeds.filterKeys { it != Feeds.COLLECTIONS })
        val cards = CollectionItems.cards(content, DataQuery(source = QuerySource.Custom, collection = "food-trucks"), SchemaFixtures.now)
        assertEquals("La Crêpe Mobile", cards.single().presentation.title)
        // The fixture's own definition is in `collections`; without it there is no title role.
        val bare = CollectionItems.present(null, SchemaFixtures.exhibitorFeeds.getValue("collection:exhibitors").first())!!
        assertEquals("", bare.title)
        assertTrue(bare.fields.isEmpty())
        assertNull(bare.text)
        // A query over another source, or a custom one without a key, gives no cards.
        assertTrue(CollectionItems.cards(content, DataQuery(source = QuerySource.Places), SchemaFixtures.now).isEmpty())
        assertTrue(CollectionItems.cards(content, DataQuery(source = QuerySource.Custom), SchemaFixtures.now).isEmpty())
    }

    @Test
    fun theStoreSeededOfflineFromABundleResolvesTheBlockAndTheDefinition() = runBlocking {
        val manifest = Fixtures.manifest()
        val extra = SchemaFixtures.exhibitorFeeds.mapKeys { (feed, _) -> "en/${Feeds.fileName(feed)}" }.mapValues { (path, items) ->
            val feed = path.removePrefix("en/").removeSuffix(".json").replace("collection-", "collection:")
            Fixtures.json("proto" to 1, "collection" to feed, "cursor" to "1", "epoch" to 0, "full" to true, "upserts" to items.toList(), "tombstones" to emptyList<Any>())
        }
        val bundle = ContentBundle { path -> extra[path]?.let(::ByteArrayInputStream) ?: File(Fixtures.bundleDir, path).inputStream() }
        val withCollections = manifest.copy(locales = listOf("en"), feeds = manifest.feeds + listOf(Feeds.COLLECTIONS, "collection:exhibitors"))
        val store = Fixtures.store()
        store.seed(bundle, withCollections, 1) {}
        val event = decodeSnapshot(Fixtures.data("en", "snapshot.json")).event
        val content = StoreContentSource(store.store, "en", event, 1)
        val cards = CollectionItems.cards(content, exhibitorsQuery, Fixtures.midFestivalNow)
        assertEquals(listOf("Atelier Lumière", "Café Nomade", "Les Cordes Sensibles"), cards.map { it.presentation.title })
        assertEquals(listOf("Booth", "Hall", "Opens", "Founded", "Rating", "Contact", "Category", "Organic", "Step-free"), cards[0].presentation.fields.map { it.label })
        assertEquals("exhibitors", CollectionItems.definitions(content, listOf("c0110000-0000-4000-8000-0000000000e1")).values.single().key)
    }

    // ------------------------------------------------------------------ what a card shows

    @Test
    fun aCardShowsAFewValuesInTheLocaleAndTheEventsTimeZone() {
        val content = SchemaFixtures.content(SchemaFixtures.exhibitorFeeds)
        val first = CollectionItems.cards(content, exhibitorsQuery, SchemaFixtures.now).first()
        val fields = first.presentation.fields
        val all = CollectionValues.summary(fields, en, first.names, 10)
        assertEquals(
            listOf(
                "Booth" to "B12",
                "Hall" to "2",
                // 08:30 UTC is 10:30 in Paris.
                "Opens" to en.dateTime(java.time.Instant.parse("2027-07-10T08:30:00Z")),
                "Founded" to en.date(java.time.LocalDate.parse("2014-03-01")),
                "Rating" to "4.5",
                "Contact" to "Léa Martin",
                "Category" to "crafts",
            ),
            all.values,
        )
        assertTrue(all.values.first { it.first == "Opens" }.second.contains("10:30"))
        // A false yes/no field shows nothing; a true one is a label.
        assertEquals(listOf("Step-free"), all.flags)
        // At most the asked number of values; the flags still show.
        val two = CollectionValues.summary(fields, en, first.names, 2)
        assertEquals(listOf("Booth", "Hall"), two.values.map { it.first })
        assertEquals(listOf("Step-free"), two.flags)
        // Without the contact's name, the next value takes its place.
        val unnamed = CollectionValues.summary(fields, en, emptyMap(), 10)
        assertTrue(unnamed.values.none { it.first == "Contact" })

        val de = Formats(Locale.GERMAN, paris, true, null)
        assertEquals("4,5", CollectionValues.text(CollectionScalarValue.Number(4.5), de, emptyMap()))
        assertEquals("1.200", CollectionValues.text(CollectionScalarValue.Integer(1200), de, emptyMap()))
        assertEquals("cordes.example", CollectionValues.text(CollectionScalarValue.Url("https://cordes.example/brochure.pdf"), en, emptyMap()))
        assertNull(CollectionValues.text(CollectionScalarValue.Ref("media", "3ed1a000-0000-4000-8000-000000000001"), en, emptyMap()))
        assertNull(CollectionValues.text(CollectionScalarValue.Date("not a date"), en, emptyMap()))
        assertEquals(
            "burgers, vegan",
            CollectionValues.text(CollectionFieldValue.Multiple(listOf(CollectionScalarValue.EnumValue("burgers"), CollectionScalarValue.Ref("place", "x"), CollectionScalarValue.EnumValue("vegan"))), en, emptyMap()),
        )
        assertNull(CollectionValues.text(CollectionFieldValue.Multiple(listOf(CollectionScalarValue.Ref("place", "x"))), en, emptyMap()))
        assertEquals(listOf("One.", "Two\nlines."), CollectionValues.paragraphs("  One.  \n \n\nTwo\nlines.\n\n"))
    }

    // ------------------------------------------------------------------ the map's sheet

    private fun feature(id: String, entity: String?, target: String?) = MapFeatureSummary(
        id = id, name = id, label = id, targetEntity = entity, targetId = target, icon = "pin", iconKind = null, iconMediaId = null,
        size = "m", color = null, layer = MapLayer.ICONS, shape = MapShape.POINT, position = 0.0, minZoom = 0.0, center = null, bounds = null,
    )

    @Test
    fun aMapFeaturesCustomItemIsPresentedForTheSheet() {
        val content = SchemaFixtures.content(SchemaFixtures.exhibitorFeeds)
        val cards = MapSheetModel.customCards(
            content,
            listOf(
                feature("f1", "collection:exhibitors", "e0000000-0000-4000-8000-000000000001"),
                feature("f2", "collection:food-trucks", "c0111000-0000-4000-8000-000000000001"),
                feature("f3", "collection:exhibitors", "gone"),
                feature("f4", "place", "91ace000-0000-4000-8000-000000000003"),
                feature("f5", null, null),
            ),
        )
        assertEquals(setOf("f1", "f2"), cards.keys)
        assertEquals("Hand-made lamps", cards.getValue("f1").presentation.subtitle)
        assertEquals("Sweet and savoury crêpes.", cards.getValue("f2").presentation.text)
    }

    @Test
    fun aPickedFeaturesDetailsOpenItsPlaceOrItsCustomItem() {
        val content = SchemaFixtures.content(SchemaFixtures.exhibitorFeeds)
        val custom = feature("f1", "collection:exhibitors", "e0000000-0000-4000-8000-000000000001")
        val card = MapSheetModel.customCards(content, listOf(custom)).getValue("f1")
        assertEquals(Destination.CollectionItem("exhibitors", "e0000000-0000-4000-8000-000000000001"), MapSheetModel.details(custom, card) { false })
        // An item the store does not hold has no card, and so no details.
        assertNull(MapSheetModel.details(feature("f3", "collection:exhibitors", "gone"), null) { false })
        val place = feature("f4", "place", "p1")
        assertEquals(Destination.Place("p1"), MapSheetModel.details(place, null) { it == "p1" })
        assertNull(MapSheetModel.details(place, null) { false })
        assertNull(MapSheetModel.details(feature("f5", null, null), null) { true })
    }

    // ------------------------------------------------------------------ an item's screen

    @Test
    fun anItemsScreenShowsEveryFieldInOrderAndItsRefsOpenWhatTheAppHolds() {
        val content = SchemaFixtures.content(SchemaFixtures.exhibitorFeeds)
        val item = CollectionItems.item(content, "exhibitors", "e0000000-0000-4000-8000-000000000001")!!
        assertEquals("Atelier Lumière", item.title)
        assertEquals("Exhibitors", item.collectionName)
        assertEquals("collection:exhibitors", item.card.feed)
        val entries = CollectionValues.entries(item.card.presentation.fields, en, item.card.names)
        assertEquals(listOf("Booth", "Hall", "Opens", "Founded", "Rating", "Contact", "Category", "Organic", "Step-free"), entries.map { it.label })
        fun parts(name: String) = entries.first { it.name == name }.parts
        assertEquals(listOf(CollectionPart.Text("B12")), parts("booth"))
        assertEquals(listOf(CollectionPart.Text("4.5")), parts("rating"))
        assertEquals(listOf(CollectionPart.Link("Léa Martin", Destination.Participant("9a470000-0000-4000-8000-000000000004"))), parts("contact"))
        // Every yes/no value shows, false ones too.
        assertEquals(listOf(CollectionPart.Flag(false)), parts("organic"))
        assertEquals(listOf(CollectionPart.Flag(true)), parts("stepFree"))

        // A participant the app does not hold: the field is left out.
        val cafe = CollectionItems.item(content, "exhibitors", "e0000000-0000-4000-8000-000000000002")!!
        assertTrue(CollectionValues.entries(cafe.card.presentation.fields, en, cafe.card.names).none { it.name == "contact" })
        // A web address opens the page, named by its host.
        val cordes = CollectionItems.item(content, "exhibitors", "e0000000-0000-4000-8000-000000000003")!!
        assertEquals(
            listOf(CollectionPart.Link("cordes.example", Destination.Web("https://cordes.example/brochure.pdf"))),
            CollectionValues.entries(cordes.card.presentation.fields, en, cordes.card.names).first { it.name == "brochure" }.parts,
        )
        // Not in the store, or a collection it does not hold: the missing state.
        assertNull(CollectionItems.item(content, "exhibitors", "nope"))
        assertNull(CollectionItems.item(content, "stalls", "e0000000-0000-4000-8000-000000000001"))
    }

    @Test
    fun anItemWithoutATitleIsTitledByItsCollection() {
        val untitled = Fixtures.obj(
            "id" to "e0000000-0000-4000-8000-000000000009", "collectionId" to "c0110000-0000-4000-8000-0000000000e1",
            "data" to mapOf("booth" to "D1"), "position" to 9, "status" to "published", "schemaVersion" to 1, "updatedAt" to "2027-07-01T00:00:00Z",
        )
        val feeds = SchemaFixtures.exhibitorFeeds.toMutableMap()
        feeds["collection:exhibitors"] = kotlinx.serialization.json.JsonArray(feeds.getValue("collection:exhibitors") + untitled)
        val item = CollectionItems.item(SchemaFixtures.content(feeds), "exhibitors", "e0000000-0000-4000-8000-000000000009")!!
        assertEquals("", item.card.presentation.title)
        assertEquals("Exhibitors", item.title)
    }

    @Test
    fun aListOfRefsShowsPicturesAndLinksToTheItemsTheAppHolds() {
        val field = CollectionField(
            "related", "Related",
            CollectionFieldValue.Multiple(
                listOf(
                    CollectionScalarValue.Ref("media", "m1"),
                    CollectionScalarValue.Ref("media", "not-held"),
                    CollectionScalarValue.Ref("place", "p1"),
                    CollectionScalarValue.Ref("collection:food-trucks", "t1"),
                    CollectionScalarValue.Ref("session", "s-not-held"),
                    CollectionScalarValue.Ref("session", "s1"),
                ),
            ),
        )
        val names = mapOf("place:p1" to "Pitch 4", "collection:food-trucks:t1" to "La Crêpe Mobile", "session:s1" to "Opening")
        assertEquals(
            listOf(
                CollectionPart.Image("m1"),
                CollectionPart.Link("Pitch 4", Destination.Place("p1")),
                CollectionPart.Link("La Crêpe Mobile", Destination.CollectionItem("food-trucks", "t1")),
                CollectionPart.Link("Opening", Destination.Session("s1")),
            ),
            CollectionValues.entries(listOf(field), en, names) { it == "m1" }.single().parts,
        )
        // Nothing of it shows: no field.
        assertTrue(CollectionValues.entries(listOf(field), en, emptyMap()) { false }.isEmpty())
    }

    // ------------------------------------------------------------------ a link's collection

    @Test
    fun aLinksCollectionIsReadInARoundThoughTheSnapshotDoesNotNeedIt() = runBlocking {
        val store = Fixtures.store()
        store.seed(Fixtures.bundle, Fixtures.manifest(), 1) {}
        store.run { setLocale("en") }
        val stub = Stub()
        stub.handler = { r ->
            when (val path = r.url.encodedPath.removePrefix("/v1/")) {
                "feeds/collections/nowhere" -> Stub.Reply(status = 404, body = Fixtures.json("error" to mapOf("code" to "not_found")))
                else -> Stub.Reply(body = Fixtures.feed(path.removePrefix("feeds/").replace("collections/", "collection:"), "c9"))
            }
        }
        val syncer = Fixtures.syncer(stub, store)
        val outcome = syncer.sync("en", syncRequestLinked("collection:stalls"))
        assertTrue(outcome.result.succeeded)
        // A link alone reads the definitions with its collection, though the snapshot needs them.
        assertEquals(setOf("feeds/collections", "feeds/collections/stalls"), stub.paths().toSet())
        // A key no collection has: a 404 that fails nothing.
        stub.requests.clear()
        val both = mergeSyncRequests(syncRequestLinked("collection:nowhere"), syncRequestFeed("sessions"))
        assertTrue(syncer.sync("en", both).result.succeeded)
        assertEquals(setOf("feeds/sessions", "feeds/collections", "feeds/collections/nowhere"), stub.paths().toSet())
    }
}
