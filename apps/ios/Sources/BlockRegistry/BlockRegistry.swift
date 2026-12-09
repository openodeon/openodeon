import SwiftUI

/// Maps a block type (`type@major`) to its native view. Blocks decode leniently (generated
/// `LenientBlock`): an unknown or undecodable block is left out of its screen, a type without a
/// renderer renders nothing, and the rest of the screen renders.
struct BlockRegistry: Sendable {
    typealias Renderer = @MainActor @Sendable (Block) -> AnyView?

    private let renderers: [String: Renderer]

    init(_ renderers: [String: Renderer]) { self.renderers = renderers }

    var types: Set<String> { Set(renderers.keys) }

    @MainActor func render(_ block: Block) -> AnyView? { renderers[block.type]?(block) }

    /// Every block type of the app surface (the generated `Capabilities`) but `ClientInfo.notRendered`.
    static let app = BlockRegistry([
        HeroBlock.type: { if case .hero(let b) = $0 { AnyView(HeroBlockView(block: b)) } else { nil } },
        RichTextBlock.type: { if case .richText(let b) = $0 { AnyView(RichTextBlockView(block: b)) } else { nil } },
        ImageBlock.type: { if case .image(let b) = $0 { AnyView(ImageBlockView(block: b)) } else { nil } },
        VideoBlock.type: { if case .video(let b) = $0 { AnyView(VideoBlockView(block: b)) } else { nil } },
        ButtonBlock.type: { if case .button(let b) = $0 { AnyView(ButtonBlockView(block: b)) } else { nil } },
        LinkListBlock.type: { if case .linkList(let b) = $0 { AnyView(LinkListBlockView(block: b)) } else { nil } },
        CardsBlock.type: { if case .cards(let b) = $0 { AnyView(CardsBlockView(block: b)) } else { nil } },
        CountdownBlock.type: { if case .countdown(let b) = $0 { AnyView(CountdownBlockView(block: b)) } else { nil } },
        LineupBlock.type: { if case .lineup(let b) = $0 { AnyView(LineupBlockView(block: b)) } else { nil } },
        ScheduleBlock.type: { if case .schedule(let b) = $0 { AnyView(ScheduleBlockView(block: b)) } else { nil } },
        PlacesBlock.type: { if case .places(let b) = $0 { AnyView(PlacesBlockView(block: b)) } else { nil } },
        MapBlock.type: { if case .map(let b) = $0 { AnyView(MapBlockView(block: b)) } else { nil } },
        NewsBlock.type: { if case .news(let b) = $0 { AnyView(NewsBlockView(block: b)) } else { nil } },
        FaqBlock.type: { if case .faq(let b) = $0 { AnyView(FaqBlockView(block: b)) } else { nil } },
        SponsorsBlock.type: { if case .sponsors(let b) = $0 { AnyView(SponsorsBlockView(block: b)) } else { nil } },
        TicketsBlock.type: { if case .tickets(let b) = $0 { AnyView(TicketsBlockView(block: b)) } else { nil } },
        CollectionBlock.type: { if case .collection(let b) = $0 { AnyView(CollectionBlockView(block: b)) } else { nil } },
        FormBlock.type: { if case .form(let b) = $0 { AnyView(FormBlockView(block: b)) } else { nil } },
        PromoBlock.type: { if case .promo(let b) = $0 { AnyView(PromoBlockView(block: b)) } else { nil } },
        ActivitiesBlock.type: { if case .activities(let b) = $0 { AnyView(ActivitiesBlockView(block: b)) } else { nil } },
    ])

