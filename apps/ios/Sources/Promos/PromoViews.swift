import SwiftUI

// MARK: promo@1

/// One promo of the `block` slot, or of the block's `promoIds` alone, drawn with the screen's other
/// slots (`PromoBoard`). Nothing at all, not even space, when no promo is a candidate.
struct PromoBlockView: View {
    let block: PromoBlock
    @Environment(\.promoBoard) private var board

    var body: some View {
        if let card = board?.cards(block.id).first { PromoView(card: card, slot: .block) }
    }
}

/// The promo of a detail screen's slot, when its draw gave one.
struct DetailPromo: View {
    let slot: PromoSlot
    @Environment(\.promoBoard) private var board
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        if let card = board?.cards(PromoBoard.detail).first { PromoView(card: card, slot: slot, inset: theme.margin) }
    }
}

/// A promo as every slot shows it: its image alone, the width of the column (at most `maxWidth`)
/// at its own ratio, never cropped, its space kept while it loads. VoiceOver reads the image's alt
/// text, else the link's title; one with neither is decoration it skips. With a link it is one
/// button: a click of the promo's in its slot, then the link (a web address in the in-app browser,
/// an item, or a form in its sheet). It earns its impressions in its slot once its
/// picture has loaded: the fill that holds its place is not the sponsor's image.
struct PromoView: View {
    let card: PromoCard
    let slot: PromoSlot
    /// Its horizontal margin; nil: the block inset.
    var inset: CGFloat?
    @State private var pictured = false
    @Environment(\.blockInset) private var blockInset
    @Environment(\.actions) private var actions
    @Environment(\.stats) private var stats

    /// On a wide screen it is not wider than this.
    static let maxWidth: CGFloat = 600

    /// What VoiceOver reads: the image's alt text, else the link's title; nil for neither.
    static func spoken(_ card: PromoCard) -> String? {
        let alt = card.image.alt?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !alt.isEmpty { return alt }
        let title = card.link?.title.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return title.isEmpty ? nil : title
    }

    var body: some View {
        let spoken = Self.spoken(card)
        let picture = PromoPicture(image: card.image, pictured: $pictured)
        Group {
            if let link = card.link {
                // VoiceOver reads the button, a link when it opens a web page.
                Button { Self.open(link, of: card, in: slot, stats: stats, actions: actions) } label: {
                    picture.accessibilityElement(children: .ignore).accessibilityLabel(spoken ?? "")
                }
                .buttonStyle(PressableStyle())
                .accessibilityRemoveTraits(link.opensPage ? .isButton : [])
                .accessibilityAddTraits(link.opensPage ? .isLink : [])
            } else if let spoken {
                picture.accessibilityElement(children: .ignore).accessibilityLabel(spoken)
            } else {
                picture.accessibilityHidden(true)
            }
        }
        .accessibilityIdentifier("promo.\(slot.rawValue).\(card.promoId)")
        .promoImpression(card.promoId, slot: slot, pictured: pictured)
        .frame(maxWidth: Self.maxWidth)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, inset ?? blockInset)
    }

    /// A tap: a click of the promo's in its slot, then its link.
    static func open(_ link: ResolvedLink, of card: PromoCard, in slot: PromoSlot, stats: StatCounter?, actions: AppActions) {
        stats?.click(promo: card.promoId, slot: slot)
        actions.perform(link)
    }
}

/// A promo's picture at its own ratio (the media item's width over height), fitted, never
/// cropped; a quiet fill holds its place until it loads, offline without it, and in golden images.
/// `pictured` is whether the picture shows.
private struct PromoPicture: View {
    let image: PromoImage
    @Binding var pictured: Bool
    @Environment(\.odeonTheme) private var theme
    @Environment(\.remoteMediaEnabled) private var enabled
    @Environment(\.displayScale) private var scale
    @State private var loaded: UIImage?
    @State private var width: CGFloat = 0

    private var ratio: CGFloat {
        image.width > 0 && image.height > 0 ? CGFloat(image.width) / CGFloat(image.height) : 10 / 3
    }

    private var url: URL? {
        guard width > 0 else { return nil }
        // The app's few widths are the step: a resize asks for a new file only across one.
        return MediaURL.image(url: image.url, points: width, scale: scale, sourceWidth: image.width)
    }

    var body: some View {
        theme.colors.subtleFill
            .aspectRatio(ratio, contentMode: .fit)
            .overlay {
                if let loaded {
                    Image(uiImage: loaded).resizable().aspectRatio(contentMode: .fit).transition(.opacity)
                }
            }
            .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: theme.smallRadius, style: .continuous)
                    .strokeBorder(theme.colors.text.opacity(0.08), lineWidth: 1)
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .task(id: url) {
                guard enabled, let url else { return }
                let img = await ImageCache.shared.image(for: url)
                withAnimation(theme.animation(.easeOut(duration: 0.2))) { loaded = img }
                pictured = img != nil
            }
    }
}
