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
                    // Bar items get a proposed width that can be narrower than the text; keep it whole.
                    Text(title).font(.title3.weight(.bold)).foregroundStyle(color).lineLimit(1).fixedSize()
                        .accessibilityAddTraits(.isHeader)
                        .accessibilityIdentifier("screen.title")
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

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(name).font(.headline.weight(.bold)).foregroundStyle(color).lineLimit(1)
                .minimumScaleFactor(0.1)
                .accessibilityAddTraits(.isHeader)
                .accessibilityIdentifier("screen.title")
            if let status {
                HStack(spacing: 4) {
                    if offline { Image(systemName: "icloud.slash").accessibilityHidden(true) }
                    Text(status).lineLimit(1)
                }
                .font(.caption.weight(.medium)).foregroundStyle(muted)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("screen.status")
            }
        }
        .frame(maxWidth: room, alignment: .leading)
        .fixedSize()
    }
}
