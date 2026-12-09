package com.openodeon.app

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.int
import org.junit.Assert.assertEquals
import org.junit.Test
import com.openodeon.core.FilterLayout
import com.openodeon.core.parseFilterPick
import com.openodeon.core.writeFilterPick
import com.openodeon.app.blocks.FilterOption
import com.openodeon.app.blocks.FilterPicks
import com.openodeon.app.blocks.LineupModel
import com.openodeon.app.blocks.VisitorFilter
import com.openodeon.app.blocks.VisitorFilters
import com.openodeon.generated.DataQuery
import com.openodeon.generated.LineupProps
import com.openodeon.generated.OpenodeonJson
import com.openodeon.generated.ParticipantUpsert
import com.openodeon.generated.QuerySource
import java.io.File
import java.time.LocalDate
import java.util.Locale
import java.time.ZoneId
import com.openodeon.app.blocks.Formats

/**
 * Visitor filters (CONTRACT.md, "Visitor filters"), the Rust core's rules as the app calls them,
 * against the shared vectors (`packages/schema/vectors/filters.json`): the layout, picks as written, what picks keep, each
 * option's count, a tag kind's name. Then the picks' saved form and the lineup's filters.
 */
class FiltersTest {
    private val vectors = OpenodeonJson.parseToJsonElement(File(Fixtures.bundleDir, "../../../packages/schema/vectors/filters.json").readText()).jsonObject

    private fun strings(e: Any?): List<String> = (e as JsonArray).map { it.jsonPrimitive.content }

    private fun byKey(e: Any?): Map<String, List<String>> = (e as JsonObject).mapValues { strings(it.value) }

    @Test
    fun theLayoutFollowsTheSharedVectors() {
        val cases = vectors["layout"]!!.jsonArray.map { it.jsonObject }
        assertEquals(9, cases.size)
        for (c in cases) {
            val counts = c["options"]!!.jsonArray.map { it.jsonPrimitive.int }
            val expected = c["expected"]!!.let { if (it is JsonNull) null else it.jsonPrimitive.content }
            val layout = when (VisitorFilters.layout(counts)) {
                FilterLayout.CHIPS -> "chips"
                FilterLayout.BAR -> "bar"
                null -> null
            }
            assertEquals("$counts", expected, layout)
        }
    }

    @Test
    fun picksAreReadAndWrittenAsTheSharedVectors() {
        val cases = vectors["picks"]!!.jsonArray.map { it.jsonObject }
        for (c in cases) {
            val written = c["written"]!!.let { if (it is JsonNull) null else it.jsonPrimitive.contentOrNull }
            val options = strings(c["options"])
            val kept = parseFilterPick(written, options)
            assertEquals("$written", strings(c["kept"]), kept)
            assertEquals("$written", c["rewritten"]!!.jsonPrimitive.content, writeFilterPick(kept, options))
        }
    }

    @Test
    fun listsKeepAndCountAsTheSharedVectors() {
        val cases = vectors["lists"]!!.jsonArray.map { it.jsonObject }
        assertEquals(4, cases.size)
        for (c in cases) {
            val name = c["name"]!!.jsonPrimitive.content
            val options = byKey(c["options"])
            val items = c["items"]!!.jsonArray.map { it.jsonObject }
            val values = items.map { byKey(it["values"]) }
            val picks = byKey(c["picks"])
            val expected = c["expected"]!!.jsonObject
            val counts = expected["counts"]!!.jsonObject.mapValues { (_, o) -> o.jsonObject.mapValues { it.value.jsonPrimitive.int } }
            // Through the filters a block draws.
            val filters = options.map { (k, o) -> VisitorFilter(k, k, o.map { FilterOption(it, it) }) }
            val applied = VisitorFilters.apply(items.indices.toList(), filters, picks) { values[it] }
            assertEquals(name, strings(expected["kept"]), applied.kept.map { items[it]["id"]!!.jsonPrimitive.content })
            assertEquals(name, counts, applied.counts)
        }
    }

    @Test
    fun aTagKindIsNamedAsTheSharedVectors() {
        for (c in vectors["labels"]!!.jsonArray.map { it.jsonObject }) {
            assertEquals(c["expected"]!!.jsonPrimitive.content, VisitorFilters.tagKindLabel(c["kind"]!!.jsonPrimitive.content))
        }
    }

    @Test
    fun picksAndTheSearchAreSavedAndRestored() {
        val picks = FilterPicks()
        picks.toggle("type", "talk")
        picks.toggle("day", "2027-07-11")
        picks.toggle("day", "2027-07-09")
        picks.toggle("type", "talk")
        picks.search = "choir"
        assertEquals(mapOf("day" to listOf("2027-07-11", "2027-07-09")), picks.picks)
        val saved = with(FilterPicks.Saver) { androidx.compose.runtime.saveable.SaverScope { true }.save(picks) }!!
        val restored = FilterPicks.Saver.restore(saved)!!
        assertEquals(picks.picks, restored.picks)
        assertEquals("choir", restored.search)
        restored.clearAll()
        assertEquals(emptyMap<String, List<String>>(), restored.picks)
        assertEquals("", restored.search)
    }

    @Test
    fun theLineupFiltersByItsTagKindNamedByItsLabelThenByDay() {
        val formats = Formats(Locale.ENGLISH, ZoneId.of("Europe/Paris"), true, "06:00")
        fun person(id: String, name: String, tags: List<String>) = ParticipantUpsert(id = id, kind = com.openodeon.generated.ParticipantKind.Person, name = name, tagIds = tags, schemaVersion = 1, position = 0, updatedAt = "2027-07-01T00:00:00Z")
        val people = listOf(person("a", "Aurore", listOf("rock")), person("b", "Les Étoiles", listOf("jazz")), person("c", "Midnight", listOf("rock", "jazz")))
        val days = mapOf("a" to listOf(LocalDate.parse("2027-07-09")), "b" to listOf(LocalDate.parse("2027-07-10")), "c" to listOf(LocalDate.parse("2027-07-09")))
        val tags = { _: String -> listOf(FilterOption("rock", "Rock"), FilterOption("jazz", "Jazz")) }
        val props = LineupProps(query = DataQuery(source = QuerySource.Participants), filterByTagKind = "music-genre", filterByDay = true)
        val filters = LineupModel.filters(props, people, days, formats, "Day", tags)
        assertEquals(listOf("Music genre", "Day"), filters.map { it.name })
        assertEquals(listOf("Genre"), LineupModel.filters(props.copy(filterLabel = "Genre", filterByDay = false), people, days, formats, "Day", tags).map { it.name })
        fun ids(picks: Map<String, List<String>>, search: String = "") = LineupModel.filter(people, days, filters, picks, search).kept.map { it.id }
        assertEquals(listOf("a", "c"), ids(mapOf("tag" to listOf("rock"))))
        assertEquals(listOf("a", "b", "c"), ids(mapOf("tag" to listOf("rock", "jazz"))))
        assertEquals(listOf("c"), ids(mapOf("tag" to listOf("jazz"), "day" to listOf("2027-07-09"))))
        assertEquals(listOf("b"), ids(emptyMap(), search = "etoiles"))
        val counts = LineupModel.filter(people, days, filters, mapOf("day" to listOf("2027-07-10"))).counts
        assertEquals(mapOf("rock" to 0, "jazz" to 1), counts["tag"])
        assertEquals(mapOf("2027-07-09" to 2, "2027-07-10" to 1), counts["day"])
    }
}
