import OpenodeonCore
import SwiftUI

/// Design tokens resolved from the snapshot's `AppTheme`, which has one palette. Blocks never
/// style themselves freely: they read these tokens from the environment.
struct ThemeTokens: Equatable, Sendable {
    struct Palette: Equatable, Sendable {
        var background: Color
        var surface: Color
        var surfaceRaised: Color
        var border: Color
        var text: Color
        var muted: Color
        var primary: Color
        var onPrimary: Color
        var accent: Color
        var onAccent: Color
        /// The colours that draw `primary` and `accent` as a foreground on `background`, `surface` or
        /// `surfaceRaised`: `*Text` for text and for an icon drawn with its label, `*Icon` for an icon
        /// or a mark alone. Fills keep `primary` and `accent`. See CONTRACT.md, "Colours as
        /// foregrounds".
        var primaryText: Color
        var primaryIcon: Color
        var accentText: Color
        var accentIcon: Color
        /// Secondary fill (chips, skeletons), derived from `text`.
        var subtleFill: Color { text.opacity(0.06) }
    }

    enum MotionLevel: Equatable, Sendable { case full, subtle, off }

    var colors: Palette
    var fontDesign: Font.Design
    /// The theme's families and the text size they are scaled to (ThemeFonts.swift).
    var fonts = ThemeFontSet()
    /// Card and image corner radius.
    var radius: CGFloat
    /// Spacing scale: 1 is regular.
    var density: CGFloat
    var motion: MotionLevel
    /// Whether the palette is light or dark, from its background: what system chrome follows.
    var colorScheme: ColorScheme

    /// Chips and buttons, concentric with `radius`.
    var smallRadius: CGFloat { max(0, radius * 0.6) }
    var blockSpacing: CGFloat { 24 * density }
    var margin: CGFloat { 16 }
    var cardPadding: CGFloat { 14 * density }
    func spacing(_ base: CGFloat) -> CGFloat { (base * density).rounded() }

    /// The animation to use for a change, or nil when motion is off.
    func animation(_ base: Animation = .snappy(duration: 0.25)) -> Animation? {
        switch motion {
        case .full: base
        case .subtle: .easeInOut(duration: 0.18)
        case .off: nil
        }
    }
}

/// Maps `AppTheme` to SwiftUI values: its one palette, the same in the device's light and dark
/// mode (an absent color keeps the shell's own), radius, density, the font families with the system
/// font's design where the theme names none, and motion, where the device's Reduce Motion wins.
enum ThemeEngine {
    /// The schema's `APP_SHELL_COLORS`: its light preset.
    static let shell = ThemeColors(
        background: "#FFFFFF", surface: "#F4F4F5", surfaceRaised: "#FFFFFF", border: "#E4E4E7", text: "#18181B",
        muted: "#52525B", primary: "#4F46E5", onPrimary: "#FFFFFF", accent: "#4338CA", onAccent: "#FFFFFF"
    )

    static let defaultTheme = AppTheme(colors: ThemeColors(), density: .regular, fontDesign: .default, motion: .full)

    static func tokens(for theme: AppTheme, reduceMotion: Bool, textSize: DynamicTypeSize = .large, fontFiles: [String: URL] = [:]) -> ThemeTokens {
        let hex = HexPalette(theme.colors)
        let fg = hex.foregrounds
        func color(_ value: String) -> Color { Color(hex: value) ?? .accentColor }
        let palette = ThemeTokens.Palette(
            background: color(hex.background),
            surface: color(hex.surface),
            surfaceRaised: color(hex.surfaceRaised),
            border: color(hex.border),
            text: color(hex.text),
            muted: color(hex.muted),
            primary: color(hex.primary),
            onPrimary: color(hex.onPrimary),
            accent: color(hex.accent),
            onAccent: color(hex.onAccent),
            primaryText: color(fg.primaryText),
            primaryIcon: color(fg.primaryIcon),
            accentText: color(fg.accentText),
            accentIcon: color(fg.accentIcon)
        )
        return ThemeTokens(
            colors: palette,
            fontDesign: fontDesign(theme.fontDesign),
            fonts: ThemeFontSet(theme.fonts, files: fontFiles, textSize: textSize),
            radius: radius(theme.radius),
            density: density(theme.density),
            motion: motion(theme.motion, reduceMotion: reduceMotion),
            colorScheme: colorScheme(background: hex.background)
        )
    }

    /// The ten colours of a palette as `#RRGGBB`, all set.
    struct HexPalette: Equatable, Sendable {
        var background, surface, surfaceRaised, border, text, muted: String
        var primary, onPrimary, accent, onAccent: String

        struct Foregrounds: Equatable, Sendable {
            var primaryText, primaryIcon, accentText, accentIcon: String
        }

        /// The theme's colours, each the theme's when well formed, else the shell's: `surfaceRaised`
        /// falls back to `surface`, `accent` to `primary` and `onAccent` to `onPrimary` before the
        /// shell.
        init(_ c: ThemeColors) {
            func pick(_ value: String?, _ fallback: String?) -> String {
                if let value, ThemeEngine.rgb(hex: value) != nil { return value }
                return fallback ?? "#000000"
            }
            let shell = ThemeEngine.shell
            background = pick(c.background, shell.background)
            surface = pick(c.surface, shell.surface)
            surfaceRaised = pick(c.surfaceRaised ?? c.surface, shell.surfaceRaised)
            border = pick(c.border, shell.border)
            text = pick(c.text, shell.text)
            muted = pick(c.muted, shell.muted)
            primary = pick(c.primary, shell.primary)
            onPrimary = pick(c.onPrimary, shell.onPrimary)
            accent = pick(c.accent ?? c.primary, shell.accent)
            onAccent = pick(c.onAccent ?? (c.accent == nil ? c.onPrimary : nil), shell.onAccent)
        }

