//! Contrast and the foregrounds of a theme's palette (CONTRACT.md, "Colours as foregrounds").
//! The apps run this module through UniFFI; `packages/schema/src/theme.ts` and `contrast.ts`
//! are the same rule for the web, and `packages/schema/vectors/foregrounds.json` holds both to
//! it.

/// Minimum contrast for normal text (WCAG 2.1 SC 1.4.3, level AA).
pub const MIN_TEXT_CONTRAST: f64 = 4.5;

/// Minimum contrast for an icon or a mark that carries meaning (WCAG 2.1 SC 1.4.11, level AA).
pub const MIN_NON_TEXT_CONTRAST: f64 = 3.0;

/// The red, green and blue of a `#rrggbb` colour, in either case. `None` for any other shape.
pub fn parse_hex(hex: &str) -> Option<[u8; 3]> {
    let digits = hex.strip_prefix('#')?;
    if digits.len() != 6 || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let channel = |i: usize| u8::from_str_radix(&digits[i..i + 2], 16).ok();
    Some([channel(0)?, channel(2)?, channel(4)?])
}

fn channel(v: u8) -> f64 {
    let c = f64::from(v) / 255.0;
    if c <= 0.03928 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// WCAG 2.x relative luminance of a colour, 0 (black) to 1 (white).
pub fn relative_luminance([r, g, b]: [u8; 3]) -> f64 {
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/// WCAG 2.x contrast ratio of two colours, from 1 (identical) to 21 (black on white).
pub fn contrast_ratio(a: [u8; 3], b: [u8; 3]) -> f64 {
    let (a, b) = (relative_luminance(a), relative_luminance(b));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

/// Whether a palette is dark, from its background: white text reads better on it than black
/// (a relative luminance under 0.179). The colour scheme, the derived tones, the status bar's
/// icons and the variant of a logo follow it. Light for anything that is not a colour.
pub fn is_dark(background: &str) -> bool {
    parse_hex(background).is_some_and(|c| relative_luminance(c) < 0.179)
}

/// The colours of a resolved palette that its foregrounds are derived from, each `#rrggbb`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Palette {
    pub background: String,
    pub surface: String,
    pub surface_raised: String,
    pub text: String,
    pub primary: String,
    pub accent: String,
}

/// The colours a client draws where it shows the primary or the accent colour as a foreground,
/// text or an icon on the background, the surface or the raised surface, rather than as a fill.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Foregrounds {
    pub primary_text: String,
    pub primary_icon: String,
    pub accent_text: String,
    pub accent_icon: String,
}

/// The foregrounds of a palette: each is the first of the colour itself, the other brand colour
/// (accent for primary, primary for accent) and `text` that reaches the threshold on every
/// ground, [`MIN_TEXT_CONTRAST`] for text and [`MIN_NON_TEXT_CONTRAST`] for an icon or a mark
/// alone; `text` when none does. A ground that is not a colour is not checked against.
pub fn foregrounds(palette: &Palette) -> Foregrounds {
    let grounds: Vec<[u8; 3]> = [
        &palette.background,
        &palette.surface,
        &palette.surface_raised,
    ]
    .into_iter()
    .filter_map(|g| parse_hex(g))
    .collect();
    let pick = |candidates: [&String; 3], min: f64| {
        candidates
            .into_iter()
            .find(|c| {
                parse_hex(c).is_some_and(|c| grounds.iter().all(|&g| contrast_ratio(c, g) >= min))
            })
            .unwrap_or(&palette.text)
            .clone()
    };
    let primary = [&palette.primary, &palette.accent, &palette.text];
    let accent = [&palette.accent, &palette.primary, &palette.text];
    Foregrounds {
        primary_text: pick(primary, MIN_TEXT_CONTRAST),
        primary_icon: pick(primary, MIN_NON_TEXT_CONTRAST),
        accent_text: pick(accent, MIN_TEXT_CONTRAST),
        accent_icon: pick(accent, MIN_NON_TEXT_CONTRAST),
    }
}
