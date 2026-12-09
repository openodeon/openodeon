package com.openodeon.app.theme

import android.provider.Settings
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.roundToInt
import com.openodeon.app.R
import com.openodeon.generated.AppDensity
import com.openodeon.generated.AppFontDesign
import com.openodeon.generated.AppTheme
import com.openodeon.generated.ThemeColors
import com.openodeon.generated.ThemeMotion
import com.openodeon.generated.ThemeRadius
import com.openodeon.core.ThemePalette
import com.openodeon.core.contrastMinimums
import com.openodeon.core.contrastRatio
import com.openodeon.core.isDarkBackground
import com.openodeon.core.themeForegrounds

/** Spacing from `theme.density`. Blocks never hard-code outer spacing. */
@Immutable
data class Spacing(
    /** Horizontal page margin. */
    val gutter: Dp,
    /** Between top-level blocks. */
    val blockGap: Dp,
    /** Inside cards. */
    val card: Dp,
    /** Between items of a list or grid. */
    val item: Dp,
    /** Small gaps (icon to text). */
    val small: Dp,
)

/** Corner radii from `theme.radius`; `pill` is for buttons and chips. */
@Immutable
data class Radii(val small: Dp, val medium: Dp, val large: Dp, val pill: Shape)

/**
 * Tokens with no Material 3 slot. The four foregrounds are what the app draws where it shows the
 * primary or the accent colour as text or an icon on the background or a surface, never the colour
 * itself (CONTRACT.md, "Colours as foregrounds"; [ThemeEngine.foregrounds]):
 *
 * - [primaryText], [accentText] for text, and for a label and its icon drawn together (a selected
 *   tab, a link row with its arrow, the Pinned badge), so the two never differ.
 * - [primaryIcon], [accentIcon] for an icon or a mark standing alone (a heart, a selected day's
 *   bar, the line of now, a progress indicator, a check mark).
 *
 * A fill keeps the colour itself (`colorScheme.primary` with `onPrimary` on it, a selected tab's
 * pill, a selected chip). A tinted control, the foreground over a light wash of it, washes with
 * the same foreground ([brandTint]) so it stays one hue.
 */
@Immutable
data class BrandColors(
    val accent: Color,
    val onAccent: Color,
    val border: Color,
    val primaryText: Color,
    val primaryIcon: Color,
    val accentText: Color,
    val accentIcon: Color,
)

/**
 * How much the interface moves: the theme's `motion` scaled by the system animator setting,
 * which always wins. 0 is no motion.
 */
@Immutable
data class Motion(val scale: Float) {
    val enabled: Boolean get() = scale > 0f

    /** A duration in milliseconds, scaled; 0 when motion is off. */
    fun ms(base: Int): Int = (base * scale).toInt()
}

val LocalSpacing = staticCompositionLocalOf { ThemeEngine.spacing(AppDensity.Regular) }
val LocalRadii = staticCompositionLocalOf { ThemeEngine.radii(ThemeRadius.Medium) }
val LocalBrand = staticCompositionLocalOf { ThemeEngine.brand(null) }
val LocalIsDark = staticCompositionLocalOf { false }
val LocalMotion = staticCompositionLocalOf { Motion(1f) }

/**
 * `AppTheme` as Material 3: the ten colour tokens of its one palette to a colour scheme,
 * the same in the device's light and dark mode, `radius` to shapes, `density` to spacing,
 * `fontDesign` to the system font's design, `motion` to a scale. Colours resolve as [palette] does.
 */
object ThemeEngine {
    private val shell = ThemeColors(
        background = "#FFFFFF", surface = "#F4F4F5", surfaceRaised = "#FFFFFF", border = "#E4E4E7", text = "#18181B",
        muted = "#52525B", primary = "#4F46E5", onPrimary = "#FFFFFF", accent = "#4338CA", onAccent = "#FFFFFF",
    )

    fun parseColor(hex: String?, fallback: Color): Color {
        val h = hex?.trim()?.removePrefix("#") ?: return fallback
        if (h.length != 6 || !h.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) return fallback
        return Color(0xFF000000 or h.toLong(16))
    }

    private val hexColor = Regex("^#[0-9a-fA-F]{6}$")

