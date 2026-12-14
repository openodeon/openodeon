package com.openodeon.app.go

import android.content.res.AssetManager
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontSynthesis
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import com.openodeon.app.theme.LocalIsDark
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.generated.AppDensity
import com.openodeon.generated.AppFontDesign
import com.openodeon.generated.AppTheme
import com.openodeon.generated.ThemeColors
import com.openodeon.generated.ThemeMotion

/**
 * openodeon's own look (`assets/README.md`), which Go's own screens wear: the start screen, a link
 * being opened and why one did not open. Greys only, the admin's tones in the device's light or
 * dark mode, and Sora for every text. The shell on a draft wears the event's theme instead.
 */
internal object GoBrand {
    /**
     * Chalk ground, graphite text and fills. `surface` is the ground of an error's badge and
     * `border` the outline of a button, at 3:1 on the ground.
     */
    val light = theme(
        ThemeColors(
            background = "#F4F4F2", surface = "#E4E4E2", surfaceRaised = "#FFFFFF", border = "#85888D", text = "#2A2B2E",
            muted = "#63666B", primary = "#2A2B2E", onPrimary = "#FFFFFF", accent = "#2A2B2E", onAccent = "#FFFFFF",
        ),
    )

    val dark = theme(
        ThemeColors(
            background = "#1B1C1E", surface = "#34363A", surfaceRaised = "#232427", border = "#7C7F84", text = "#EDEDEB",
            muted = "#A3A5A9", primary = "#F4F4F2", onPrimary = "#2A2B2E", accent = "#F4F4F2", onAccent = "#2A2B2E",
        ),
    )

    /** The corners of a button. */
    val buttonShape = RoundedCornerShape(14.dp)

    /** Sora, the brand's face (`apps/go/brand`, among Go's assets only): one variable file, drawn at the weight asked. */
    @OptIn(ExperimentalTextApi::class)
    fun sora(assets: AssetManager): FontFamily = FontFamily(
        (100..800 step 100).map { w ->
            Font("brand/sora.ttf", assets, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w)))
        },
    )

    private fun theme(colors: ThemeColors) =
        AppTheme(colors = colors, density = AppDensity.Regular, fontDesign = AppFontDesign.Default, motion = ThemeMotion.Full)
}

/** The brand's ground, tones and face for Go's own screens. */
@Composable
internal fun GoBrandTheme(content: @Composable () -> Unit) {
    val assets = LocalContext.current.assets
    val sora = remember(assets) { GoBrand.sora(assets) }
    OpenodeonTheme(if (isSystemInDarkTheme()) GoBrand.dark else GoBrand.light) {
        val base = MaterialTheme.typography
        MaterialTheme(typography = remember(base, sora) { base.drawnIn(sora) }, content = content)
    }
}

/** Every style in [family], which the system never makes bold or italic. */
private fun Typography.drawnIn(family: FontFamily): Typography {
    fun TextStyle.own() = copy(fontFamily = family, fontSynthesis = FontSynthesis.None)
    return Typography(
        displayLarge = displayLarge.own(), displayMedium = displayMedium.own(), displaySmall = displaySmall.own(),
        headlineLarge = headlineLarge.own(), headlineMedium = headlineMedium.own(), headlineSmall = headlineSmall.own(),
        titleLarge = titleLarge.own(), titleMedium = titleMedium.own(), titleSmall = titleSmall.own(),
        bodyLarge = bodyLarge.own(), bodyMedium = bodyMedium.own(), bodySmall = bodySmall.own(),
        labelLarge = labelLarge.own(), labelMedium = labelMedium.own(), labelSmall = labelSmall.own(),
    )
}

/**
 * The product's name as the logo sets it: "open" light and "odeon" bold, one word in lower case,
 * then "Go".
 */
@Composable
internal fun GoWordmark(modifier: Modifier = Modifier) {
    // The product's name, the same in every language.
    val name = remember {
        buildAnnotatedString {
            withStyle(SpanStyle(fontWeight = FontWeight.Light)) { append("open") }
            withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append("odeon") }
            withStyle(SpanStyle(fontWeight = FontWeight.Light)) { append(" Go") }
        }
    }
    Text(name, modifier.semantics { heading() }, style = MaterialTheme.typography.headlineMedium)
}

/**
 * openodeon's symbol, an odeon seen from above: two rows of seats around the stage. The logo's
 * paths (`packages/ui/src/brand.tsx`), in its ink tones on a light ground and its spotlight tones
 * on a dark one. As wide as [modifier] makes it.
 */
@Composable
internal fun OdeonSymbol(modifier: Modifier = Modifier) {
    val dark = LocalIsDark.current
    val back = remember { PathParser().parsePathString(SYMBOL_BACK).toPath() }
    val front = remember { PathParser().parsePathString(SYMBOL_FRONT).toPath() }
    Canvas(modifier.aspectRatio(SYMBOL_WIDTH / SYMBOL_HEIGHT)) {
        // The paths' box is -47 -47 94 71.
        val unit = size.width / SYMBOL_WIDTH
        withTransform({
            scale(unit, unit, Offset.Zero)
            translate(SYMBOL_WIDTH / 2, SYMBOL_WIDTH / 2)
        }) {
            drawPath(back, if (dark) Color(0xFF9C9EA2) else Color(0xFF6C6F74))
            drawPath(front, if (dark) Color(0xFFF4F4F2) else Color(0xFF2A2B2E))
        }
    }
}