        /// What the app draws where it shows `primary` or `accent` as text or an icon on a ground:
        /// the Rust core's `themeForegrounds`, the rule the website and Android follow
        /// (CONTRACT.md, "Colours as foregrounds").
        var foregrounds: Foregrounds {
            let f = themeForegrounds(palette: ThemePalette(background: background, surface: surface, surfaceRaised: surfaceRaised,
                                                           text: text, primary: primary, accent: accent))
            return Foregrounds(primaryText: f.primaryText, primaryIcon: f.primaryIcon, accentText: f.accentText, accentIcon: f.accentIcon)
        }
    }

    /// Dark when white text reads better on `background` than black text does; light for a
    /// malformed or absent color. The Rust core's `isDarkBackground`, the rule Android follows.
    static func colorScheme(background: String?) -> ColorScheme {
        background.map(isDarkBackground(background:)) == true ? .dark : .light
    }

    /// The red, green and blue of `#RRGGBB` (or `#RRGGBBAA`), each 0...1; nil when malformed.
    static func rgb(hex: String) -> (r: Double, g: Double, b: Double)? {
        var s = hex.trimmingCharacters(in: .whitespaces)
        guard s.hasPrefix("#") else { return nil }
        s.removeFirst()
        guard s.count == 6 || s.count == 8, let value = UInt64(s, radix: 16) else { return nil }
        let v = s.count == 8 ? value >> 8 : value
        return (Double((v >> 16) & 0xFF) / 255, Double((v >> 8) & 0xFF) / 255, Double(v & 0xFF) / 255)
    }

    static func fontDesign(_ f: AppFontDesign) -> Font.Design {
        switch f {
        case .rounded: .rounded
        case .serif: .serif
        case .monospaced: .monospaced
        case .default, .unknown: .default
        }
    }

    static func radius(_ r: ThemeRadius?) -> CGFloat {
        switch r {
        case .none?: 0
        case .small?: 6
        case .large?: 20
        case .medium?, .unknown?, nil: 12
        }
    }

    static func density(_ d: AppDensity) -> CGFloat {
        switch d {
        case .compact: 0.8
        case .comfortable: 1.25
        case .regular, .unknown: 1
        }
    }

    static func motion(_ m: ThemeMotion, reduceMotion: Bool) -> ThemeTokens.MotionLevel {
        if reduceMotion { return .off }
        switch m {
        case .off: return .off
        case .subtle: return .subtle
        case .full, .unknown: return .full
        }
    }
}

extension EnvironmentValues {
    @Entry var odeonTheme = ThemeEngine.tokens(for: ThemeEngine.defaultTheme, reduceMotion: false)
    /// The theme the tokens come from: the map builds its style from its palette.
    @Entry var appTheme = ThemeEngine.defaultTheme
}

/// Applies an `AppTheme` to a view tree: its tokens, tint (the primary text foreground, as it
/// colours button and link labels), fonts (text that names no font takes the text family, where
/// the theme has one), font design, and the color scheme its palette calls for, so system controls
/// and materials match it whatever the device's mode.
struct ThemedModifier: ViewModifier {
    let theme: AppTheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var textSize

    func body(content: Content) -> some View {
        // The theme's own font files the app holds: the view draws again when one arrives.
        let tokens = ThemeEngine.tokens(for: theme, reduceMotion: reduceMotion, textSize: textSize, fontFiles: ThemeFontFiles.shared.files)
        content
            .font(tokens.fonts.hasFamily ? tokens.font(.body) : nil)
            .environment(\.odeonTheme, tokens)
            .environment(\.appTheme, theme)
            .environment(\.colorScheme, tokens.colorScheme)
            .tint(tokens.colors.primaryText)
            // A design replaces a family by the system font: with a family, each font carries it.
            .fontDesign(tokens.fonts.hasFamily ? nil : tokens.fontDesign)
    }
}

extension View {
    func odeonTheme(_ theme: AppTheme) -> some View { modifier(ThemedModifier(theme: theme)) }
}

extension Color {
    /// `#RRGGBB` (or `#RRGGBBAA`); nil when malformed.
    init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        guard s.hasPrefix("#") else { return nil }
        s.removeFirst()
        guard s.count == 6 || s.count == 8, let v = UInt64(s, radix: 16) else { return nil }
        let r, g, b, a: Double
        if s.count == 6 {
            r = Double((v >> 16) & 0xFF) / 255; g = Double((v >> 8) & 0xFF) / 255; b = Double(v & 0xFF) / 255; a = 1
        } else {
            r = Double((v >> 24) & 0xFF) / 255; g = Double((v >> 16) & 0xFF) / 255; b = Double((v >> 8) & 0xFF) / 255
            a = Double(v & 0xFF) / 255
        }
        self.init(.sRGB, red: r, green: g, blue: b, opacity: a)
    }
}

extension AppIcon {
    /// The SF Symbol of each icon. Unknown: a generic icon.
    var systemImage: String {
        switch self {
        case .home: "house"
        case .calendar: "calendar"
        case .clock: "clock"
        case .music: "music.note"
        case .microphone: "mic"
        case .people: "person.2"
        case .star: "star"
        case .heart: "heart"
        case .map: "map"
        case .pin: "mappin"
        case .news: "newspaper"
        case .info: "info.circle"
        case .question: "questionmark.circle"
        case .ticket: "ticket"
        case .search: "magnifyingglass"
        case .bell: "bell"
        case .food: "fork.knife"
        case .shop: "bag"
        case .accessibility: "figure.roll"
        case .more: "ellipsis"
        case .unknown: "square.grid.2x2"
        }
    }
}
