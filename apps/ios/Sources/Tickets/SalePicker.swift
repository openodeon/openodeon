import SwiftUI

// Choosing tickets in the app (CONTRACT.md, In the apps): the `sale` block's cards and a session's
// sheet. A tap on a card chooses one of it, a − and + then change how many, and a tap on a chosen
// card leaves it out again; a bar at the bottom says how many tickets and what they cost, Clear
// drops the whole choice (with Undo for a few seconds), and Continue opens the checkout with the
// choice in its address, which holds it on arrival. Choosing works offline; Continue needs a
// connection.

extension EnvironmentValues {
    /// The app reached no server at its last sync: the checkout cannot open.
    @Entry var isOffline = false
}

/// A type to choose: its name, days, description and price, its state, and once chosen a − and +
/// with the quantity. A tap on the card chooses one, a tap on a chosen card leaves it out. A type
/// that cannot be chosen now says why and takes no tap.
///
/// Ids: `sale.type.<id>` (the card, a toggle that chooses one or leaves the type out; adjustable
/// with VoiceOver),
/// `sale.type.<id>.minus`, `.plus` and `.count`.
struct SaleTypeCard: View {
    let option: SaleOption
    @Binding var quantity: Int
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.displayTimeZone) private var timeZone

    private var chosen: Bool { quantity > 0 }
    private var price: String { money(option.price) }

    private func money(_ minor: Int) -> String {
        TicketMoney.format(minor: minor, currency: event.ticketsCurrency, locale: t.locale, free: t("app.tickets.free"))
    }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: theme.radius, style: .continuous)
        VStack(alignment: .leading, spacing: 0) {
            Button { if chosen { quantity = 0 } else { step(1) } } label: { header }
                .buttonStyle(PressableStyle())
                .disabled(option.closed != nil)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(spokenLabel)
                .accessibilityValue(chosen ? t.plural("app.sale.count", quantity) : "")
                .accessibilityAddTraits(chosen ? .isSelected : [])
                .accessibilityAdjustableAction { direction in
                    switch direction {
                    case .increment: step(1)
                    case .decrement: step(-1)
                    @unknown default: break
                    }
                }
                .accessibilityIdentifier("sale.type.\(option.id)")
            if chosen {
                stepperRow
                    .transition(.asymmetric(insertion: .opacity.combined(with: .move(edge: .top)), removal: .opacity))
            }
        }
        .background {
            if theme.colorScheme == .light {
                shape.fill(theme.colors.surface).shadow(color: .black.opacity(chosen ? 0.08 : 0.05), radius: chosen ? 12 : 10, y: 4)
            } else {
                shape.fill(theme.colors.surface)
            }
            // Chosen: a wash of the primary colour, beside the check and the border.
            if chosen { shape.fill(theme.colors.primary.opacity(theme.colorScheme == .light ? 0.05 : 0.12)) }
        }
        .overlay(shape.strokeBorder(chosen ? theme.colors.primaryIcon : theme.colors.border.opacity(0.7), lineWidth: chosen ? 2 : 1))
        .clipShape(shape)
        .opacity(option.closed == nil ? 1 : 0.62)
        .animation(theme.animation(.snappy(duration: 0.28)), value: chosen)
        .sensoryFeedback(.impact(weight: .light), trigger: quantity)
    }

    private var header: some View {
        HStack(alignment: .top, spacing: 12) {
            mark.padding(.top, 1)
            VStack(alignment: .leading, spacing: 4) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(option.name).font(theme.font(.headline)).foregroundStyle(theme.colors.text)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Text(price).font(theme.font(.headline, .bold)).monospacedDigit()
                        .foregroundStyle(option.closed == .soldOut ? theme.colors.muted : theme.colors.text)
                        .strikethrough(option.closed == .soldOut)
                }
                if !option.days.isEmpty {
                    Text(option.days.map { EventTime.shortDate($0, locale: t.locale, year: event.ticketYear(at: now)) }
                        .formatted(.list(type: .and).locale(t.locale)))
                        .font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.primaryText)
                }
                if let d = option.description, !d.isEmpty {
                    Text(d).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let state = stateText {
                    state.padding(.top, 4)
                }
            }
        }
        .padding(theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
    }

    /// Chosen: a filled circle with a check; free to choose: an empty circle; closed: nothing.
    @ViewBuilder private var mark: some View {
        if option.closed == nil {
            ZStack {
                Circle().strokeBorder(chosen ? .clear : theme.colors.muted.opacity(0.55), lineWidth: 1.5)
                if chosen {
                    Circle().fill(theme.colors.primary)
                    Image(systemName: "checkmark").font(.system(size: 12, weight: .bold)).foregroundStyle(theme.colors.onPrimary)
                        .transition(.scale.combined(with: .opacity))
                }
            }
            .frame(width: 24, height: 24)
            .accessibilityHidden(true)
        } else {
            Image(systemName: option.closed == .soldOut ? "xmark.circle" : "clock")
                .font(.system(size: 20)).foregroundStyle(theme.colors.muted)
                .frame(width: 24, height: 24)
                .accessibilityHidden(true)
        }
    }

    /// Why it cannot be chosen, or "few left".
    private var stateText: AnyView? {
        switch option.closed {
        case .soldOut: return AnyView(Badge(outlined: t("app.tickets.soldOut")))
        case .inCheckout: return AnyView(Text(t("app.tickets.inCheckout")).font(theme.font(.footnote, .semibold)).foregroundStyle(theme.colors.muted))
        case .ended: return AnyView(Badge(outlined: t("app.sale.ended")))
        case .opens(let at?):
            return AnyView(Badge(text: t("app.session.onSale", ("date", EventTime.when(at, nil, timeZone: timeZone, locale: t.locale, year: event.ticketYear(at: now)))), color: theme.colors.accentText))
        case .opens(nil): return AnyView(Badge(text: t("app.tickets.comingSoon"), color: theme.colors.accentText))
        case .unavailable: return nil
        case nil: return option.fewLeft ? AnyView(Badge(text: t("app.session.fewLeft"), color: theme.colors.accentText)) : nil
        }
    }

    private var spokenLabel: String {
        var parts = [option.name, price]
        // Spoken in full: no abbreviation to read out.
        if !option.days.isEmpty {
            parts.append(option.days.map { EventTime.dayLabel($0, locale: t.locale, year: event.ticketYear(at: now)) }.formatted(.list(type: .and).locale(t.locale)))
        }
        switch option.closed {
        case .soldOut: parts.append(t("app.tickets.soldOut"))
        case .inCheckout: parts.append(t("app.tickets.inCheckout"))
        case .ended: parts.append(t("app.sale.ended"))
        case .opens(let at?): parts.append(t("app.session.onSale", ("date", EventTime.when(at, nil, timeZone: timeZone, locale: t.locale, year: event.ticketYear(at: now)))))
        case .opens(nil): parts.append(t("app.tickets.comingSoon"))
        case .unavailable: break
        case nil: if option.fewLeft { parts.append(t("app.session.fewLeft")) }
        }
        return parts.joined(separator: ", ")
    }

    private var stepperRow: some View {
        VStack(spacing: 0) {
            Rectangle().fill(theme.colors.border.opacity(0.7)).frame(height: 1)
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(money(option.price * quantity)).font(theme.font(.subheadline, .semibold)).monospacedDigit()
                        .foregroundStyle(theme.colors.text)
                        .contentTransition(.numericText())
                    if let limit = limitText {
                        Text(limit).font(theme.font(.caption)).foregroundStyle(theme.colors.muted)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                SaleStepper(name: option.name, quantity: quantity, canAdd: quantity < option.max,
                            idPrefix: "sale.type.\(option.id)") { step($0) }
            }
            .padding(.horizontal, theme.cardPadding)
            .padding(.vertical, 10)
        }
    }

    /// The type's limits, when one matters now.
    private var limitText: String? {
        if quantity >= option.max { return t("app.sale.max", ("count", String(option.max))) }
        if option.min > 1 { return t("app.sale.min", ("count", String(option.min))) }
        return nil
    }

    private func step(_ by: Int) {
        guard option.closed == nil else { return }
        quantity = SaleRules.step(quantity, by: by, min: option.min, max: option.max)
    }
}

