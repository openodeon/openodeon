import SwiftUI

// iOS 26+ Liquid Glass.
//
// The deployment target is iOS 18, so every newer API is gated here and call sites stay readable.
// System bars (tab bar, navigation bar, toolbar items, sheets) get Liquid Glass from the SDK alone;
// these helpers cover the few floating controls on top of them. Glass is for floating controls,
// never for block content. The golden references are recorded on iOS 27.2 (scripts/test.sh), so they
// show the iOS 26+ branches; the iOS 18 ones have none.

extension View {
    /// A floating panel (banner, chip bar): Liquid Glass on iOS 26+, a material with a shadow before.
    @ViewBuilder
    func glassPanel(in shape: some Shape, interactive: Bool = false) -> some View {
        if #available(iOS 26, *) {
            glassEffect(interactive ? .regular.interactive() : .regular, in: shape)
        } else {
            background(.regularMaterial, in: shape)
                .shadow(color: .black.opacity(0.12), radius: 14, y: 5)
        }
    }

    /// A tab's root: its title in the bar at the leading edge, on the line of the bar's buttons,
    /// where a large title would take a row of its own. The navigation title stays set for the back
    /// button of what is pushed; the empty principal item hides its centered copy.
    func leadingNavigationTitle(_ title: String, color: Color) -> some View {
        navigationTitle(title)
            .toolbarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) }
                ToolbarItem(placement: .topBarLeading) {
                    BarTitle(title: title, color: color)
                }
                .hidingSharedBackground()
            }
    }

    /// The home tab's root: the event's name where a root has its title, over a line naming its
    /// edition (where the event stands, for an edition without a name), or saying that the content
    /// shown is what the device holds (`offline`). The
    /// navigation title stays the screen's, for the back button of what is pushed. `room` is
    /// the width the bar has for the two lines.
    func homeNavigationTitle(_ title: String, name: String, status: String?, offline: Bool, color: Color, muted: Color, room: CGFloat) -> some View {
        navigationTitle(title)
            .toolbarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { Color.clear.frame(width: 1, height: 1).accessibilityHidden(true) }
                ToolbarItem(placement: .topBarLeading) {
                    HomeBarTitle(name: name, status: status, offline: offline, color: color, muted: muted, room: room)
                }
                .hidingSharedBackground()
            }
    }

    /// The bar of a screen that opens on a hero's picture: without a background while the picture
    /// is under it (`clear`), solid once it has scrolled away. Nil: the system's bar, untouched.
    /// iOS 26+ bars have no background of their own; what frosts them is the scroll view's edge
    /// effect, which is off while the picture is under the bar.
    @ViewBuilder
    func heroBar(clear: Bool?) -> some View {
        if #available(iOS 26, *) {
            scrollEdgeEffectHidden(clear == true, for: .top)
        } else {
            toolbarBackground(clear.map { $0 ? .hidden : .visible } ?? .automatic, for: .navigationBar)
        }
    }

    /// A bar button over a hero's picture (`clear`): white on the picture's shade. iOS 26+ bar
    /// buttons sit on glass, which picks its own contrast.
    @ViewBuilder
    func heroBarItem(clear: Bool) -> some View {
        if #available(iOS 26, *) {
            self
        } else {
            tint(clear ? .white : nil)
        }
    }

    /// iOS 26+ fades what a scroll view shows near a bar, even with the bar's background hidden.
    /// A screen with an opaque header of its own under the bar turns that off, and so does a row
    /// that scrolls sideways inside such a header: it reaches up behind the bar and would fade whole.
    @ViewBuilder
    func flatScrollEdge() -> some View {
        if #available(iOS 26, *) {
            scrollEdgeEffectHidden(true, for: .all)
        } else {
            self
        }
    }

    /// Caps content to a reading width on regular-width displays and centers it; not at all
    /// without `capped`.
    func readableWidth(_ capped: Bool = true) -> some View { modifier(ReadableWidth(capped: capped)) }
}

private struct ReadableWidth: ViewModifier {
    var capped = true
    @Environment(\.horizontalSizeClass) private var sizeClass
    static let maxWidth: CGFloat = 720

    func body(content: Content) -> some View {
        let regular = capped && sizeClass == .regular
        content
            .frame(maxWidth: regular ? Self.maxWidth : nil)
            .frame(maxWidth: regular ? .infinity : nil)
    }
}

extension ToolbarContent {
    /// iOS 26+ wraps bar items in a shared glass capsule; a title is not a button and drops it.
    @ToolbarContentBuilder
    func hidingSharedBackground() -> some ToolbarContent {
        if #available(iOS 26, *) {
            sharedBackgroundVisibility(.hidden)
        } else {
            self
        }
    }
}

/// The theme for text in a navigation bar. The system holds a bar's text below the largest text
/// sizes and tells the bar's items the size it draws at: a family of the theme is scaled to that
/// size, as the system font is, where the app's own size would grow it out of the bar.
struct BarTheme<Content: View>: View {
    @ViewBuilder var content: (ThemeTokens) -> Content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View { content(theme.scaled(to: textSize)) }
}

/// A bar's button: its label and symbol in the text family at the bar's text size, where the
/// font the theme gives the app's text would draw them at the app's. Nothing without a family.
private struct BarItemFont: ViewModifier {
    @Environment(\.odeonTheme) private var theme
    @Environment(\.dynamicTypeSize) private var textSize

    func body(content: Content) -> some View {
        content.font(theme.fonts.hasFamily ? theme.scaled(to: textSize).font(.body) : nil)
    }
}

extension View {
    /// On the content of a navigation bar's item (`BarItemFont`).
    func barItemFont() -> some View { modifier(BarItemFont()) }
}

/// A tab root's title in the bar.
private struct BarTitle: View {
    let title: String
    let color: Color
    @Environment(\.odeonTheme) private var appTheme
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let theme = appTheme.scaled(to: textSize)
        // Bar items get a proposed width that can be narrower than the text; keep it whole.
        Text(title).font(theme.font(.title3, .bold)).foregroundStyle(color).lineLimit(1).fixedSize()
            .accessibilityAddTraits(.isHeader)
            .accessibilityIdentifier("screen.title")
    }
}

/// The home bar's two lines. The event's name is always whole on its one line: one too long for
/// `room`, the width the bar has for it, is drawn smaller. A bar item's proposed width can be
/// narrower than the room there is, so the width is given.
private struct HomeBarTitle: View {
    let name: String
    let status: String?
    let offline: Bool
    let color: Color
    let muted: Color
    let room: CGFloat
    @Environment(\.odeonTheme) private var appTheme
    @Environment(\.dynamicTypeSize) private var textSize

    var body: some View {
        let theme = appTheme.scaled(to: textSize)
        VStack(alignment: .leading, spacing: 0) {
            Text(name).font(theme.font(.headline, .bold, .display)).foregroundStyle(color).lineLimit(1)
                .minimumScaleFactor(0.1)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("screen.title")
            if let status {
                HStack(spacing: 4) {
                    if offline { Image(systemName: "icloud.slash").accessibilityHidden(true) }
                    Text(status).lineLimit(1)
                }
                .font(theme.font(.caption, .medium)).foregroundStyle(muted)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("screen.status")
            }
        }
        .frame(maxWidth: room, alignment: .leading)
        .fixedSize()
    }
}
