// Runtime check of the generated Kotlin code against verify/cases.
// Run with `pnpm --filter @openodeon/codegen verify:kotlin`.
package verify

import java.io.File
import kotlin.system.exitProcess
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import com.openodeon.generated.ActivitiesFeed
import com.openodeon.generated.ActivityTypesFeed
import com.openodeon.generated.ArticlesFeed
import com.openodeon.generated.Block
import com.openodeon.generated.AppDensity
import com.openodeon.generated.AppFontDesign
import com.openodeon.generated.AppIcon
import com.openodeon.generated.Capabilities
import com.openodeon.generated.CategoriesFeed
import com.openodeon.generated.CustomCollectionsFeed
import com.openodeon.generated.EventMapsFeed
import com.openodeon.generated.FaqsFeed
import com.openodeon.generated.FormsFeed
import com.openodeon.generated.MediaFeed
import com.openodeon.generated.PagesFeed
import com.openodeon.generated.PartnersFeed
import com.openodeon.generated.PlacesFeed
import com.openodeon.generated.PromosFeed
import com.openodeon.generated.SeasonsFeed
import com.openodeon.generated.TagsFeed
import com.openodeon.generated.TicketTypesFeed
import com.openodeon.generated.CustomItem
import com.openodeon.generated.CustomItemUpsert
import com.openodeon.generated.CustomItemsFeed
import com.openodeon.generated.MapFeatureSize
import com.openodeon.generated.MapFeaturesFeed
import com.openodeon.generated.MapGeometry
import com.openodeon.generated.MapIcon
import com.openodeon.generated.HeroBlock
import com.openodeon.generated.HeroShade
import com.openodeon.generated.ImageBlock
import com.openodeon.generated.LayoutSnapshot
import com.openodeon.generated.LinkKind
import com.openodeon.generated.LinkTargetEntity
import com.openodeon.generated.LinkTargetKind
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.ParticipantKind
import com.openodeon.generated.ParticipantsFeed
import com.openodeon.generated.PublicationStatus
import com.openodeon.generated.QuerySource
import com.openodeon.generated.QueryWhen
import com.openodeon.generated.ScheduleBlock
import com.openodeon.generated.ScheduleGroupBy
import com.openodeon.generated.SectionBackground
import com.openodeon.generated.SectionBlock
import com.openodeon.generated.SessionItem
import com.openodeon.generated.SessionBilling
import com.openodeon.generated.SessionUpsert
import com.openodeon.generated.SessionsFeed
import com.openodeon.generated.ThemeFont
import com.openodeon.generated.ThemeMotion
import com.openodeon.generated.ThemeRadius
import com.openodeon.generated.TicketAvailability
import com.openodeon.generated.TicketsBlock
import com.openodeon.generated.WireProtocol

var failures = 0

fun check(ok: Boolean, msg: String) {
    if (!ok) {
        println("FAIL: $msg")
        failures++
    }
}