private const val SYMBOL_WIDTH = 94f
private const val SYMBOL_HEIGHT = 71f

/** The front row's five seats and the stage. */
private const val SYMBOL_FRONT =
    "M-26.555 12.318A29.273 29.273 0 0 1 -29.092 -3.245Q-28.687 -5.827 -26.126 -5.306L-19.978 -4.058Q-17.417 -3.538 -17.747 -0.947A17.773 17.773 0 0 0 -16.528 6.535Q-15.392 8.886 -17.655 10.193L-23.087 13.33Q-25.351 14.636 -26.555 12.318ZM-26.585 -12.253A29.273 29.273 0 0 1 -16.371 -24.267Q-14.142 -25.63 -12.879 -23.342L-9.849 -17.849Q-8.586 -15.561 -10.774 -14.135A17.773 17.773 0 0 0 -15.684 -8.359Q-16.74 -5.971 -19.202 -6.849L-25.11 -8.956Q-27.571 -9.834 -26.585 -12.253ZM-7.884 -28.191A29.273 29.273 0 0 1 7.884 -28.191Q10.367 -27.376 9.441 -24.931L7.22 -19.065Q6.294 -16.621 3.791 -17.364A17.773 17.773 0 0 0 -3.791 -17.364Q-6.294 -16.621 -7.22 -19.065L-9.441 -24.931Q-10.367 -27.376 -7.884 -28.191ZM16.371 -24.267A29.273 29.273 0 0 1 26.585 -12.253Q27.571 -9.834 25.11 -8.956L19.202 -6.849Q16.74 -5.971 15.684 -8.359A17.773 17.773 0 0 0 10.774 -14.135Q8.586 -15.561 9.849 -17.849L12.879 -23.342Q14.142 -25.63 16.371 -24.267ZM29.092 -3.245A29.273 29.273 0 0 1 26.555 12.318Q25.351 14.636 23.087 13.33L17.655 10.193Q15.392 8.886 16.528 6.535A17.773 17.773 0 0 0 17.747 -0.947Q17.417 -3.538 19.978 -4.058L26.126 -5.306Q28.687 -5.827 29.092 -3.245ZM-7.423 1.045H7.423Q9.932 1.045 9.932 3.555V6.482Q9.932 8.991 7.423 8.991H-7.423Q-9.932 8.991 -9.932 6.482V3.555Q-9.932 1.045 -7.423 1.045Z"

/** The back row's eight seats. */
private const val SYMBOL_BACK =
    "M-41.079 20.701A46 46 0 0 1 -45.615 5.942Q-45.878 3.343 -43.272 3.153L-37.016 2.697Q-34.409 2.507 -34.12 5.104A34.5 34.5 0 0 0 -31.098 14.939Q-29.878 17.25 -32.141 18.557L-37.574 21.693Q-39.837 23 -41.079 20.701ZM-45.896 -3.089A46 46 0 0 1 -42.289 -18.101Q-41.193 -20.474 -38.852 -19.31L-33.235 -16.518Q-30.894 -15.355 -31.968 -12.973A34.5 34.5 0 0 0 -34.372 -2.968Q-34.498 -0.358 -37.112 -0.386L-43.384 -0.451Q-45.998 -0.478 -45.896 -3.089ZM-37.934 -26.019A46 46 0 0 1 -27.188 -37.105Q-25.038 -38.589 -23.615 -36.397L-20.201 -31.134Q-18.778 -28.942 -20.915 -27.438A34.5 34.5 0 0 0 -28.076 -20.05Q-29.513 -17.867 -31.749 -19.221L-37.115 -22.469Q-39.351 -23.823 -37.934 -26.019ZM-19.41 -41.704A46 46 0 0 1 -4.518 -45.778Q-1.911 -45.96 -1.803 -43.349L-1.542 -37.082Q-1.433 -34.47 -4.038 -34.263A34.5 34.5 0 0 0 -13.963 -31.548Q-16.311 -30.401 -17.546 -32.704L-20.512 -38.231Q-21.747 -40.535 -19.41 -41.704ZM4.518 -45.778A46 46 0 0 1 19.41 -41.704Q21.747 -40.535 20.512 -38.231L17.546 -32.704Q16.311 -30.401 13.963 -31.548A34.5 34.5 0 0 0 4.038 -34.263Q1.433 -34.47 1.542 -37.082L1.803 -43.349Q1.911 -45.96 4.518 -45.778ZM27.188 -37.105A46 46 0 0 1 37.934 -26.019Q39.351 -23.823 37.115 -22.469L31.749 -19.221Q29.513 -17.867 28.076 -20.05A34.5 34.5 0 0 0 20.915 -27.438Q18.778 -28.942 20.201 -31.134L23.615 -36.397Q25.038 -38.589 27.188 -37.105ZM42.289 -18.101A46 46 0 0 1 45.896 -3.089Q45.998 -0.478 43.384 -0.451L37.112 -0.386Q34.498 -0.358 34.372 -2.968A34.5 34.5 0 0 0 31.968 -12.973Q30.894 -15.355 33.235 -16.518L38.852 -19.31Q41.193 -20.474 42.289 -18.101ZM45.615 5.942A46 46 0 0 1 41.079 20.701Q39.837 23 37.574 21.693L32.141 18.557Q29.878 17.25 31.098 14.939A34.5 34.5 0 0 0 34.12 5.104Q34.409 2.507 37.016 2.697L43.272 3.153Q45.878 3.343 45.615 5.942Z"
