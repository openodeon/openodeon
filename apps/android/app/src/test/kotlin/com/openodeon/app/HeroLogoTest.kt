package com.openodeon.app

import android.app.Application
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.unit.dp
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.annotation.DelicateCoilApi
import coil3.asImage
import coil3.decode.DataSource
import coil3.intercept.Interceptor
import coil3.request.SuccessResult
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.BlockRegistry
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.generated.Block
import com.openodeon.generated.BlockSerializer
import com.openodeon.generated.Moment
import com.openodeon.generated.OpenodeonJson
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** `hero@1`'s logo: drawn in place of the heading, which names it, else the heading's text. */
@OptIn(DelicateCoilApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class, qualifiers = "en-w411dp-h2000dp")
class HeroLogoTest {
    @get:Rule val compose = createComposeRule()

    private val isHeading = SemanticsMatcher.keyIsDefined(SemanticsProperties.Heading)

    /** The `logo` fixture in [variant]. */
    private fun logoHero(variant: String?): Block {
        val json = SchemaFixtures.blocks.first { it.first == "logo" }.third
        val block = if (variant == null) json else JsonObject(json + ("variant" to JsonPrimitive(variant)))
        return OpenodeonJson.decodeFromJsonElement(BlockSerializer, block)
    }

    /** Every image loads at once as a 240 × 80 bitmap, the fixture logo's size. */
    private fun fakeImages() {
        val bitmap = Bitmap.createBitmap(240, 80, Bitmap.Config.ARGB_8888).also {
            Canvas(it).drawRoundRect(0f, 0f, 240f, 80f, 16f, 16f, Paint().apply { color = 0xFFF59E0B.toInt() })
        }
        SingletonImageLoader.setUnsafe { context ->
            ImageLoader.Builder(context).components {
                add(Interceptor { chain -> SuccessResult(bitmap.asImage(), chain.request, DataSource.MEMORY) })
            }.build()
        }
    }

    @After
    fun resetImages() = SingletonImageLoader.reset()

    private fun show(block: () -> Block, loadImages: Boolean) {
        val env = BlockEnv(
            content = SchemaFixtures.content(),
            lookups = SchemaFixtures.lookups(),
            event = SchemaFixtures.event,
            moment = Moment.During,
            now = { SchemaFixtures.now },
            live = false,
            loadImages = loadImages,
            playVideo = false,
        )
        compose.setContent {
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) {
                    Column { BlockRegistry.Render(block()) }
                }
            }
        }
    }

    @Test
    fun theLogoIsTheHeadingNamedByItsText() {
        fakeImages()
        var variant by mutableStateOf<String?>(null)
        show({ logoHero(variant) }, loadImages = true)
        for (v in listOf(null, "video", "poster", "minimal")) {
            variant = v
            val logo = hasContentDescription("Demo Festival") and isHeading
            compose.waitUntil(5_000) { compose.onAllNodes(logo).fetchSemanticsNodes().isNotEmpty() }
            // 240 × 80 within 280 × 140: as wide as the box allows, its ratio kept.
            compose.onNode(logo).assertWidthIsEqualTo(280.dp).assertHeightIsEqualTo(280.dp / 3)
            compose.onNode(hasText("Demo Festival")).assertDoesNotExist()
        }
    }

    @Test
    fun withoutTheImageTheHeadingShows() {
        show({ logoHero(null) }, loadImages = false)
        compose.onNode(hasText("Demo Festival") and isHeading).assertExists()
    }
}
