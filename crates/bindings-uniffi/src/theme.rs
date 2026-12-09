//! Contrast and a palette's foregrounds for Swift and Kotlin: the core's rule
//! (`openodeon_core::theme`), held to `packages/schema/vectors/foregrounds.json`.

use openodeon_core::theme as core;

/// The colours of a resolved palette that its foregrounds are derived from, each `#rrggbb`.
#[derive(Debug, Clone, uniffi::Record)]
pub struct ThemePalette {
    pub background: String,
    pub surface: String,
    pub surface_raised: String,
    pub text: String,
    pub primary: String,
    pub accent: String,
}

/// What a client draws where it shows the primary or the accent colour as text or an icon on
/// the background, the surface or the raised surface (CONTRACT.md, "Colours as foregrounds").
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ThemeForegrounds {
    pub primary_text: String,
    pub primary_icon: String,
    pub accent_text: String,
    pub accent_icon: String,
}

/// The thresholds of the WCAG contrast ratio.
#[derive(Debug, Clone, Copy, uniffi::Record)]
pub struct ContrastMinimums {
    /// For text (WCAG 1.4.3).
    pub text: f64,
    /// For an icon or a mark that carries meaning (WCAG 1.4.11).
    pub non_text: f64,
}

#[uniffi::export]
pub fn contrast_minimums() -> ContrastMinimums {
    ContrastMinimums {
        text: core::MIN_TEXT_CONTRAST,
        non_text: core::MIN_NON_TEXT_CONTRAST,
    }
}

/// The foregrounds of a palette.
#[uniffi::export]
pub fn theme_foregrounds(palette: ThemePalette) -> ThemeForegrounds {
    let f = core::foregrounds(&core::Palette {
        background: palette.background,
        surface: palette.surface,
        surface_raised: palette.surface_raised,
        text: palette.text,
        primary: palette.primary,
        accent: palette.accent,
    });
    ThemeForegrounds {
        primary_text: f.primary_text,
        primary_icon: f.primary_icon,
        accent_text: f.accent_text,
        accent_icon: f.accent_icon,
    }
}

/// WCAG 2.x contrast ratio of two `#rrggbb` colours, 1 (identical) to 21 (black on white); nil
/// when one is not a colour.
#[uniffi::export]
pub fn contrast_ratio(a: String, b: String) -> Option<f64> {
    Some(core::contrast_ratio(
        core::parse_hex(&a)?,
        core::parse_hex(&b)?,
    ))
}

/// Whether a palette is dark, from its `#rrggbb` background: white text reads better on it
/// than black. Light for anything that is not a colour.
#[uniffi::export]
pub fn is_dark_background(background: String) -> bool {
    core::is_dark(&background)
}
