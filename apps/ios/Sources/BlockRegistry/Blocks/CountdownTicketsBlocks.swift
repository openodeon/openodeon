import SwiftUI
import WebKit

// MARK: countdown@1

/// The time left until the edition starts (the start of its window, from the core) or until the
/// organizer's instant (`at`). Nothing once the target has passed, or without one. `blocks` shows
/// large digits over the text, `inline` everything on one row.
struct CountdownBlockView: View {
    let block: CountdownBlock
    @Environment(\.moment) private var moment
    @Environment(\.now) private var fixedNow
    @Environment(\.liveClock) private var liveClock

    static func target(_ block: CountdownBlock, moment: MomentState) -> Date? {
        switch block.props.to {
        case .custom: EventTime.parse(block.props.at)
        default: moment.windowStart
        }
    }

    var body: some View {
        if let target = Self.target(block, moment: moment) {
            if liveClock {
                TimelineView(.periodic(from: .now, by: 1)) { ctx in
                    CountdownContent(block: block, target: target, now: ctx.date)
                }
            } else {
                CountdownContent(block: block, target: target, now: fixedNow)
            }
        }
    }

    struct Parts: Equatable {
        var days: Int, hours: Int, minutes: Int, seconds: Int
        static func between(_ now: Date, _ target: Date) -> Parts? {
            let s = Int(target.timeIntervalSince(now).rounded(.down))
            guard s > 0 else { return nil }
            return Parts(days: s / 86400, hours: (s % 86400) / 3600, minutes: (s % 3600) / 60, seconds: s % 60)
        }
    }
}

extension EnvironmentValues {
    /// False in golden tests: countdowns show `now` instead of ticking.
    @Entry var liveClock = true
}

