import OpenodeonCore
import SwiftUI

// MARK: collection@1

/// The items of one custom collection, each a card of what the core presents of it:
/// picture (placeholder art without one), title, subtitle, text, its true booleans as badges, a
/// few of its other values and its link. `grid` puts the cards in two columns (one at
/// accessibility text sizes), `list` one under the other with the picture beside the text. A card
/// opens the item's screen; its link is a control of its own on the card, which opens the address
/// in the in-app browser.
struct CollectionBlockView: View {
    let block: CollectionBlock
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let cards = content.collectionItems(block.id)
        if !cards.isEmpty {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                if block.variant == "list" {
                    VStack(spacing: 10) { ForEach(cards) { CollectionItemCard(card: $0, layout: .row) } }
                        .padding(.horizontal, inset)
                } else {
                    CardGrid(items: cards, id: \.id, columns: typeSize.isAccessibilitySize ? 1 : 2) { CollectionItemCard(card: $0, layout: .tile) }
                        .padding(.horizontal, inset)
                }
            }
        }
    }
}

/// One custom item: a tile (picture above, in a grid) or a row (picture beside, full width).
struct CollectionItemCard: View {
    enum Layout { case tile, row }

    let card: CollectionCard
    let layout: Layout
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t
    @Environment(\.displayTimeZone) private var timeZone

    private var p: CollectionItemPresentation { card.presentation }
    private var link: ResolvedLink? { CollectionFormat.link(p.link) }

    var body: some View {
        Group {
            if let route = card.route {
                Button { actions.navigate(route) } label: { label }
                    .buttonStyle(PressableStyle())
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(.isButton)
            } else {
                label.accessibilityElement(children: .combine)
            }
        }
        .accessibilityIdentifier("collection.\(card.id)")
        // The link is drawn where the card keeps its place, over the card's button: a second
        // control, as a row's heart is, and an element of its own to VoiceOver.
        .overlayPreferenceValue(LinkBounds.self, alignment: .topLeading) { anchor in
            if let anchor, let link {
                GeometryReader { proxy in
                    let r = proxy[anchor]
                    Button { actions.perform(link) } label: {
                        linkLine(link)
                    }
                    .buttonStyle(PressableStyle())
                    // A taller target than the line, as the link sits between the card's lines.
                    .contentShape(.rect.inset(by: -8))
                    .accessibilityLabel(link.title)
                    .accessibilityAddTraits(.isLink)
                    .accessibilityIdentifier("collection.\(card.id).link")
                    .frame(width: r.width, height: r.height, alignment: .leading)
                    .offset(x: r.minX, y: r.minY)
                }
            }
        }
    }

    /// Where the card leaves room for its link.
    private struct LinkBounds: PreferenceKey {
        static let defaultValue: Anchor<CGRect>? = nil
        static func reduce(value: inout Anchor<CGRect>?, nextValue: () -> Anchor<CGRect>?) { value = value ?? nextValue() }
    }

    private func linkLine(_ link: ResolvedLink) -> some View {
        HStack(spacing: 4) {
            Text(link.title).lineLimit(1)
            Image(systemName: "arrow.up.forward").accessibilityHidden(true)
        }
        .font(theme.font(.subheadline, .semibold))
        .foregroundStyle(theme.colors.primaryText)
    }