/// − quantity +, each button at least 44 points and growing with the text size, named for the type.
struct SaleStepper: View {
    let name: String
    let quantity: Int
    let canAdd: Bool
    let idPrefix: String
    let step: (Int) -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @ScaledMetric(relativeTo: .title3) private var circle: CGFloat = 36
    @ScaledMetric(relativeTo: .title3) private var glyph: CGFloat = 15

    var body: some View {
        HStack(spacing: 4) {
            button("minus", by: -1, enabled: quantity > 0, label: t("app.sale.less", ("name", name)), id: "\(idPrefix).minus")
            Text(quantity, format: .number)
                .font(theme.font(.title3, .bold)).monospacedDigit()
                .foregroundStyle(theme.colors.text)
                .contentTransition(.numericText())
                .frame(minWidth: 32)
                .accessibilityLabel(t.plural("app.sale.count", quantity))
                .accessibilityIdentifier("\(idPrefix).count")
            button("plus", by: 1, enabled: canAdd, label: t("app.sale.more", ("name", name)), id: "\(idPrefix).plus")
        }
        .animation(theme.animation(.snappy(duration: 0.2)), value: quantity)
    }

    private func button(_ icon: String, by: Int, enabled: Bool, label: String, id: String) -> some View {
        Button { step(by) } label: {
            Image(systemName: icon)
                .font(.system(size: glyph, weight: .bold))
                .foregroundStyle(by > 0 ? theme.colors.onPrimary : theme.colors.primaryText)
                .frame(width: circle, height: circle)
                .background {
                    if by > 0 { Circle().fill(theme.colors.primary) } else { Circle().strokeBorder(theme.colors.primaryIcon, lineWidth: 1.5) }
                }
                .frame(width: max(44, circle + 8), height: max(44, circle + 8))
                .contentShape(.rect)
        }
        .buttonStyle(PressableStyle())
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.35)
        .accessibilityLabel(label)
        .accessibilityIdentifier(id)
    }
}