private struct CountdownContent: View {
    let block: CountdownBlock
    let target: Date
    let now: Date
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.self) private var environment

    var body: some View {
        if let parts = CountdownBlockView.Parts.between(now, target) {
            Group {
                if block.variant == "inline" { inline(parts) } else { tiles(parts) }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken(parts))
            .accessibilityIdentifier("countdown.\(block.id)")
        }
    }

    private var heading: String { block.props.heading ?? t("app.default.startsIn") }

    /// Each unit as its counted phrase (`13 days`, `13 Tage`): the grammar stays the translation's.
    private func phrases(_ p: CountdownBlockView.Parts) -> [(value: Int, phrase: String)] {
        [(p.days, t.plural("app.countdown.days", p.days)), (p.hours, t.plural("app.countdown.hours", p.hours)),
         (p.minutes, t.plural("app.countdown.minutes", p.minutes)), (p.seconds, t.plural("app.countdown.seconds", p.seconds))]
    }

    /// A card in the theme's surface: the heading, a raised tile per unit with its number large in
    /// the primary colour and its unit under it, the text.
    private func tiles(_ p: CountdownBlockView.Parts) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(heading).font(theme.font(.headline)).foregroundStyle(theme.colors.text).padding(.leading, 2)
            HStack(spacing: 8) {
                ForEach(Array(phrases(p).enumerated()), id: \.offset) { _, unit in
                    self.unit(unit.value, unitLabel(unit.phrase, unit.value))
                }
            }
            if let text = block.props.text, !text.isEmpty {
                Text(text).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).padding(.leading, 2)
            }
        }
        .padding(theme.spacing(16))
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.colors.surface, in: .rect(cornerRadius: theme.radius, style: .continuous))
        .padding(.horizontal, inset)
    }

    /// The unit of a phrase that carries its number (`5 days` to `days`): the tile shows the number
    /// large, the unit under it, in the locale's plural form.
    private func unitLabel(_ phrase: String, _ count: Int) -> String {
        let number = count.formatted(.number.locale(t.locale))
        guard let r = phrase.range(of: number) ?? phrase.range(of: String(count)) else { return phrase }
        return phrase.replacingCharacters(in: r, with: "").trimmingCharacters(in: .whitespaces)
    }

    private func unit(_ v: Int, _ label: String) -> some View {
        VStack(spacing: 0) {
            ViewThatFits(in: .horizontal) {
                ForEach([28, 24, 20] as [CGFloat], id: \.self) { size in
                    Text(v, format: .number.precision(.integerLength(2...)).grouping(.never))
                        .font(theme.font(size: size, weight: .bold, .display))
                        .tracking(-0.01 * size)
                        .monospacedDigit()
                        .foregroundStyle(theme.colors.primaryText)
                        .lineLimit(1)
                        .fixedSize()
                        .frame(height: 36)
                        .contentTransition(.numericText(countsDown: true))
                }
            }
            Text(label).font(theme.font(.caption, .semibold)).foregroundStyle(theme.colors.muted)
                .lineLimit(1).minimumScaleFactor(0.7)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 14)
        .background(tileFill, in: .rect(cornerRadius: theme.smallRadius, style: .continuous))
    }

    /// The raised surface, or the background when the palette's raised surface is its surface (a
    /// theme that sets no `surfaceRaised`): the tiles stand apart from the card either way.
    private var tileFill: Color {
        let c = theme.colors
        return c.surfaceRaised.resolve(in: environment) == c.surface.resolve(in: environment) ? c.background : c.surfaceRaised
    }

    /// One row on a wash of the primary: a clock, the heading over the time left in words.
    private func inline(_ p: CountdownBlockView.Parts) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "clock")
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(theme.colors.primaryText)
                .frame(width: 20, height: 20)
            VStack(alignment: .leading, spacing: 0) {
                Text(heading).font(theme.font(.caption)).foregroundStyle(theme.colors.muted)
                Text(short(p)).font(theme.font(.subheadline, .semibold)).monospacedDigit().foregroundStyle(theme.colors.primaryText)
                if let text = block.props.text, !text.isEmpty {
                    Text(text).font(theme.font(.caption)).foregroundStyle(theme.colors.muted)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
        .background(theme.colors.primaryText.opacity(theme.colorScheme == .dark ? 0.26 : 0.12),
                    in: .rect(cornerRadius: min(theme.smallRadius + 6, 26), style: .continuous))
        .padding(.horizontal, inset)
    }

    /// `7 days 12 hours 0 minutes 0 seconds`: days and hours only when there are some.
    private func short(_ p: CountdownBlockView.Parts) -> String {
        phrases(p).enumerated().filter { $0.element.value > 0 || $0.offset >= 2 }.map(\.element.phrase).joined(separator: " ")
    }

    private func spoken(_ p: CountdownBlockView.Parts) -> String {
        let left = Duration.seconds(p.days * 86400 + p.hours * 3600 + p.minutes * 60)
            .formatted(.units(allowed: [.days, .hours, .minutes], width: .wide))
        return "\(heading), \(left)"
    }
}

// MARK: tickets@1