    /**
     * The ten colours the app is drawn with, each `#rrggbb`: each one the theme sets, else the
     * shell's own. A raised surface without a colour is the surface, an accent without one the
     * primary, with the primary's text colour on it. The same resolution as iOS and the admin's
     * preview (`appPalette` in packages/renderer-web/src/app/tokens.ts), so the foregrounds derived
     * from it are the same on every client.
     */
    fun palette(colors: ThemeColors?): ThemeColors {
        fun ok(v: String?) = v?.takeIf { hexColor.matches(it) }
        val c = colors ?: ThemeColors()
        return ThemeColors(
            background = ok(c.background) ?: shell.background,
            surface = ok(c.surface) ?: shell.surface,
            surfaceRaised = ok(c.surfaceRaised) ?: ok(c.surface) ?: shell.surfaceRaised,
            border = ok(c.border) ?: shell.border,
            text = ok(c.text) ?: shell.text,
            muted = ok(c.muted) ?: shell.muted,
            primary = ok(c.primary) ?: shell.primary,
            onPrimary = ok(c.onPrimary) ?: shell.onPrimary,
            accent = ok(c.accent) ?: ok(c.primary) ?: shell.accent,
            onAccent = ok(c.onAccent) ?: (if (ok(c.accent) == null) ok(c.onPrimary) else null) ?: shell.onAccent,
        )
    }

    /** `#rrggbb` of an opaque colour, as the core reads it. */
    private fun hex(c: Color): String =
        "#%02x%02x%02x".format((c.red * 255).roundToInt(), (c.green * 255).roundToInt(), (c.blue * 255).roundToInt())

    /** WCAG contrast ratio of two colours, 1 (identical) to 21 (black on white): the Rust core's `contrastRatio`. */
    fun contrast(a: Color, b: Color): Double = contrastRatio(hex(a), hex(b)) ?: 1.0

    /** Minimum contrast for text (WCAG 1.4.3). */
    val MIN_TEXT_CONTRAST: Double = contrastMinimums().text

    /** Minimum contrast for an icon or a mark that carries meaning (WCAG 1.4.11). */
    val MIN_NON_TEXT_CONTRAST: Double = contrastMinimums().nonText

    /** The four foregrounds of a resolved palette ([palette]), `#rrggbb`. */
    data class Foregrounds(val primaryText: String, val primaryIcon: String, val accentText: String, val accentIcon: String)

    /**
     * The foregrounds of a palette with all ten colours resolved: the Rust core's
     * `themeForegrounds`, the rule the website and iOS follow (CONTRACT.md, "Colours as
     * foregrounds").
     */
    fun foregrounds(p: ThemeColors): Foregrounds {
        fun set(value: String?, name: String) = requireNotNull(value) { "foregrounds of a palette without its $name colour: resolve it first (palette)" }
        val f = themeForegrounds(
            ThemePalette(
                background = set(p.background, "background"), surface = set(p.surface, "surface"), surfaceRaised = set(p.surfaceRaised, "surfaceRaised"),
                text = set(p.text, "text"), primary = set(p.primary, "primary"), accent = set(p.accent, "accent"),
            ),
        )
        return Foregrounds(f.primaryText, f.primaryIcon, f.accentText, f.accentIcon)
    }

    /**
     * Text on a container: the first of [candidates] that reaches 4.5:1 on it, else black or white,
     * whichever reads better (one of them always does).
     */
    fun readableOn(container: Color, candidates: List<Color>): Color =
        candidates.firstOrNull { contrast(it, container) >= MIN_TEXT_CONTRAST }
            ?: if (contrast(Color.Black, container) >= contrast(Color.White, container)) Color.Black else Color.White

    /**
     * Material's `outline`, the edge of a text field or a switch: the border colour moved toward
     * the text colour until it reaches 3:1 on every ground, a quarter of the way at least.
     */
    fun outline(border: Color, text: Color, grounds: List<Color>): Color =
        (5..20).map { lerp(border, text, it / 20f) }.firstOrNull { c -> grounds.all { contrast(c, it) >= MIN_NON_TEXT_CONTRAST } } ?: text

    /** A light wash of [color] over [background]: the container of a tinted control. */
    fun tint(background: Color, color: Color, dark: Boolean): Color = lerp(background, color, if (dark) 0.26f else 0.12f)

    /**
     * Whether the palette is dark, from its background: white text reads better on it than black
     * (the Rust core's `isDarkBackground`, the rule iOS follows). Derived tones and the status bar
     * icons follow it.
     */
    fun isDark(colors: ThemeColors?): Boolean = palette(colors).background?.let(::isDarkBackground) == true