fun main(args: Array<String>) {
    val cases = File(args[0])
    val json = OpenodeonJson

    val feed = json.decodeFromString(SessionsFeed.serializer(), File(cases, "feed.json").readText())
    check(feed.collection == "sessions", "collection")
    check(feed.upserts.size == 3, "upserts")
    check(feed.upserts[0].participants?.first()?.billing == SessionBilling.Headliner, "known billing")
    check(feed.upserts[0].activityIds == listOf("ac710000-0000-4000-8000-000000000001"), "activityIds")
    check(feed.upserts[0].placeId == "place-tent", "placeId")
    check(feed.upserts[1].participants?.first()?.billing == SessionBilling.Unknown("opener"), "unknown billing")
    check(feed.upserts[1].imageId == null && feed.upserts[1].placeId == null, "missing optionals")
    val encoded = json.encodeToJsonElement(SessionUpsert.serializer(), feed.upserts[1]).jsonObject
    check(
        encoded["participants"]?.jsonArray?.first()?.jsonObject?.get("billing") == JsonPrimitive("opener"),
        "unknown billing round trip",
    )
    check(!encoded.containsKey("imageId"), "null optional not encoded")
    check(feed.tombstones.size == 1, "tombstones")
    check(feed.upserts[0].updatedAt == "2027-07-01T09:00:00.123456Z", "updatedAt")
    check(feed.upserts[1].status == PublicationStatus.Unknown("archived"), "unknown status")
    val untimed = feed.upserts[2]
    check(untimed.startsAt == null && untimed.endsAt == null && untimed.day == "2027-07-10", "session with a day and no time")
    check(
        untimed.links?.map { it.kind } == listOf(LinkKind.Music, LinkKind.Unknown("fanzine")) && untimed.label == "Set surprise",
        "links and label",
    )
    check(untimed.participants?.size == 1 && untimed.position == 2, "participants and position")

    val participants = json.decodeFromString(ParticipantsFeed.serializer(), File(cases, "participants.json").readText())
    check(participants.upserts.map { it.kind } == listOf(ParticipantKind.Group, ParticipantKind.Unknown("duo")), "participant kinds")
    check(
        participants.upserts[0].rank == 1 && participants.upserts[1].rank == null && participants.upserts[1].memberOfId != null,
        "lineup rank and membership",
    )

    // Map features: a geometry is a union tagged by `type`; an unknown one is kept as sent.
    val mapFeatures = json.decodeFromString(MapFeaturesFeed.serializer(), File(cases, "map-features.json").readText())
    val shapes = mapFeatures.upserts.map { it.geometry }
    check(
        mapFeatures.collection == "map-features" && shapes.map { it.type } == listOf("Point", "Polygon", "LineString", "MultiPoint"),
        "map: geometry types",
    )
    check((shapes[0] as MapGeometry.Point).value.coordinates == listOf(4.8312, 45.7569), "map: point")
    val ring = (shapes[1] as MapGeometry.Polygon).value.coordinates[0]
    check(ring.size == 4 && ring.first() == ring.last(), "map: closed ring")
    check((shapes[2] as MapGeometry.LineString).value.coordinates.size == 2, "map: line")
    check(shapes[3] is MapGeometry.Unknown, "map: unknown geometry")
    check(
        mapFeatures.upserts[0].target?.entity == "place" && mapFeatures.upserts[0].icon == MapIcon.Entrance &&
            mapFeatures.upserts[0].size == MapFeatureSize.L,
        "map: target, icon and size",
    )
    check(
        mapFeatures.upserts[1].icon == MapIcon.Unknown("hologram") && mapFeatures.upserts[1].height == 12.0 &&
            mapFeatures.upserts[2].name == "Promenade du fleuve",
        "map: unknown icon, height and name",
    )
    val polygonJson = json.encodeToJsonElement(MapGeometry.serializer(), shapes[1]).jsonObject
    check(polygonJson["type"] == JsonPrimitive("Polygon") && polygonJson["coordinates"]!!.jsonArray.size == 1, "map: polygon encoded")
    val unknownJson = json.encodeToJsonElement(MapGeometry.serializer(), shapes[3]).jsonObject
    check(unknownJson["type"] == JsonPrimitive("MultiPoint") && unknownJson["coordinates"]!!.jsonArray.size == 2, "map: unknown geometry round trip")
    val mapRoundTrip = json.decodeFromString(MapFeaturesFeed.serializer(), json.encodeToString(MapFeaturesFeed.serializer(), mapFeatures))
    check(mapRoundTrip == mapFeatures, "map: feed round trips")

    val custom = json.decodeFromString(CustomItemsFeed.serializer(), File(cases, "custom.json").readText())
    val data = custom.upserts[0].data
    check(custom.collection == "collection:food-trucks", "custom collection name")
    check(
        data["name"] == JsonPrimitive("La Crêpe Mobile") && data["vegetarian"] == JsonPrimitive(true) && data["priceFrom"] == JsonPrimitive(4.5),
        "custom data scalars",
    )
    check(data["extra"] == JsonNull && (data["nested"] as JsonObject)["a"] is JsonArray, "custom data null and nested")
    val reencoded = json.decodeFromString(CustomItem.serializer(), json.encodeToString(CustomItemUpsert.serializer(), custom.upserts[0]))
    check(reencoded.data == data, "custom data round trip")

    val collections = json.decodeFromString(CustomCollectionsFeed.serializer(), File(cases, "collections.json").readText())
    val definition = collections.upserts[0]
    check(collections.collection == "collections" && definition.key == "food-trucks" && definition.name == "Food trucks", "collections: definition")
    val nameProperty = (definition.jsonSchema["properties"] as JsonObject)["name"] as JsonObject
    check(nameProperty["x-odeon-role"] == JsonPrimitive("title"), "collections: schema as JSON")
    check(collections.tombstones.size == 1, "collections: tombstone")
    val collectionsRoundTrip = json.decodeFromString(CustomCollectionsFeed.serializer(), json.encodeToString(CustomCollectionsFeed.serializer(), collections))
    check(collectionsRoundTrip == collections, "collections: feed round trips")

    val snap = json.decodeFromString(LayoutSnapshot.serializer(), File(cases, "snapshot.json").readText())
    val blocks = snap.screens[0].blocks
    check(blocks.map { it.id } == listOf("b1", "b4"), "skipped blocks: ${blocks.map { it.id }}")
    val b1 = blocks[0] as ScheduleBlock
    check(b1.props.query.filter?.`when` == QueryWhen.Unknown("soon"), "unknown when")
    check(b1.props.groupBy == ScheduleGroupBy.Place, "groupBy")
    check(b1.variant == "list", "variant")
    check((blocks[1] as ScheduleBlock).props.query.source == QuerySource.Unknown("exhibitors"), "unknown source")
    check(snap.strings.size == 1 && snap.maintenance?.message == "", "strings and maintenance")
    check(
        snap.event.timeZone == "Europe/Paris" && snap.event.enabledLocales == listOf("en", "fr") && snap.event.dayStartsAt == "06:00",
        "event",
    )
    val blockJson = json.encodeToJsonElement(Block.serializer(), blocks[0]) as JsonObject
    check(
        blockJson["type"] == JsonPrimitive("schedule@1") && blockJson["variant"] == JsonPrimitive("list"),
        "block type and variant encoded",
    )
    check(snap.capsHash == Capabilities.CAPS_HASH, "capsHash")
    check(snap.killSwitches == listOf("block:hero@1", "block:video@1"), "kill switches")
    val app = snap.app!!
    check(app.version == 4 && app.homeScreenId == "programme" && app.name == "Festival démo", "app")
    check(
        app.navigation.tabs.map { it.icon } == listOf(AppIcon.Calendar, AppIcon.Unknown("hologram")) && app.navigation.more.isEmpty(),
        "app: tabs",
    )
    check(
        app.theme.colors.background == "#ffffff" && app.theme.colors.text == null && app.theme.density == AppDensity.Comfortable && app.theme.fontDesign == AppFontDesign.Rounded,
        "app: theme",
    )

    // A web snapshot: site, navigation, theme and pages, with values this build doesn't know.
    val site = json.decodeFromString(LayoutSnapshot.serializer(), File(cases, "site.json").readText())
    check(site.screens.isEmpty() && site.event.startsOn == "2027-07-09" && site.event.endsOn == "2027-07-11", "site: event dates")
    val doc = site.site!!
    check(doc.version == 2 && doc.title == "Festival démo" && doc.seo.description == "Trois jours de musique." && doc.seo.title == null, "site: document")
    val button = doc.headerButton!!
    check(button.kind == LinkTargetKind.Url && button.label == "Billets", "site: header button")
    check(doc.design.settings["columns"] == JsonPrimitive(3) && doc.design.settings["wideHeader"] == JsonPrimitive(true), "site: design settings")
    check(doc.redirects.first().from == "/blog/*" && doc.detailPages?.participants != null, "site: redirects and detail pages")
    val nav = site.navigation!!
    check(nav.header[0].label == "Plus" && nav.header[0].link == null && nav.header[0].children[0].link.kind == LinkTargetKind.Page, "site: sub-menu")
    check(
        nav.header[1].link?.kind == LinkTargetKind.Unknown("carrier-pigeon") && nav.footer.text == "Fait avec *openodeon*.",
        "site: unknown link kind and footer",
    )
    val theme = site.theme!!
    check(
        theme.colors.primary == "#ff3d8b" && theme.fonts.display == ThemeFont.Unbounded && theme.fonts.body == ThemeFont.Unknown("comicSans"),
        "site: theme colors and fonts",
    )
    check(theme.radius == ThemeRadius.Unknown("huge") && theme.motion == ThemeMotion.Subtle, "site: theme radius and motion")
    val page = site.pages!![0]
    check(page.slug == "accueil" && page.slugs["en"] == "home" && page.draft == true && page.noindex == null, "site: page")
    check(page.blocks.map { it.id } == listOf("hero", "section", "tickets", "empty-section"), "site: skipped blocks: ${page.blocks.map { it.id }}")
    val hero = page.blocks[0] as HeroBlock
    check(
        hero.variant == "poster" && hero.props.shade == HeroShade.Unknown("pitch-black") &&
            hero.props.link?.entity == LinkTargetEntity.Unknown("hologram"),
        "site: hero",
    )
    check(hero.moments == listOf(Moment.Before, Moment.Unknown("someday")), "site: moments")
    val section = page.blocks[1] as SectionBlock
    check(section.props.background == SectionBackground.Accent && section.children.map { it.id } == listOf("text", "img"), "site: section children")
    val image = section.children[1] as ImageBlock
    check(image.props.items[0].caption == "L'an dernier" && image.props.items[1].caption == null, "site: image items")
    val tickets = page.blocks[2] as TicketsBlock
    check(
        tickets.props.items[0].price == 129.5 && tickets.props.items[0].availability == TicketAvailability.Unknown("waitlist"),
        "site: tickets",
    )
    val empty = page.blocks[3] as SectionBlock
    check(empty.children.isEmpty() && empty.moments == null, "site: empty section")
    val sectionJson = json.encodeToJsonElement(Block.serializer(), page.blocks[1]).jsonObject
    check(
        sectionJson["type"] == JsonPrimitive("section@1") &&
            sectionJson["children"]!!.jsonArray.last().jsonObject["type"] == JsonPrimitive("image@1") &&
            !sectionJson.containsKey("moments"),
        "site: section encoded",
    )
    val heroJson = json.encodeToJsonElement(Block.serializer(), page.blocks[0]).jsonObject
    check(heroJson["moments"] == JsonArray(listOf(JsonPrimitive("before"), JsonPrimitive("someday"))), "site: moments encoded")

    // The schema's own web fixture: every fixture of every block decodes, none is skipped.
    val fixtureText = File(cases, "site-fixture.json").readText()
    val fixture = json.decodeFromString(LayoutSnapshot.serializer(), fixtureText)
    val fixtureRaw = json.parseToJsonElement(fixtureText).jsonObject
    val fixtureTypes = sortedSetOf<String>()
    for ((fixturePage, rawPage) in fixture.pages!!.zip(fixtureRaw["pages"]!!.jsonArray)) {
        val rawBlocks = rawPage.jsonObject["blocks"]!!.jsonArray
        check(fixturePage.blocks.size == rawBlocks.size, "fixture: no block skipped on ${fixturePage.slug}")
        for ((block, rawBlock) in fixturePage.blocks.zip(rawBlocks)) {
            fixtureTypes.add(block.type)
            if (block is SectionBlock) {
                check(block.children.size == (rawBlock.jsonObject["children"]?.jsonArray?.size ?: 0), "fixture: no child skipped in ${block.id}")
            }
            val back = json.encodeToJsonElement(Block.serializer(), block)
            check(json.decodeFromJsonElement(Block.serializer(), back) == block, "fixture: ${block.id} round trips")
        }
    }
    check(fixtureTypes.containsAll(Capabilities.BLOCK_TYPES) && fixtureTypes.size == 22, "fixture: every block type")
    check(fixture.site?.title == "Festival démo", "fixture: site")

    val missing = runCatching { json.decodeFromString(SessionItem.serializer(), """{"id":"x"}""") }
    check(missing.isFailure, "missing required field fails")
    check(WireProtocol.CURRENT == 1 && Capabilities.BLOCK_TYPES.size == 20 && "schedule@1" in Capabilities.BLOCK_TYPES && "embed@1" !in Capabilities.BLOCK_TYPES, "protocol and capabilities")
    check(SessionBilling.fromWire("support") == SessionBilling.Support && SessionBilling.known.size == 2, "enum helpers")

    // The current server's output in the current protocol (written by apps/server/test/v1/decoders.test.ts).
    val server = File(args[1])

    // The app snapshot of a client that renders every app block: no block is skipped, children
    // included, and every app block type is there.
    val serverSnapText = File(server, "snapshot.json").readText()
    val serverSnap = json.decodeFromString(LayoutSnapshot.serializer(), serverSnapText)
    check(
        serverSnap.proto == WireProtocol.CURRENT && serverSnap.event.timeZone == "Europe/Paris" && serverSnap.event.dayStartsAt == "06:00",
        "server snapshot",
    )
    check((serverSnap.screens[0].blocks[0] as? ScheduleBlock)?.variant == "list", "server block variant")
    val serverRawScreens = json.parseToJsonElement(serverSnapText).jsonObject["screens"]!!.jsonArray
    check(serverSnap.screens.size == serverRawScreens.size, "server snapshot: screens")
    val serverTypes = sortedSetOf<String>()
    for ((screen, rawScreen) in serverSnap.screens.zip(serverRawScreens)) {
        val decoded = withChildren(screen.blocks)
        val raw = rawCount(rawScreen.jsonObject["blocks"]!!.jsonArray)
        check(decoded.size == raw, "server snapshot: ${decoded.size} of $raw blocks decoded on ${screen.id}")
        decoded.mapTo(serverTypes) { it.type }
    }
    check(serverTypes == Capabilities.BLOCK_TYPES.toSortedSet(), "server snapshot: every app block type: $serverTypes")

    // Every feed the server serves, by its path under /v1/feeds: every upsert decodes into its item.
    val feedsDir = File(server, "feeds")
    val serverFeeds = listOf(
        ServedFeed("sessions", "sessions", feed(SessionsFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("participants", "participants", feed(ParticipantsFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("activities", "activities", feed(ActivitiesFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("activity-types", "activity-types", feed(ActivityTypesFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("places", "places", feed(PlacesFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("categories", "categories", feed(CategoriesFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("seasons", "seasons", feed(SeasonsFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("tags", "tags", feed(TagsFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("partners", "partners", feed(PartnersFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("articles", "articles", feed(ArticlesFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("faqs", "faqs", feed(FaqsFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("pages", "pages", feed(PagesFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("media", "media", feed(MediaFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("forms", "forms", feed(FormsFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("promos", "promos", feed(PromosFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("maps", "maps", feed(EventMapsFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("map-features", "map-features", feed(MapFeaturesFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("collections", "collections", feed(CustomCollectionsFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("ticket-types", "ticket-types", feed(TicketTypesFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
        ServedFeed("collections/food-trucks", "collection:food-trucks", feed(CustomItemsFeed.serializer()) { FeedRead(it.proto, it.collection, it.upserts.size) }),
    )
    val feedFiles = feedsDir.walk().filter { it.isFile && it.extension == "json" }
        .map { it.relativeTo(feedsDir).invariantSeparatorsPath.removeSuffix(".json") }.toSortedSet()
    check(feedFiles == serverFeeds.map { it.path }.toSortedSet(), "server feeds: files $feedFiles")
    for (served in serverFeeds) {
        val text = File(feedsDir, "${served.path}.json").readText()
        val raw = json.parseToJsonElement(text).jsonObject["upserts"]!!.jsonArray.size
        val got = runCatching { served.decode(text) }
        got.exceptionOrNull()?.let { check(false, "server feed ${served.path}: $it") }
        val read = got.getOrNull() ?: continue
        check(read.proto == WireProtocol.CURRENT && read.collection == served.collection, "server feed ${served.path}: proto and collection")
        check(raw > 0 && read.upserts == raw, "server feed ${served.path}: ${read.upserts} of $raw upserts decoded")
    }
    val serverFeed = json.decodeFromString(SessionsFeed.serializer(), File(feedsDir, "sessions.json").readText())
    check(serverFeed.upserts.size == 12 && serverFeed.tombstones.size == 1, "server feed")
    check(serverFeed.upserts.any { it.startsAt == null && it.day == null }, "server feed: a session without times")

    if (failures > 0) {
        println("kotlin verify: $failures failure(s)")
        exitProcess(1)
    }
    println("kotlin verify: ok")
}

fun withChildren(blocks: List<Block>): List<Block> =
    blocks.flatMap { if (it is SectionBlock) listOf(it) + withChildren(it.children) else listOf(it) }

fun rawCount(blocks: JsonArray): Int =
    blocks.sumOf { 1 + rawCount(it.jsonObject["children"]?.jsonArray ?: JsonArray(emptyList())) }

data class FeedRead(val proto: Int, val collection: String, val upserts: Int)

class ServedFeed(val path: String, val collection: String, val decode: (String) -> FeedRead)

fun <F> feed(serializer: KSerializer<F>, read: (F) -> FeedRead): (String) -> FeedRead =
    { read(OpenodeonJson.decodeFromString(serializer, it)) }
