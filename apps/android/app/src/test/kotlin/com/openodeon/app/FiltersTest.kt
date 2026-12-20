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
import com.openodeon.app.blocks.VisitorFilter
import com.openodeon.app.blocks.VisitorFilters
import com.openodeon.generated.OpenodeonJson
import java.io.File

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
}