/// The bar under a choice: how many tickets and what they cost, Clear, and Continue. Offline it
/// says the checkout needs a connection, and Continue waits for one.
///
/// Ids: `sale.bar`, `sale.total`, `sale.clear`, `sale.buy`.
struct SaleBar: View {
    let count: Int
    let amount: Int
    let offline: Bool
    let onClear: () -> Void
    let onContinue: () -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.event) private var event

    var body: some View {
        let total = TicketMoney.format(minor: amount, currency: event.ticketsCurrency, locale: t.locale, free: t("app.tickets.free"))
        SaleBarChrome(id: "sale.bar") {
            VStack(alignment: .leading, spacing: 8) {
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .center, spacing: 16) {
                        summary(total).frame(maxWidth: .infinity, alignment: .leading)
                        continueButton.fixedSize()
                    }
                    // Larger text: the button under the total, the bar's width.
                    VStack(alignment: .leading, spacing: 10) {
                        summary(total)
                        continueButton
                    }
                }
                Text(offline ? t("app.sale.offline") : t("app.sale.code"))
                    .font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
                    .fixedSize(horizontal: false, vertical: true)
                if event.ticketsTest { TestModeNote() }
            }
        }
        .animation(theme.animation(.snappy(duration: 0.25)), value: count)
    }

    /// "2 tickets · Clear" over the total.
    private func summary(_ total: String) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(t.plural("app.sale.count", count)).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                    .contentTransition(.numericText())
                    .accessibilityLabel("\(t.plural("app.sale.count", count)), \(t("app.sale.total", ("amount", total)))")
                    .accessibilityIdentifier("sale.total")
                Text(verbatim: "·").font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).accessibilityHidden(true)
                Button(action: onClear) {
                    Text(t("app.sale.clear")).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.primaryText)
                        .lineLimit(1)
                        // A 44-point target around the word, without moving it.
                        .padding(12).contentShape(.rect).padding(-12)
                }
                .buttonStyle(PressableStyle())
                .accessibilityIdentifier("sale.clear")
            }
            Text(total).font(theme.font(.title3, .bold)).monospacedDigit().foregroundStyle(theme.colors.text)
                .contentTransition(.numericText())
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .contain)
    }

    private var continueButton: some View {
        Button(action: onContinue) {
            Text(t("app.sale.continue"))
                .font(theme.font(.headline))
                .lineLimit(1)
                .foregroundStyle(offline ? theme.colors.muted : theme.colors.onPrimary)
                .padding(.horizontal, 28)
                .frame(maxWidth: .infinity, minHeight: 50)
                .background(offline ? theme.colors.muted.opacity(0.14) : theme.colors.primary, in: .capsule)
        }
        .buttonStyle(PressableStyle())
        .disabled(offline)
        .accessibilityIdentifier("sale.buy")
    }
}

