package com.openodeon.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import com.openodeon.app.blocks.Formats
import com.openodeon.app.blocks.SessionModel
import com.openodeon.app.navigation.Destination
import com.openodeon.app.ui.SearchModel
import com.openodeon.core.SearchHit
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.PlaceKind
import com.openodeon.generated.PlaceUpsert
import com.openodeon.generated.PublicationStatus
import com.openodeon.generated.SessionBilling
import com.openodeon.generated.SessionParticipant
import com.openodeon.generated.SessionUpsert
import com.openodeon.generated.TagUpsert
import java.time.Instant
import java.time.ZoneId
import java.util.Locale

/** What a search result's row shows: its picture and the line under its title. */
class SearchTest {
    private val paris = ZoneId.of("Europe/Paris")
    private val formats = Formats(Locale.ENGLISH, paris, true, "06:00")
    private val stage = PlaceUpsert(
        id = "stage", kind = PlaceKind.Stage, name = "Vino Stage", position = 0,
        schemaVersion = 1, updatedAt = "2026-01-01T00:00:00Z",
    )
    private val tags = listOf(
        TagUpsert(id = "punk", kind = "genre", name = "Punk", position = 2, schemaVersion = 1, updatedAt = "2026-01-01T00:00:00Z"),
        TagUpsert(id = "rock", kind = "genre", name = "Rock", position = 1, schemaVersion = 1, updatedAt = "2026-01-01T00:00:00Z"),
    ).associateBy { it.id }
    private val set = SessionUpsert(
        id = "s1", title = "Mägo de Oz", startsAt = "2026-11-28T20:00:00Z", endsAt = "2026-11-28T21:30:00Z",
        participants = listOf(SessionParticipant("p1", SessionBilling.Headliner)), placeId = "stage", imageId = "m-set", position = 0,
        status = PublicationStatus.Published, schemaVersion = 1, updatedAt = "2026-01-01T00:00:00Z",
    )

    private fun hit(collection: String, json: String) = SearchHit(collection, "x", 1.0, json)

    private fun lines(now: String = "2026-11-28T10:00:00Z", sessions: List<SessionUpsert> = listOf(set)) = SearchModel.Lines(
        formats = formats,
        now = Instant.parse(now),
        places = mapOf("stage" to stage),
        tags = tags,
        sessionsOf = SessionModel.byParticipant(sessions, emptyMap()),
    )

    @Test
    fun aSessionShowsItsDayStartAndPlace() {
        val r = SearchModel.result(hit("sessions", OpenodeonJson.encodeToString(SessionUpsert.serializer(), set)), lines())!!
        assertEquals("Mägo de Oz", r.title)
        assertEquals("m-set", r.imageId)
        val parts = r.subtitle!!.split(" · ")
        assertEquals(3, parts.size)
        assertEquals("21:00", parts[1])
        assertEquals("Vino Stage", parts[2])
    }

    @Test
    fun aParticipantShowsTheirNextPerformanceElseTheirTagsInOrder() {
        val json = """{"id":"p1","kind":"group","name":"Mägo de Oz","imageId":"m-p1","tagIds":["punk","rock"],"status":"published","schemaVersion":1,"position":0,"updatedAt":"2026-01-01T00:00:00Z"}"""
        val r = SearchModel.result(hit("participants", json), lines())!!
        assertEquals("m-p1", r.imageId)
        assertTrue(r.subtitle!!.endsWith("21:00 · Vino Stage"))
        val untimed = SearchModel.result(hit("participants", json), lines(sessions = emptyList()))!!
        assertEquals("Rock · Punk", untimed.subtitle)
    }

    @Test
    fun anArticleShowsItsDateAndCover() {
        val json = """{"id":"a1","slug":"a","title":"Gates open","coverId":"m-a","status":"published","publishedAt":"2026-11-20T09:00:00Z","schemaVersion":1,"updatedAt":"2026-11-20T09:00:00Z"}"""
        val r = SearchModel.result(hit("articles", json), lines())!!
        assertEquals("m-a", r.imageId)
        assertEquals(formats.date("2026-11-20T09:00:00Z"), r.subtitle)
    }

    @Test
    fun aPartnersLogoIsDrawnWholeAndAQuestionHasNoPicture() {
        val partner = SearchModel.result(hit("partners", """{"id":"b1","name":"Brewery","logoId":"m-b","position":0,"status":"published","schemaVersion":1,"updatedAt":"2026-01-01T00:00:00Z"}"""), lines())!!
        assertTrue(partner.logo)
        assertEquals("m-b", partner.imageId)
        val faq = SearchModel.result(hit("faqs", """{"id":"q1","question":"Parking?","answer":"**Yes**, at the gate.","position":0,"status":"published","schemaVersion":1,"updatedAt":"2026-01-01T00:00:00Z"}"""), lines())!!
        assertNull(faq.imageId)
        assertEquals("Yes, at the gate.", faq.subtitle)
        assertNull(SearchModel.result(hit("collection:food-trucks", "{}"), lines()))
    }

    @Test
    fun customHitsAreTitledByTheirPresentationAndGroupedUnderTheirCollectionsName() {
        val content = SchemaFixtures.content(SchemaFixtures.exhibitorFeeds)
        fun custom(feed: String, index: Int) = SchemaFixtures.exhibitorFeeds.getValue(feed)[index].let { SearchHit(feed, it.jsonObject["id"]!!.jsonPrimitive.content, 1.0, it.toString()) }
        val trucks = SchemaFixtures.feeds.getValue("collection:food-trucks").first { it.jsonObject["status"]!!.jsonPrimitive.content == "published" }
        val hits = listOf(
            custom("collection:exhibitors", 0),
            SearchHit("collection:food-trucks", trucks.jsonObject["id"]!!.jsonPrimitive.content, 1.0, trucks.toString()),
            custom("collection:exhibitors", 1),
        )
        val (results, names) = SearchModel.custom(content, hits)
        assertEquals(mapOf("collection:exhibitors" to "Exhibitors", "collection:food-trucks" to "Food trucks"), names)
        val atelier = results.first { it.id == "e0000000-0000-4000-8000-000000000001" }
        assertEquals("Atelier Lumière", atelier.title)
        assertEquals("Hand-made lamps", atelier.subtitle)
        assertEquals("3ed1a000-0000-4000-8000-000000000001", atelier.imageId)
        // An item without a subtitle has no line.
        assertNull(results.first { it.id == "e0000000-0000-4000-8000-000000000002" }.subtitle)
        assertEquals(Destination.CollectionItem("exhibitors", atelier.id), SearchModel.destination(atelier))

        // Built-in kinds first in their order, then the collections by name.
        val place = SearchModel.result(hit("places", OpenodeonJson.encodeToString(PlaceUpsert.serializer(), stage)), lines())!!
        val session = SearchModel.result(hit("sessions", OpenodeonJson.encodeToString(SessionUpsert.serializer(), set)), lines())!!
        val sections = SearchModel.sections(results + place + session, names)
        assertEquals(listOf("sessions", "places", "collection:exhibitors", "collection:food-trucks"), sections.map { it.collection })
        assertEquals(listOf(null, null, "Exhibitors", "Food trucks"), sections.map { it.title })
        assertEquals(listOf("Atelier Lumière", "Café Nomade"), sections[2].results.map { it.title })
        // A collection whose definition is not stored is named by its key.
        assertEquals(listOf("exhibitors"), SearchModel.sections(results.filter { it.collection == "collection:exhibitors" }, emptyMap()).map { it.title })
    }
}