    @ViewBuilder private var label: some View {
        switch layout {
        case .tile:
            VStack(alignment: .leading, spacing: 0) {
                MediaImage(mediaId: p.imageId, seed: card.id).aspectRatio(4 / 3, contentMode: .fit)
                texts(fields: 2, textLines: 3).padding(12)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
            .odeonCard()
        case .row:
            HStack(alignment: .top, spacing: 12) {
                MediaImage(mediaId: p.imageId, seed: card.id)
                    .frame(width: 84, height: 84)
                    .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                texts(fields: 3, textLines: 3)
                Spacer(minLength: 0)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .odeonCard()
        }
    }

    private func texts(fields: Int, textLines: Int) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if !p.title.isEmpty {
                Text(p.title).font(theme.font(.headline)).foregroundStyle(theme.colors.text)
            }
            if let s = p.subtitle {
                Text(s).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
            }
            if let text = p.text {
                Text(CollectionFormat.excerpt(text)).font(theme.font(.subheadline)).foregroundStyle(theme.colors.text.opacity(0.85))
                    .lineLimit(textLines)
            }
            let flags = CollectionFormat.flags(card)
            if !flags.isEmpty {
                WrapLayout(spacing: 6) {
                    ForEach(flags, id: \.self) { Badge(text: $0, color: theme.colors.primaryText) }
                }
                .padding(.top, 2)
            }
            let lines = CollectionFormat.lines(card, limit: fields, timeZone: timeZone, locale: t.locale)
            ForEach(lines, id: \.name) { line in
                // The name, then the value, as one line that wraps: a card stays short.
                Text("\(Text(line.label).font(theme.font(.footnote, .semibold)).foregroundStyle(theme.colors.muted))  \(Text(line.value).foregroundStyle(theme.colors.text))") // i18n-ignore: two translated texts
                    .font(theme.font(.footnote))
                    .lineLimit(2)
                    .padding(.top, line.name == lines.first?.name ? 2 : 0)
            }
            if let link {
                // Room for the link, which the card draws over its button.
                linkLine(link).hidden()
                    .anchorPreference(key: LinkBounds.self, value: .bounds) { $0 }
                    .padding(.top, 2)
            }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// What a card shows of a presented item, as pure functions: its link, its text as one excerpt,
/// its true booleans as badges and its other values as labelled lines, formatted in the locale
/// and the display time zone.
enum CollectionFormat {
    struct Line: Equatable {
        var name: String
        var label: String
        var value: String
    }

    /// The `link` role as a link to the in-app browser, named by its host; nil unless http(s).
    static func link(_ s: String?) -> ResolvedLink? {
        guard let s, let url = URL(string: s), ["http", "https"].contains(url.scheme?.lowercased() ?? ""), let host = url.host() else { return nil }
        return ResolvedLink(title: host.hasPrefix("www.") ? String(host.dropFirst(4)) : host, destination: .browser(url))
    }

    /// Plain text paragraphs as one run of text, for a few lines of a card.
    static func excerpt(_ text: String) -> String {
        paragraphs(text).joined(separator: " ")
    }

    /// The labels of the boolean fields that are true: a card shows them as badges (a false one
    /// says nothing on a card).
    static func flags(_ card: CollectionCard) -> [String] {
        card.presentation.fields.compactMap { f in
            if case .single(.boolean(true)) = f.value { f.label } else { nil }
        }
    }

    /// The first `limit` fields that are not booleans and have something to show, as lines.
    static func lines(_ card: CollectionCard, limit: Int, timeZone: TimeZone, locale: Locale) -> [Line] {
        var out: [Line] = []
        for f in card.presentation.fields where out.count < limit {
            if f.value.scalars.contains(where: { if case .boolean = $0 { true } else { false } }) { continue }
            if let value = value(f.value, card: card, timeZone: timeZone, locale: locale) {
                out.append(Line(name: f.name, label: f.label, value: value))
            }
        }
        return out
    }

    /// Plain text as its paragraphs: each line with something on it.
    static func paragraphs(_ text: String) -> [String] {
        text.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    /// One value of a field on an item's screen, and where a tap on it leads: a web address to
    /// the browser, a ref to its item's screen.
    struct Value: Equatable {
        var text: String
        var destination: ResolvedLink.Destination?
    }

    /// A field on an item's screen: its values, or the pictures its media refs point to.
    struct Row: Equatable {
        var name: String
        var label: String
        var values: [Value] = []
        var pictures: [String] = []
    }

    /// Every field of an item that has something to show, in the schema's order, for its screen.
    /// Booleans are left out (true ones are badges, `flags`), and so are refs to items the app
    /// does not have. A field without links is one value, a list joined as the locale lists
    /// things; a field with links has a value per item. Credits are a row per role, its names
    /// joined.
    static func rows(_ card: CollectionCard, timeZone: TimeZone, locale: Locale) -> [Row] {
        card.presentation.fields.flatMap { f -> [Row] in
            if case .credits(let credits) = f.value {
                return credits.enumerated().compactMap { i, c in
                    let names = c.names.filter { !$0.isEmpty }
                    guard !names.isEmpty else { return nil }
                    return Row(name: "\(f.name).\(i)", label: c.role.isEmpty ? f.label : c.role,
                               values: [Value(text: names.formatted(.list(type: .and, width: .narrow).locale(locale)))])
                }
            }
            return row(f, card: card, timeZone: timeZone, locale: locale).map { [$0] } ?? []
        }
    }

    private static func row(_ f: CollectionField, card: CollectionCard, timeZone: TimeZone, locale: Locale) -> Row? {
        let scalars = f.value.scalars
        if scalars.contains(where: { if case .boolean = $0 { true } else { false } }) { return nil }
        let pictures = scalars.compactMap { s -> String? in if case .ref("media", let id) = s { id } else { nil } }
        if !pictures.isEmpty { return Row(name: f.name, label: f.label, pictures: pictures) }
        var values: [Value] = []
        for s in scalars {
            guard let text = scalar(s, card: card, timeZone: timeZone, locale: locale) else { continue }
            switch s {
            case .url(let u): values.append(Value(text: text, destination: link(u)?.destination))
            case .ref(let target, let id): values.append(Value(text: text, destination: card.route(target: target, id: id).map { .route($0) }))
            default: values.append(Value(text: text))
            }
        }
        guard !values.isEmpty else { return nil }
        if values.count > 1, values.allSatisfy({ $0.destination == nil }) {
            values = [Value(text: values.map(\.text).formatted(.list(type: .and, width: .narrow).locale(locale)))]
        }
        return Row(name: f.name, label: f.label, values: values)
    }

    /// A field's value as text: a list joined as the locale lists things. Nil when nothing of it
    /// can be shown (a ref to an item the app does not have).
    static func value(_ v: CollectionFieldValue, card: CollectionCard, timeZone: TimeZone, locale: Locale) -> String? {
        let parts = v.scalars.compactMap { scalar($0, card: card, timeZone: timeZone, locale: locale) }
        guard !parts.isEmpty else { return nil }
        return parts.count == 1 ? parts[0] : parts.formatted(.list(type: .and, width: .narrow).locale(locale))
    }

    static func scalar(_ v: CollectionScalarValue, card: CollectionCard, timeZone: TimeZone, locale: Locale) -> String? {
        switch v {
        case .text(let s), .enumValue(let s): return s
        case .integer(let n): return n.formatted(.number.locale(locale))
        case .number(let n): return n.formatted(.number.locale(locale))
        case .boolean: return nil
        case .date(let day):
            // A calendar date, the same everywhere.
            guard let date = try? Date("\(day)T12:00:00Z", strategy: .iso8601) else { return day }
            return EventTime.date(date, timeZone: .gmt, locale: locale)
        case .dateTime(let s):
            guard let date = EventTime.parse(s) else { return s }
            var style = Date.FormatStyle(date: .abbreviated, time: .shortened, locale: locale)
            style.timeZone = timeZone
            return date.formatted(style)
        case .url(let s):
            guard let url = URL(string: s), let host = url.host() else { return s }
            let path = url.path() == "/" ? "" : url.path()
            return (host.hasPrefix("www.") ? String(host.dropFirst(4)) : host) + path
        case .ref(let target, let id):
            return card.refName(target: target, id: id)
        }
    }
}

/// Views in rows, wrapping to the next row when one is full; leading-aligned.
struct WrapLayout: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = rows(subviews, width: proposal.width ?? .infinity)
        let width = rows.map { $0.width }.max() ?? 0
        let height = rows.map(\.height).reduce(0, +) + spacing * CGFloat(max(0, rows.count - 1))
        return CGSize(width: proposal.width.map { min($0, width) } ?? width, height: height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        var y = bounds.minY
        for row in rows(subviews, width: bounds.width) {
            var x = bounds.minX
            for i in row.indices {
                let size = subviews[i].sizeThatFits(.init(width: bounds.width, height: nil))
                subviews[i].place(at: CGPoint(x: x, y: y), proposal: .init(width: min(size.width, bounds.width), height: size.height))
                x += min(size.width, bounds.width) + spacing
            }
            y += row.height + spacing
        }
    }

    private struct Row {
        var indices: [Int] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private func rows(_ subviews: Subviews, width: CGFloat) -> [Row] {
        var rows: [Row] = []
        var row = Row()
        for i in subviews.indices {
            let size = subviews[i].sizeThatFits(.init(width: width, height: nil))
            let w = min(size.width, width)
            if !row.indices.isEmpty, row.width + spacing + w > width {
                rows.append(row)
                row = Row()
            }
            row.width += (row.indices.isEmpty ? 0 : spacing) + w
            row.height = max(row.height, size.height)
            row.indices.append(i)
        }
        if !row.indices.isEmpty { rows.append(row) }
        return rows
    }
}