    /// Whether a block shows anything: data blocks whose query resolves to nothing render nothing,
    /// their heading included, and so do content blocks without content. Screens use it
    /// for their empty state. A `promo@1` block shows what the screen's draw gave it (`promos`).
    @MainActor static func hasContent(_ block: Block, content: ResolvedContent, moment: MomentState, now: Date, promos: PromoBoard? = nil) -> Bool {
        guard moment.shows(block.moments) else { return false }
        // A block that names an edition the snapshot does not list draws nothing.
        if let edition = block.queryEdition, edition != content.currentEdition, content.editions[edition] == nil { return false }
        switch block {
        case .schedule(let b): return !content.sessions(b.id).isEmpty
        case .lineup(let b): return !content.participants(b.id).isEmpty
        case .places(let b): return !content.places(b.id).isEmpty
        case .news(let b): return !content.articles(b.id).isEmpty
        case .faq(let b): return !content.faqs(b.id).isEmpty
        case .sponsors(let b): return !content.partners(b.id).isEmpty
        case .collection(let b): return !content.collectionItems(b.id).isEmpty
        case .activities(let b): return !content.activities(b.id).items.isEmpty
        case .button(let b): return ResolvedLink.resolve(b.props.link, content: content) != nil
        case .linkList(let b): return b.props.items.contains { ResolvedLink.resolve($0.link, content: content) != nil }
        case .richText(let b): return !(b.props.body ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !(b.props.heading ?? "").isEmpty
        case .image(let b): return !b.props.items.isEmpty
        case .cards(let b): return !b.props.items.isEmpty
        case .countdown(let b): return CountdownBlockView.target(b, moment: moment).map { $0 > now } ?? false
        // A map shows its places on the theme's background even before it has features.
        case .hero, .video, .tickets, .map: return true
        case .form(let b): return content.forms[b.props.formId] != nil
        case .promo(let b): return !(promos?.cards(b.id).isEmpty ?? true)
        // Blocks of the website alone.
        case .embed, .section: return false
        }
    }
}

extension EnvironmentValues {
    @Entry var blockRegistry = BlockRegistry.app

    /// The height of the bar a screen's first block runs up under; 0 for every other block.
    @Entry var leadingTopInset: CGFloat = 0
}

/// One block through the registry, when its `moments` include the current one. A block whose
/// query names another edition is drawn in it, or not at all when the snapshot does not list it.
struct BlockView: View {
    let block: Block
    @Environment(\.blockRegistry) private var registry
    @Environment(\.moment) private var moment
    @Environment(\.content) private var content

    var body: some View {
        if moment.shows(block.moments), let view = registry.render(block) {
            EditionScoped(edition: block.otherEdition(current: content.currentEdition)) { view }.id(block.id)
        }
    }
}

/// Blocks one under the other: a screen's body. Two buttons in a row
/// are a pair: the second sits closer to the first than a block does to another. On a screen whose
/// first block runs up under the bar, `leadingTopInset` is the bar's height, for that block alone.
struct BlockList: View {
    let blocks: [Block]
    var spacing: CGFloat?
    var leadingTopInset: CGFloat = 0
    @Environment(\.odeonTheme) private var theme
    @Environment(\.content) private var content
    @Environment(\.moment) private var moment
    @Environment(\.now) private var now
    @Environment(\.promoBoard) private var promos

    var body: some View {
        let gap = spacing ?? theme.blockSpacing
        // Only blocks that show count: a hidden one between two buttons does not part them.
        let shown = blocks.filter { BlockRegistry.hasContent($0, content: content, moment: moment, now: now, promos: promos) }
        let paired = Set(zip(shown, shown.dropFirst()).filter { Self.isButton($0) && Self.isButton($1) }.map(\.1.id))
        VStack(spacing: gap) {
            ForEach(blocks) { block in
                BlockView(block: block).padding(.top, paired.contains(block.id) ? min(0, theme.spacing(12) - gap) : 0)
                    .environment(\.leadingTopInset, block.id == blocks.first?.id ? leadingTopInset : 0)
            }
        }
    }

    /// A block that is only buttons: `button@1`, and `linkList@1` as buttons without a heading.
    private static func isButton(_ block: Block) -> Bool {
        switch block {
        case .button: true
        case .linkList(let b): b.variant == "buttons" && (b.props.heading ?? "").isEmpty
        default: false
        }
    }
}
