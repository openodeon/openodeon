package com.openodeon.app

import android.app.Application
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.content.ContentSource
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.generated.DataQuery
import com.openodeon.generated.Moment
import com.openodeon.generated.QuerySource
import com.openodeon.generated.SponsorsBlock
import com.openodeon.generated.SponsorsProps
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.time.Instant

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class, qualifiers = "en-w411dp-h2000dp")
class SponsorsTest {
    @get:Rule val compose = createComposeRule()

    private val query = DataQuery(source = QuerySource.Partners)

    /** The fixture's partner six times over, as P1 to P6. */
    private val content = object : ContentSource by SchemaFixtures.content() {
        private val base = SchemaFixtures.content()

        override fun query(query: DataQuery, now: Instant): List<JsonElement> {
            if (query.source != QuerySource.Partners) return base.query(query, now)
            val one = base.query(query, now).first().jsonObject
            return (1..6).map { n -> JsonObject(one - "logoId" + mapOf("id" to JsonPrimitive("p$n"), "name" to JsonPrimitive("P$n"))) }
        }
    }

    private fun show(variant: String) {
        val env = BlockEnv(
            content = content,
            lookups = SchemaFixtures.lookups(),
            event = SchemaFixtures.event,
            zone = java.time.ZoneId.of("Europe/Paris"),
            moment = Moment.During,
            now = { SchemaFixtures.now },
            live = false,
            loadImages = false,
            drawMaps = false,
        )
        compose.setContent {
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    BlockRegistry.Render(SponsorsBlock("s", variant, SponsorsProps(query = query)))
                }
            }
        }
        compose.waitForIdle()
    }

    private fun tile(name: String) = compose.onNode(hasText(name) and hasClickAction())

    @Test
    fun aStripIsOneRowOfSmallTiles() {
        show("strip")
        tile("P1").assertWidthIsEqualTo(120.dp).assertHeightIsEqualTo(72.dp)
        val first = tile("P1").getBoundsInRoot()
        val second = tile("P2").getBoundsInRoot()
        val third = tile("P3").getBoundsInRoot()
        assertEquals(first.top, third.top)
        assertTrue(second.left > first.right && third.left > second.right)
    }

    @Test
    fun tiersAreAGridOfRows() {
        show("tiers")
        // Three or more to a row on a phone: the fourth partner starts a second row.
        assertTrue(tile("P4").getBoundsInRoot().top > tile("P1").getBoundsInRoot().top)
    }
}