    /**
     * The palette as a Material colour scheme. `primary` and `secondary` are the brand colours, for
     * fills. The containers are washes of them, with text on them that reaches 4.5:1.
     */
    fun colorScheme(colors: ThemeColors?): ColorScheme {
        val p = palette(colors)
        val dark = isDark(colors)
        val background = parseColor(p.background, Color.White)
        val surface = parseColor(p.surface, Color.White)
        val raised = parseColor(p.surfaceRaised, Color.White)
        val border = parseColor(p.border, Color.White)
        val text = parseColor(p.text, Color.Black)
        val muted = parseColor(p.muted, Color.Black)
        val primary = parseColor(p.primary, Color.Black)
        val onPrimary = parseColor(p.onPrimary, Color.White)
        val accent = parseColor(p.accent, Color.Black)
        val onAccent = parseColor(p.onAccent, Color.White)
        val primaryContainer = tint(background, primary, dark)
        val onPrimaryContainer = readableOn(primaryContainer, listOf(if (dark) lerp(primary, Color.White, 0.6f) else lerp(primary, Color.Black, 0.45f), text))
        val secondaryContainer = lerp(background, accent, if (dark) 0.22f else 0.12f)
        val onSecondaryContainer = readableOn(secondaryContainer, listOf(if (dark) lerp(accent, Color.White, 0.6f) else lerp(accent, Color.Black, 0.45f), text))
        fun tone(f: Float) = lerp(background, text, f)
        val base = if (dark) darkColorScheme() else lightColorScheme()
        return base.copy(
            primary = primary,
            onPrimary = onPrimary,
            primaryContainer = primaryContainer,
            onPrimaryContainer = onPrimaryContainer,
            inversePrimary = readableOn(text, listOf(lerp(primary, if (dark) Color.Black else Color.White, 0.4f), background)),
            secondary = accent,
            onSecondary = onAccent,
            secondaryContainer = secondaryContainer,
            onSecondaryContainer = onSecondaryContainer,
            tertiary = accent,
            onTertiary = onAccent,
            tertiaryContainer = secondaryContainer,
            onTertiaryContainer = onSecondaryContainer,
            background = background,
            onBackground = text,
            surface = background,
            onSurface = text,
            surfaceVariant = surface,
            onSurfaceVariant = muted,
            surfaceTint = primary,
            inverseSurface = text,
            inverseOnSurface = background,
            outline = outline(border, text, listOf(background, surface, raised)),
            outlineVariant = border,
            surfaceBright = raised,
            surfaceDim = tone(0.08f),
            surfaceContainerLowest = raised,
            surfaceContainerLow = lerp(background, surface, 0.7f),
            surfaceContainer = surface,
            surfaceContainerHigh = lerp(surface, text, if (dark) 0.05f else 0.035f),
            surfaceContainerHighest = lerp(surface, text, if (dark) 0.09f else 0.07f),
            scrim = Color.Black,
        )
    }

    fun brand(colors: ThemeColors?): BrandColors {
        val p = palette(colors)
        val f = foregrounds(p)
        fun c(hex: String?) = parseColor(hex, Color.Black)
        return BrandColors(
            accent = c(p.accent),
            onAccent = c(p.onAccent),
            border = c(p.border),
            primaryText = c(f.primaryText),
            primaryIcon = c(f.primaryIcon),
            accentText = c(f.accentText),
            accentIcon = c(f.accentIcon),
        )
    }

    fun radii(radius: ThemeRadius?): Radii = when (radius) {
        ThemeRadius.None -> Radii(0.dp, 0.dp, 0.dp, RoundedCornerShape(0.dp))
        ThemeRadius.Small -> Radii(4.dp, 6.dp, 10.dp, RoundedCornerShape(8.dp))
        ThemeRadius.Large -> Radii(12.dp, 18.dp, 26.dp, RoundedCornerShape(percent = 50))
        else -> Radii(8.dp, 12.dp, 18.dp, RoundedCornerShape(14.dp))
    }

    fun shapes(radius: ThemeRadius?): Shapes {
        val r = radii(radius)
        return Shapes(
            extraSmall = RoundedCornerShape(r.small / 2),
            small = RoundedCornerShape(r.small),
            medium = RoundedCornerShape(r.medium),
            large = RoundedCornerShape(r.large),
            extraLarge = RoundedCornerShape(r.large + 6.dp),
        )
    }

    fun spacing(density: AppDensity?): Spacing = when (density) {
        AppDensity.Compact -> Spacing(gutter = 16.dp, blockGap = 18.dp, card = 12.dp, item = 8.dp, small = 6.dp)
        AppDensity.Comfortable -> Spacing(gutter = 24.dp, blockGap = 32.dp, card = 20.dp, item = 14.dp, small = 10.dp)
        else -> Spacing(gutter = 20.dp, blockGap = 26.dp, card = 16.dp, item = 12.dp, small = 8.dp)
    }

