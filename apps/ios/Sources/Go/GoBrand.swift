#if ODEON_GO
import OpenodeonCore
import SwiftUI

/// openodeon's own look (`assets/README.md`), which Go's own screens wear: the start screen, a link
/// being opened and why one did not open. Greys only, the admin's tones in the device's light or
/// dark mode, and Sora for every text. The shell on a draft wears the event's theme instead.
enum GoBrand {
    /// Chalk ground, graphite text and fills. `surface` is the ground of an error's badge and
    /// `border` the outline of a button, at 3:1 on the ground.
    static let light = AppTheme(
        colors: ThemeColors(
            background: "#F4F4F2", surface: "#E4E4E2", surfaceRaised: "#FFFFFF", border: "#85888D", text: "#2A2B2E",
            muted: "#63666B", primary: "#2A2B2E", onPrimary: "#FFFFFF", accent: "#2A2B2E", onAccent: "#FFFFFF"
        ),
        density: .regular, fontDesign: .default, motion: .full
    )

    static let dark = AppTheme(
        colors: ThemeColors(
            background: "#1B1C1E", surface: "#34363A", surfaceRaised: "#232427", border: "#7C7F84", text: "#EDEDEB",
            muted: "#A3A5A9", primary: "#F4F4F2", onPrimary: "#2A2B2E", accent: "#F4F4F2", onAccent: "#2A2B2E"
        ),
        density: .regular, fontDesign: .default, motion: .full
    )

    /// Sora, the brand's face (`apps/go/brand`, in Go's bundle only): one variable file.
    static let sora = Bundle.main.url(forResource: "sora", withExtension: "ttf", subdirectory: "brand").flatMap(ThemeFontFace.init(file:))

    /// The corners of a button.
    static let radius: CGFloat = 14
}

private struct GoBrandModifier: ViewModifier {
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var textSize

    func body(content: Content) -> some View {
        var tokens = ThemeEngine.tokens(for: scheme == .dark ? GoBrand.dark : GoBrand.light, reduceMotion: reduceMotion, textSize: textSize)
        tokens.fonts.display = GoBrand.sora
        tokens.fonts.body = GoBrand.sora
        return content
            .font(tokens.font(.body))
            .foregroundStyle(tokens.colors.text)
            .environment(\.odeonTheme, tokens)
            .tint(tokens.colors.primaryText)
            .background(tokens.colors.background.ignoresSafeArea())
    }
}

extension View {
    /// The brand's ground, tones and face for one of Go's own screens.
    func goBrand() -> some View { modifier(GoBrandModifier()) }
}

/// The product's name as the logo sets it: "open" light and "odeon" bold, one word in lower case,
/// then "Go".
struct GoWordmark: View {
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        let light = theme.font(.title, .light)
        return (Text("open").font(light) + Text("odeon").font(theme.font(.title, .bold)) + Text(" Go").font(light)) // i18n-ignore: the product's name
            .accessibilityLabel("openodeon Go") // i18n-ignore: the product's name
            .accessibilityAddTraits(.isHeader)
    }
}

/// A button of Go's own screens, as wide as the column: filled in the primary tone for the one
/// thing to do, outlined for the others.
struct GoButtonStyle: ButtonStyle {
    let prominent: Bool
    @Environment(\.odeonTheme) private var theme
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: GoBrand.radius, style: .continuous)
        configuration.label
            .font(theme.font(.headline))
            .foregroundStyle(prominent ? theme.colors.onPrimary : theme.colors.text)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, minHeight: 52)
            .background(prominent ? theme.colors.primary : .clear, in: shape)
            .overlay { if !prominent { shape.strokeBorder(theme.colors.border, lineWidth: 1) } }
            .contentShape(shape)
            .opacity(configuration.isPressed ? 0.7 : enabled ? 1 : 0.5)
    }
}
#endif