/// The bar's ground: a hairline over the bar material in the app's ground, its content inset.
private struct SaleBarChrome<Content: View>: View {
    var id = ""
    @ViewBuilder var content: Content
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        VStack(spacing: 0) {
            Rectangle().fill(theme.colors.border.opacity(0.7)).frame(height: 1)
            content
                .padding(.horizontal, 20)
                .padding(.top, 12)
                .padding(.bottom, 8)
        }
        .background(theme.colors.background.opacity(0.94))
        .background(.bar)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(id)
    }
}

/// What the bar becomes for a few seconds after Clear: "Selection cleared" and Undo, which puts
/// the choice back. Id: `sale.undo`.
struct SaleUndoBar: View {
    let undo: () -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        SaleBarChrome {
            HStack(spacing: 16) {
                Text(t("app.sale.cleared")).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button(action: undo) {
                    Text(t("app.sale.undo")).font(theme.font(.headline)).foregroundStyle(theme.colors.primaryText)
                        .padding(.horizontal, 12)
                        .frame(minHeight: 44)
                        .contentShape(.rect)
                }
                .buttonStyle(PressableStyle())
                .padding(.trailing, -12)
                .accessibilityIdentifier("sale.undo")
            }
            .padding(.bottom, 4)
        }
    }
}

/// The bar of a choice, wherever it is made: shown while something is chosen; after Clear, the
/// undo bar for five seconds (ten with VoiceOver on), then nothing.
struct ChoiceBar: View {
    @Binding var choice: [String: Int]
    let options: [SaleOption]
    /// Continue, with the lines of the choice that hold.
    let onContinue: ([(ticketTypeId: String, quantity: Int)]) -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.isOffline) private var offline
    /// The choice Clear dropped, while Undo can bring it back.
    @State private var cleared: [String: Int]?

    var body: some View {
        let total = SaleRules.total(choice, options: options)
        ZStack(alignment: .bottom) {
            if total.count > 0 {
                SaleBar(count: total.count, amount: total.amount, offline: offline, onClear: clear) {
                    onContinue(SaleRules.lines(choice, options: options).map { ($0.option.id, $0.quantity) })
                }
                .transition(.move(edge: .bottom).combined(with: .opacity))
            } else if let cleared {
                SaleUndoBar {
                    choice = cleared
                    self.cleared = nil
                }
                .transition(.opacity)
                .task {
                    try? await Task.sleep(for: .seconds(UIAccessibility.isVoiceOverRunning ? 10 : 5))
                    self.cleared = nil
                }
            }
        }
        .animation(theme.animation(.snappy(duration: 0.25)), value: total.count > 0)
        .animation(theme.animation(.easeOut(duration: 0.2)), value: cleared == nil)
        .sensoryFeedback(.impact(weight: .medium), trigger: cleared != nil) { _, new in new }
        // Chosen again by hand: the dropped choice is not offered back.
        .onChange(of: total.count > 0) { _, chosen in if chosen { cleared = nil } }
    }

    private func clear() {
        cleared = choice
        choice = [:]
        AccessibilityNotification.Announcement(t("app.sale.cleared")).post()
    }
}

/// The bar of the `sale` block's choice, under the screen that shows the block (`ScreenView`).
struct PassSaleBar: View {
    @Environment(\.ticketSale) private var sale
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.actions) private var actions

    var body: some View {
        if let sale {
            ChoiceBar(choice: Binding(get: { sale.passChoice }, set: { sale.passChoice = $0 }),
                      options: sale.passOptions(at: now)) { lines in
                if let url = Checkout.url(event.ticketsUrl, lines: lines) { actions.browse(url) }
            }
        }
    }
}