/// Ticket types as cards, one button, or the ticket shop. A ticket type without a link of its own
/// leads to the block's; sales happen in the in-app browser. A ticket
/// type's button says "Buy tickets"; a filled button to a web page shows that it opens one. Prices
/// are informative: a whole amount has no decimals (`€15`, `€34.99`), and a price note shows with
/// or without a price.
struct TicketsBlockView: View {
    let block: TicketsBlock
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.content) private var content
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t

    private var p: TicketsProps { block.props }

    /// The block's link, titled "Buy tickets" without a label of its own.
    private var blockLink: ResolvedLink? {
        guard var link = ResolvedLink.resolve(p.link, content: content) else { return nil }
        if p.link?.label?.isEmpty ?? true { link.title = t("app.tickets.buy") }
        return link
    }

    private var shopURL: URL? { p.shopURL }
    @Environment(\.event) private var event

    var body: some View {
        // The event's own sale (J5) while it sells; until then, and without a checkout, the
        // default style of what the block holds.
        if block.variant == "sale", Checkout.url(event.ticketsUrl) != nil {
            SaleTicketsView(block: block)
        } else {
            standard
        }
    }

    @ViewBuilder private var standard: some View {
        let mode = block.variant == "shop" && shopURL != nil ? "shop" : (block.variant == "button" || p.items.isEmpty ? "button" : "cards")
        if mode == "button" && blockLink == nil {
            EmptyView()
        } else {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: p.heading)
                if let text = p.text, !text.isEmpty {
                    Text(text).font(theme.font(.body)).foregroundStyle(theme.colors.muted).padding(.horizontal, inset)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                switch mode {
                case "shop":
                    Button { if let shopURL { actions.browse(shopURL) } } label: {
                        Label { Text(t("app.tickets.shop")) } icon: { Image(systemName: "ticket") }
                            .labelStyle(.titleAndIcon)
                            .font(theme.font(.headline))
                            .foregroundStyle(theme.colors.onPrimary)
                            .frame(maxWidth: .infinity, minHeight: 50)
                            .background(theme.colors.primary, in: .rect(cornerRadius: min(theme.smallRadius + 6, 26), style: .continuous))
                    }
                    .buttonStyle(PressableStyle())
                    .padding(.horizontal, inset)
                    .accessibilityIdentifier("tickets.shop.\(block.id)")
                case "button":
                    if let link = blockLink {
                        Button { actions.perform(link) } label: { ActionLabel(title: link.title, opensPage: link.opensPage) }
                            .buttonStyle(PressableStyle())
                            .padding(.horizontal, inset)
                    }
                default:
                    VStack(spacing: 12) { ForEach(p.items, id: \.id) { card($0) } }
                        .padding(.horizontal, inset)
                }
            }
        }
    }

    private func price(_ value: Double) -> String {
        if value == 0 { return t("app.tickets.free") }
        let whole = value.rounded() == value
        if let c = p.currency {
            let style = FloatingPointFormatStyle<Double>.Currency(code: c, locale: t.locale)
            return value.formatted(whole ? style.precision(.fractionLength(0)) : style)
        }
        // Without a currency an amount still reads as money: 129.50, not 129.5.
        return value.formatted(.number.precision(.fractionLength(whole ? 0 : 2)).locale(t.locale))
    }

    private func card(_ item: TicketsBlockItem) -> some View {
        let link = ResolvedLink.resolve(item.link, content: content) ?? blockLink
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(item.name ?? "").font(theme.font(.headline)).foregroundStyle(theme.colors.text)
                Spacer(minLength: 8)
                if let value = item.price {
                    Text(price(value)).font(theme.font(.title3, .bold)).foregroundStyle(theme.colors.text)
                }
            }
            if let note = item.priceNote, !note.isEmpty {
                Text(note).font(theme.font(.caption)).foregroundStyle(theme.colors.muted)
                    .padding(.top, -4)
            }
            if let d = item.description, !d.isEmpty {
                Text(d).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
            }
            switch TicketCardOffer(item.availability) {
            case .soldOut: Badge(outlined: t("app.tickets.soldOut"))
            case .comingSoon: Badge(text: t("app.tickets.comingSoon"), color: theme.colors.accentText)
            case .nothing: EmptyView()
            case .buy:
                if let link {
                    let filled = item.highlight == true
                    Button { actions.perform(link) } label: {
                        ActionLabel(title: t("app.tickets.buy"), secondary: !filled, opensPage: filled && link.opensPage)
                    }
                        .buttonStyle(PressableStyle())
                        .padding(.top, 4)
                }
            }
        }
        .padding(theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .odeonCard()
        .overlay {
            if item.highlight == true {
                RoundedRectangle(cornerRadius: theme.radius, style: .continuous).strokeBorder(theme.colors.primaryIcon, lineWidth: 2)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// What a card of the `tickets` block offers for its `availability`: the buy link only on sale (no
/// availability is on sale); a state this build does not know offers neither a link nor a badge.
enum TicketCardOffer: Equatable {
    case buy, soldOut, comingSoon, nothing

    init(_ availability: TicketAvailability?) {
        switch availability {
        case .onSale, nil: self = .buy
        case .soldOut: self = .soldOut
        case .comingSoon: self = .comingSoon
        case .unknown: self = .nothing
        }
    }
}

/// `tickets@1`'s `sale` style in the app (J5): the public pass and day admissions of the
/// `ticket-types` feed as cards to choose (`SaleTypeCard`), each with its days, description, price
/// in the snapshot's currency and its state (from when, few left, in checkouts, sold out). A tap
/// chooses one, a − and + change how many; the choice is the sale's (`passChoice`), and the screen
/// shows its bar (`PassSaleBar`) whose Continue opens the checkout holding it. A day ticket whose
/// days have all gone by is not offered. Nothing when no type is left. The states are those of the
/// moment when online; offline, the last ones read, said to be as of when. While the install holds
/// tickets still to use, one quiet line under the cards says how many and leads to My tickets
/// (`sale.owned`): what is sold and what is owned stay apart.
struct SaleTicketsView: View {
    let block: TicketsBlock
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.ticketSale) private var sale
    @Environment(\.wallet) private var wallet
    @Environment(\.actions) private var actions

    var body: some View {
        let options = sale?.passOptions(at: now) ?? []
        if let sale, !options.isEmpty {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                if let text = block.props.text, !text.isEmpty {
                    Text(text).font(theme.font(.body)).foregroundStyle(theme.colors.muted).padding(.horizontal, inset)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                VStack(spacing: 12) {
                    ForEach(options) { option in
                        SaleTypeCard(option: option, quantity: Binding(get: { sale.passChoice[option.id] ?? 0 },
                                                                         set: { sale.passChoice[option.id] = $0 > 0 ? $0 : nil }))
                    }
                }
                .padding(.horizontal, inset)
                if sale.passChoice.isEmpty, options.contains(where: { $0.closed == nil }) {
                    Label(t("app.sale.hint"), systemImage: "hand.tap")
                        .font(theme.font(.footnote)).foregroundStyle(theme.colors.muted).padding(.horizontal, inset)
                }
                if event.ticketsTest && sale.passChoice.isEmpty { TestModeNote().padding(.horizontal, inset) }
                let owned = TicketGroups(wallet?.tickets ?? [], now: now).current
                if owned > 0 { ownedLine(owned) }
                if !sale.fresh, let at = sale.checkedAt, sale.availability != nil {
                    Text(t("app.tickets.lastChecked", ("time", EventTime.when(at, nil, timeZone: timeZone, locale: t.locale))))
                        .font(theme.font(.footnote)).foregroundStyle(theme.colors.muted).padding(.horizontal, inset)
                }
            }
            // The states of the moment while the block shows: the sale keeps an answer 20 seconds.
            .task {
                while !Task.isCancelled {
                    await sale.refreshAvailability(eventId: event.id)
                    try? await Task.sleep(for: .seconds(30))
                }
            }
        }
    }
}

extension SaleTicketsView {
    /// "You have 2 tickets · View", to My tickets.
    private func ownedLine(_ count: Int) -> some View {
        Button { actions.navigate(.tickets) } label: {
            HStack(spacing: 6) {
                Image(systemName: "ticket").font(.footnote).foregroundStyle(theme.colors.muted).accessibilityHidden(true)
                Text(t.plural("app.sale.owned", count)).foregroundStyle(theme.colors.muted)
                Text(verbatim: "·").foregroundStyle(theme.colors.muted).accessibilityHidden(true)
                Text(t("app.sale.owned.view")).font(theme.font(.footnote, .semibold)).foregroundStyle(theme.colors.primaryText)
            }
            .font(theme.font(.footnote))
            .frame(minHeight: 44, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(PressableStyle())
        .padding(.horizontal, inset)
        .padding(.top, -8)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("sale.owned")
    }
}

extension TicketsProps {
    /// The ticket shop's address: the first https address of its embed code.
    var shopURL: URL? {
        guard let shop, let r = shop.range(of: #"https://[^\s"'<>]+"#, options: .regularExpression) else { return nil }
        return URL(string: String(shop[r]))
    }
}

/// A web page in place (the video player). Plays inline, without a script of the app's.
struct WebFrame: UIViewRepresentable {
    let url: URL

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .nonPersistent()
        // So the player's own fullscreen button works, as the website's `allow="fullscreen"` does.
        config.preferences.isElementFullscreenEnabled = true
        let view = WKWebView(frame: .zero, configuration: config)
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        view.load(URLRequest(url: url))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}