    /** The theme's motion times the system animator scale (0 when "Remove animations" is on). */
    fun motion(motion: ThemeMotion?, systemScale: Float): Motion {
        val theme = when (motion) {
            ThemeMotion.Off -> 0f
            ThemeMotion.Subtle -> 0.5f
            else -> 1f
        }
        return Motion(theme * systemScale.coerceIn(0f, 1f))
    }

    @OptIn(androidx.compose.ui.text.ExperimentalTextApi::class)
    private val rounded: FontFamily by lazy {
        FontFamily(
            listOf(400, 500, 600, 700, 800).map { w ->
                Font(R.font.nunito, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w)))
            },
        )
    }

    fun fontFamily(design: AppFontDesign?): FontFamily = when (design) {
        AppFontDesign.Rounded -> rounded
        AppFontDesign.Serif -> FontFamily.Serif
        AppFontDesign.Monospaced -> FontFamily.Monospace
        else -> FontFamily.Default
    }

    fun typography(design: AppFontDesign?): Typography {
        val family = fontFamily(design)
        val base = Typography()
        val heavy = if (design == AppFontDesign.Rounded) FontWeight.ExtraBold else FontWeight.Bold
        val semi = if (design == AppFontDesign.Rounded) FontWeight.Bold else FontWeight.SemiBold
        fun TextStyle.f(weight: FontWeight? = null, tracking: Float? = null) = copy(
            fontFamily = family,
            fontWeight = weight ?: fontWeight,
            letterSpacing = tracking?.let { (it * fontSize.value).sp } ?: letterSpacing,
        )
        return Typography(
            displayLarge = base.displayLarge.f(heavy, -0.02f),
            displayMedium = base.displayMedium.f(heavy, -0.02f),
            displaySmall = base.displaySmall.f(heavy, -0.015f),
            headlineLarge = base.headlineLarge.f(heavy, -0.01f),
            headlineMedium = base.headlineMedium.f(heavy, -0.01f),
            headlineSmall = base.headlineSmall.f(heavy),
            titleLarge = base.titleLarge.f(heavy),
            titleMedium = base.titleMedium.f(semi),
            titleSmall = base.titleSmall.f(semi),
            bodyLarge = base.bodyLarge.f(tracking = 0f).copy(lineHeight = 25.sp),
            bodyMedium = base.bodyMedium.f(tracking = 0f).copy(lineHeight = 21.sp),
            bodySmall = base.bodySmall.f(),
            labelLarge = base.labelLarge.f(semi),
            labelMedium = base.labelMedium.f(semi),
            labelSmall = base.labelSmall.f(semi),
        )
    }
}

/** A light wash of [color] over the background, for a tinted control drawn in [color]. */
@Composable
fun brandTint(color: Color): Color = ThemeEngine.tint(MaterialTheme.colorScheme.background, color, LocalIsDark.current)

/** What reads on [fill], for a mark drawn on a foreground ([BrandColors]) used as a fill: a check on a checked box. */
fun onForeground(fill: Color): Color =
    if (ThemeEngine.contrast(Color.Black, fill) >= ThemeEngine.contrast(Color.White, fill)) Color.Black else Color.White

/** The system's animator duration scale (Developer options, or "Remove animations"). */
@Composable
fun systemAnimatorScale(): Float {
    val context = LocalContext.current
    return remember(context) {
        runCatching { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) }.getOrDefault(1f)
    }
}

/**
 * The app's theme from the snapshot (Material 3 defaults of the shell until one is read). The app
 * is laid out left to right in every language.
 */
@Composable
fun OpenodeonTheme(
    theme: AppTheme?,
    animatorScale: Float = systemAnimatorScale(),
    content: @Composable () -> Unit,
) {
    val colors = theme?.colors
    val dark = remember(colors) { ThemeEngine.isDark(colors) }
    val scheme = remember(colors) { ThemeEngine.colorScheme(colors) }
    val brand = remember(colors) { ThemeEngine.brand(colors) }
    val typography = remember(theme?.fontDesign) { ThemeEngine.typography(theme?.fontDesign) }
    val shapes = remember(theme?.radius) { ThemeEngine.shapes(theme?.radius) }
    CompositionLocalProvider(
        LocalSpacing provides ThemeEngine.spacing(theme?.density),
        LocalRadii provides ThemeEngine.radii(theme?.radius),
        LocalBrand provides brand,
        LocalIsDark provides dark,
        LocalMotion provides ThemeEngine.motion(theme?.motion, animatorScale),
        LocalLayoutDirection provides LayoutDirection.Ltr,
    ) {
        MaterialTheme(colorScheme = scheme, typography = typography, shapes = shapes, content = content)
    }
}