/// A session's sheet: its public types and their prices for it (the checkout's catalog), each to
/// choose as the `sale` block's are, and the same bar. A session with one type still shows it:
/// the quantity matters. When every type that can be chosen has few left (they share the
/// session's seats), it says so once, under the time and place, not on each card. The choice is
/// kept for the session while the app runs: closing the sheet keeps it, Clear drops it. When the
/// prices cannot be read (offline, the server failing), it says so, with a way to try again.
///
/// Ids: `session.sale.sheet`, and the `sale.*` ids of the block.
struct SessionSaleSheet: View {
    let session: SessionUpsert
    /// Continue, with the checkout's address.
    let open: (URL) -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    @Environment(\.ticketSale) private var sale
    @Environment(\.isOffline) private var offline
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.content) private var content
    @Environment(\.dismiss) private var dismiss
    @State private var prices: [SessionPrice]?
    @State private var failed = false
    @State private var choice: [String: Int]

    /// `prices` and `choice` as already known (golden images); read, and the session's kept
    /// choice, otherwise.
    init(session: SessionUpsert, prices: [SessionPrice]? = nil, choice: [String: Int] = [:], open: @escaping (URL) -> Void) {
        self.session = session
        self.open = open
        _prices = State(initialValue: prices)
        _choice = State(initialValue: choice)
    }

    var body: some View {
        let options = prices.map { sale?.sessionOptions(session.id, prices: $0, at: now) ?? [] } ?? []
        let open = options.filter { $0.closed == nil }
        // Few left of every type: the session's seats, said once.
        let fewLeft = options.count > 1 && !open.isEmpty && open.allSatisfy(\.fewLeft)
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .top, spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(session.title).font(theme.font(.title2, .bold)).foregroundStyle(theme.colors.text)
                            .accessibilityAddTraits(.isHeader)
                        if let when = whenText {
                            Text(when).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                        }
                        if fewLeft {
                            Badge(text: t("app.session.fewLeft"), color: theme.colors.accentText).padding(.top, 4)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Button { dismiss() } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundStyle(theme.colors.muted)
                            .frame(width: 30, height: 30)
                            .background(theme.colors.subtleFill, in: .circle)
                            .frame(width: 44, height: 44)
                            .contentShape(.rect)
                    }
                    .buttonStyle(PressableStyle())
                    .padding(.top, -6)
                    .padding(.trailing, -8)
                    .accessibilityLabel(t("app.sale.close"))
                    .accessibilityIdentifier("session.sale.close")
                }
                .padding(.bottom, 4)
                if prices == nil && !failed {
                    ProgressView().frame(maxWidth: .infinity).padding(.vertical, 32)
                } else if failed || options.isEmpty {
                    failure
                } else {
                    ForEach(options) { option in
                        SaleTypeCard(option: fewLeft ? option.sayingNoFewLeft : option, quantity: Binding(get: { choice[option.id] ?? 0 }, set: { choice[option.id] = $0 > 0 ? $0 : nil }))
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 24)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .background(theme.colors.background.ignoresSafeArea())
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ChoiceBar(choice: $choice, options: options) { lines in
                if let url = Checkout.url(event.ticketsUrl, session: session.id, lines: lines) { self.open(url) }
            }
        }
        .tint(theme.colors.primaryText)
        .accessibilityIdentifier("session.sale.sheet")
        .onAppear {
            if choice.isEmpty, let kept = sale?.sessionChoices[session.id] { choice = kept }
        }
        .onChange(of: choice) { _, now in sale?.sessionChoices[session.id] = now.isEmpty ? nil : now }
        .task { await load() }
    }

    private var whenText: String? {
        guard let start = EventTime.parse(session.startsAt) else { return nil }
        let place = session.placeId.flatMap { content.places[$0]?.name }
        return [EventTime.when(start, nil, timeZone: timeZone, locale: t.locale, year: event.ticketYear(at: now)), place].compactMap { $0 }.joined(separator: " · ")
    }

    private var failure: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(t(offline ? "app.sale.session.offline" : "app.sale.session.failed"))
                .font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
            Button { Task { await load() } } label: { ActionLabel(title: t("app.retry"), secondary: true) }
                .buttonStyle(PressableStyle())
        }
        .padding(.vertical, 8)
    }

    private func load() async {
        failed = false
        async let states: Void = sale?.refreshAvailability(eventId: event.id) ?? ()
        let read = await sale?.sessionPrices(session.id, eventId: event.id, ticketsUrl: event.ticketsUrl, locale: t.locale.language.languageCode?.identifier ?? "en")
        _ = await states
        if let read { prices = read } else if prices == nil { failed = true }
    }
}

private extension SaleOption {
    /// The option with its "few left" said elsewhere (once, for the session).
    var sayingNoFewLeft: SaleOption {
        var o = self
        o.fewLeft = false
        return o
    }
}
