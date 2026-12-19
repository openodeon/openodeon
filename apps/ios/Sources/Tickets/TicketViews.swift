import SwiftUI

extension EnvironmentValues {
    /// The install's claimed tickets; nil where there are none to have (openodeon Go, tests).
    @Entry var wallet: TicketWallet? = nil
    /// The event's own sale: its ticket types and states of the moment.
    @Entry var ticketSale: TicketSale? = nil
}

// MARK: My tickets

/// My tickets (G3): what is coming, by time; the passes and day tickets; then what is over or
/// cancelled, dimmed, its state in words. Shows what this phone saved, with or without a
/// connection, and brings it up to date on a pull.
struct MyTicketsView: View {
    @Environment(\.wallet) private var wallet
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.now) private var now
    @Environment(\.event) private var event
    @Environment(\.actions) private var actions
    /// The sheet that finds tickets by email, with the address it starts with.
    @State private var findingEmail: EmailStart?

    struct EmailStart: Identifiable {
        var email: String?
        var id: String { email ?? "" }
    }

    var body: some View {
        let groups = TicketGroups(wallet?.tickets ?? [], now: now)
        ScrollView {
            VStack(alignment: .leading, spacing: theme.spacing(24)) {
                if let wallet, wallet.notice != nil || wallet.pendingCount > 0 || wallet.offline {
                    TicketNotices(wallet: wallet)
                }
                if groups.isEmpty {
                    if let wallet, wallet.offersEmail, wallet.emailLink == nil {
                        // Bought on the web or another phone: found by email first.
                        EmailTicketsLead { findingEmail = EmailStart() }
                        if let url = Checkout.url(event.ticketsUrl) {
                            Button { actions.browse(url) } label: { ActionLabel(title: t("app.tickets.buy"), secondary: true, opensPage: true) }
                                .buttonStyle(PressableStyle())
                                .padding(.horizontal, theme.margin + 8)
                                .padding(.top, -12)
                                .accessibilityIdentifier("sale.buy")
                        }
                    } else {
                        EmptyStateView(systemImage: "ticket", title: t("app.tickets.empty"), message: t("app.tickets.empty.hint")) {
                            if let url = Checkout.url(event.ticketsUrl) {
                                Button { actions.browse(url) } label: { ActionLabel(title: t("app.tickets.buy"), opensPage: true) }
                                    .buttonStyle(PressableStyle())
                                    .accessibilityIdentifier("sale.buy")
                            }
                        }
                        .padding(.top, 24)
                    }
                } else {
                    if !groups.upcoming.isEmpty || !groups.passes.isEmpty { NotificationsOffRow(message: t("app.push.off.tickets")) }
                    section(t("app.tickets.upcoming"), groups.upcoming)
                    section(t("app.tickets.passes"), groups.passes)
                    section(t("app.tickets.past"), groups.past)
                }
                if let wallet, wallet.emailLink != nil || wallet.emailLapsed || (!groups.isEmpty && wallet.offersEmail) {
                    EmailTicketsSection(wallet: wallet) { findingEmail = EmailStart(email: $0) }
                }
            }
            .padding(.top, 8)
            .padding(.bottom, 32)
            .readableWidth()
        }
        .scrollIndicators(.hidden)
        .groupedPage()
        // Not cancelled with the pull: the answer is kept whenever it comes.
        .refreshable { await Task { await wallet?.refresh() }.value }
        .task {
            await wallet?.load()
            await wallet?.readEmailOffer()
            await wallet?.refresh()
        }
        .leadingNavigationTitle(t("app.tickets.title"), color: theme.colors.text)
        .sheet(item: $findingEmail) { start in
            if let wallet { FindByEmailSheet(wallet: wallet, initialEmail: start.email).environment(\.odeonTheme, theme) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("tickets.list")
    }

    @ViewBuilder private func section(_ title: String, _ tickets: [DeviceTicket]) -> some View {
        if !tickets.isEmpty {
            RowGroup(header: title) {
                ForEach(tickets) { ticket in
                    Button { actions.navigate(.ticket(ticket.id)) } label: { TicketRow(ticket: ticket, passName: passName(ticket)) }
                        .buttonStyle(RowButtonStyle())
                        .accessibilityIdentifier("ticket.\(ticket.id)")
                }
            }
        }
    }

    private func passName(_ ticket: DeviceTicket) -> String? {
        ticket.bookedWith.flatMap { wallet?.ticket($0)?.name }
    }
}

/// What a claim came to, the links waiting for a connection and whether this is what the phone
/// saved: at the top of My tickets.
struct TicketNotices: View {
    let wallet: TicketWallet
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let notice = wallet.notice {
                let (text, icon, good) = Self.text(notice, t)
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: icon).foregroundStyle(good ? theme.colors.primaryIcon : theme.colors.muted).accessibilityHidden(true)
                    Text(text).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.text)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    Button { wallet.notice = nil } label: { Image(systemName: "xmark").font(.footnote.weight(.bold)) }
                        .foregroundStyle(theme.colors.muted)
                        .accessibilityLabel(t("app.tickets.claim.dismiss"))
                }
                .padding(14)
                .odeonCard()
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(good ? "tickets.claimed" : "tickets.notice")
            }
            if wallet.pendingCount > 0 && wallet.notice != .pending {
                line("clock.arrow.circlepath", t("app.tickets.claim.waiting"))
            }
            if wallet.offline {
                line("wifi.slash", t("app.tickets.offline"))
            }
        }
        .padding(.horizontal, theme.margin)
    }

    private func line(_ icon: String, _ text: String) -> some View {
        Label(text, systemImage: icon).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
    }

    static func text(_ notice: TicketWallet.Notice, _ t: Strings) -> (String, String, Bool) {
        switch notice {
        case .claimed(let n): (t.plural("app.tickets.claim.done", n), "checkmark.circle.fill", true)
        case .claimedUnpaid: (t("app.tickets.claim.unpaid"), "checkmark.circle.fill", true)
        case .pending: (t("app.tickets.claim.waiting"), "clock.arrow.circlepath", false)
        case .refused: (t("app.tickets.claim.notFound"), "exclamationmark.triangle", false)
        case .anonymized: (t("app.tickets.claim.anonymized"), "exclamationmark.triangle", false)
        case .badLink: (t("app.tickets.claim.invalid"), "exclamationmark.triangle", false)
        case .syncOff: (t("app.tickets.claim.paused"), "icloud.slash", false)
        case .emailFound(let n): (t.plural("app.tickets.email.found", n), "checkmark.circle.fill", true)
        case .emailNone: (t("app.tickets.email.none"), "envelope", true)
        }
    }
}

/// A ticket's row: its session (else its type), then the type, the time and the place, or a
/// pass's bookings left; a ticket that cannot be used is dimmed and says why.
struct TicketRow: View {
    let ticket: DeviceTicket
    var passName: String?
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.now) private var now
    @Environment(\.event) private var event
    @Environment(\.displayTimeZone) private var timeZone

    var body: some View {
        let state = TicketText.state(ticket, now: now, t)
        let usable = state == nil
        HStack(spacing: 12) {
            Image(systemName: ticket.pass != nil ? "ticket.fill" : "ticket")
                .font(.title3)
                .foregroundStyle(usable ? theme.colors.primaryIcon : theme.colors.muted)
                .frame(width: 28)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(ticket.session?.name ?? ticket.name)
                    .font(theme.font(.body, .semibold))
                    .foregroundStyle(theme.colors.text)
                    .strikethrough(ticket.state == "cancelled" || ticket.session?.cancelled == true)
                ForEach(TicketText.lines(ticket, passName: passName, timeZone: timeZone, year: event.ticketYear(at: now), t), id: \.self) {
                    Text($0).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                }
                HStack(spacing: 6) {
                    if let state { Badge(outlined: state) }
                    if ticket.test { Badge(text: t("app.tickets.test"), color: theme.colors.accentText).accessibilityIdentifier("tickets.test") }
                }
            }
            Spacer(minLength: 0)
            RowChevron()
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        .opacity(usable ? 1 : 0.55)
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

enum TicketText {
    /// Why a ticket cannot be used now, in words; nil when it can.
    static func state(_ ticket: DeviceTicket, now: Date, _ t: Strings) -> String? {
        switch ticket.state {
        case "cancelled": return t("app.tickets.state.cancelled")
        case "blocked": return t("app.tickets.state.blocked")
        default: break
        }
        if ticket.session?.cancelled == true { return t("app.tickets.state.sessionCancelled") }
        if ticket.isPast(at: now) { return t("app.tickets.state.over") }
        if ticket.secret == nil { return t("app.tickets.state.unpaid") }
        return nil
    }

    /// The lines under a ticket's title: its type (when the session names it), when and where,
    /// the pass that booked it, its holder, or a pass's bookings.
    static func lines(_ ticket: DeviceTicket, passName: String?, timeZone: TimeZone, year: Int?, _ t: Strings) -> [String] {
        var out: [String] = []
        if ticket.session?.name != nil { out.append(ticket.name) }
        if let start = ticket.startsAt {
            out.append([EventTime.when(start, ticket.endsAt, timeZone: timeZone, locale: t.locale, year: year), ticket.session?.placeName]
                .compactMap { $0 }.joined(separator: " · "))
        } else if let place = ticket.session?.placeName {
            out.append(place)
        }
        if let passName { out.append(t("app.tickets.bookedWith", ("pass", passName))) }
        if let pass = ticket.pass { out.append(uses(pass, t)) }
        if let holder = ticket.holderName { out.append(holder) }
        return out
    }

    static func uses(_ pass: DeviceTicket.Uses, _ t: Strings) -> String {
        if let max = pass.maxUses {
            return t.plural("app.tickets.pass.left", pass.usesLeft ?? Swift.max(0, max - pass.uses))
        }
        return t.plural("app.tickets.pass.booked", pass.uses)
    }

    /// Why a pass cannot book a session, or that it can.
    static func passState(_ entry: PassSessions.Entry, passName: String, timeZone: TimeZone, year: Int?, _ t: Strings) -> String {
        switch entry.state {
        case "bookable": return t("app.tickets.book.bookable")
        case "booked": return t("app.tickets.bookedWith", ("pass", passName))
        case "cancelled": return t("app.tickets.state.sessionCancelled")
        case "closed": return t("app.tickets.book.closed")
        case "notOpen":
            let date = EventTime.parse(entry.opensAt).map { EventTime.when($0, nil, timeZone: timeZone, locale: t.locale, year: year) }
            return t("app.tickets.book.notOpen", ("date", date ?? "…"))
        case "noUsesLeft": return t("app.tickets.book.noUsesLeft")
        case "overlaps":
            let c = entry.conflict
            guard let title = c?.title, let when = EventTime.parse(c?.startsAt).map({ EventTime.when($0, nil, timeZone: timeZone, locale: t.locale, year: year) }) else {
                return t("app.tickets.book.overlapsOther")
            }
            return t("app.tickets.book.overlaps", ("title", title), ("time", when))
        case "soldOut": return t("app.tickets.soldOut")
        default: return t("app.tickets.book.failed")
        }
    }

    /// A refused booking or removal, in words.
    static func failure(_ error: any Error, _ t: Strings) -> String {
        let failure = error as? TicketWallet.Failure ?? TicketWallet.classify(error)
        switch failure {
        case .offline: return t("app.tickets.book.offline")
        case .syncOff: return t("app.tickets.claim.paused")
        case .refused(let code):
            switch code {
            case "already_booked": return t("app.tickets.book.failed")
            case "booking_closed": return t("app.tickets.book.closed")
            case "booking_not_open": return t("app.tickets.book.closed")
            case "no_uses_left": return t("app.tickets.book.noUsesLeft")
            case "booking_overlap": return t("app.tickets.book.overlapsOther")
            case "sold_out": return t("app.tickets.soldOut")
            case "session_cancelled": return t("app.tickets.state.sessionCancelled")
            case "booking_checked_in": return t("app.tickets.book.checkedIn")
            default: return t("app.tickets.book.failed")
            }
        }
    }
}

// MARK: One ticket

/// A ticket with its QR code, drawn here from its secret at full brightness, on white whatever
/// the theme; what it is for, its holder and its order's code; share, remove, and a pass's
/// bookings. A ticket that cannot be used shows no code and says why.
struct TicketScreen: View {
    let ticketId: String
    @Environment(\.wallet) private var wallet
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.now) private var now
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.event) private var event
    @Environment(\.actions) private var actions
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var confirmRemove = false
    @State private var working = false
    @State private var failure: String?
    /// In golden images: no brightness to change.
    var raisesBrightness = true

    var body: some View {
        if let ticket = wallet?.ticket(ticketId) {
            content(ticket)
        } else {
            EmptyStateView(systemImage: "ticket", title: t("app.tickets.gone"))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(theme.colors.background.ignoresSafeArea())
        }
    }

    private func content(_ ticket: DeviceTicket) -> some View {
        let showsCode = ticket.isValid && ticket.secret != nil
        return ScrollView {
            VStack(alignment: .leading, spacing: theme.spacing(20)) {
                header(ticket)
                if showsCode, let secret = ticket.secret {
                    VStack(spacing: 12) {
                        TicketQRView(secret: secret)
                            .frame(maxWidth: 340)
                            .accessibilityElement(children: .ignore)
                            .accessibilityAddTraits(.isImage)
                            .accessibilityLabel(t("app.tickets.qr.description"))
                            .accessibilityIdentifier("ticket.qr")
                        if let code = ticket.orderCode {
                            Text(code).font(.title3.monospaced().weight(.semibold)).foregroundStyle(theme.colors.text)
                                .accessibilityLabel("\(t("app.tickets.order")) \(code)")
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, theme.margin)
                    .onAppear { if raisesBrightness { ScreenBrightness.shared.raise() } }
                    .onDisappear { if raisesBrightness { ScreenBrightness.shared.restore() } }
                } else {
                    notice(ticket.state == "cancelled" ? t("app.tickets.qr.cancelled") : ticket.state == "blocked" ? t("app.tickets.qr.blocked") : t("app.tickets.qr.unpaid"))
                }
                if ticket.session?.cancelled == true, ticket.isValid {
                    notice(t("app.tickets.sessionCancelled"))
                }
                details(ticket)
                if ticket.pass != nil { PassBookingsList(pass: ticket) }
                actionsGroup(ticket)
            }
            .padding(.top, 8)
            .padding(.bottom, 32)
            .readableWidth()
        }
        .scrollIndicators(.hidden)
        .background(theme.colors.background.ignoresSafeArea())
        .navigationTitle(ticket.session?.name ?? ticket.name)
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: scenePhase) { _, phase in
            guard raisesBrightness, showsCode else { return }
            if phase == .active { ScreenBrightness.shared.raise() } else { ScreenBrightness.shared.restore() }
        }
        .confirmationDialog(t("app.tickets.remove.title"), isPresented: $confirmRemove, titleVisibility: .visible) {
            Button(t("app.tickets.remove.confirm"), role: .destructive) { remove(ticket) }
                .accessibilityIdentifier("ticket.remove.confirm")
            Button(t("app.tickets.remove.keep"), role: .cancel) {}
        } message: {
            Text(t("app.tickets.remove.body"))
        }
    }

    private func header(_ ticket: DeviceTicket) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if ticket.session?.name != nil {
                Text(ticket.name).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.primaryText)
            }
            Text(ticket.session?.name ?? ticket.name).font(theme.font(.title, .heavy)).foregroundStyle(theme.colors.text)
                .strikethrough(ticket.session?.cancelled == true)
                .accessibilityAddTraits(.isHeader)
            if let start = ticket.startsAt {
                Text(EventTime.when(start, ticket.endsAt, timeZone: timeZone, locale: t.locale, year: event.ticketYear(at: now), short: false))
                    .font(theme.font(.subheadline, .bold)).foregroundStyle(theme.colors.primaryText)
            }
            if let place = ticket.session?.placeName {
                Text(place).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
            }
            HStack(spacing: 6) {
                if let state = TicketText.state(ticket, now: now, t) { Badge(outlined: state) }
                if ticket.test { Badge(text: t("app.tickets.test"), color: theme.colors.accentText).accessibilityIdentifier("tickets.test") }
            }
        }
        .padding(.horizontal, theme.margin)
    }

    private func notice(_ text: String) -> some View {
        Label(text, systemImage: "exclamationmark.circle")
            .font(theme.font(.subheadline, .semibold))
            .foregroundStyle(theme.colors.text)
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .odeonCard()
            .padding(.horizontal, theme.margin)
    }

    private func details(_ ticket: DeviceTicket) -> some View {
        RowGroup {
            if let holder = ticket.holderName {
                GroupRow(t("app.tickets.holder")) { RowValue(holder) }
            }
            // With a code, the order's code is under it.
            if let code = ticket.orderCode, !(ticket.isValid && ticket.secret != nil) {
                GroupRow(t("app.tickets.order")) { RowValue(code) }
            }
            if let pass = ticket.pass {
                GroupRow(TicketText.uses(pass, t), systemImage: "ticket")
            }
            if let passId = ticket.bookedWith, let pass = wallet?.ticket(passId) {
                Button { actions.navigate(.ticket(passId)) } label: {
                    GroupRow(t("app.tickets.bookedWith", ("pass", pass.name))) { RowChevron() }
                }
                .buttonStyle(RowButtonStyle())
            }
        }
    }

    private func actionsGroup(_ ticket: DeviceTicket) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            RowGroup {
                if let share = ticket.shareUrl.flatMap(URL.init(string:)) {
                    ShareLink(item: share) {
                        GroupRow(t("app.tickets.share"), systemImage: "square.and.arrow.up") { EmptyView() }
                    }
                    .buttonStyle(RowButtonStyle())
                    .accessibilityIdentifier("ticket.share")
                    // The holder's name is changed on the ticket's own page, which its manage link opens.
                    if ticket.manages, ticket.personalized, ticket.isValid {
                        Button { actions.browse(share) } label: {
                            GroupRow(t("app.tickets.editName"), systemImage: "person.text.rectangle") { EmptyView() }
                        }
                        .buttonStyle(RowButtonStyle())
                        .accessibilityIdentifier("ticket.editName")
                    }
                }
                // A booking shows while its pass does: it is removed with it. A ticket an address
                // brought goes with the address (`409 order_from_email`).
                if ticket.bookedWith == nil && !ticket.byEmail {
                    Button { confirmRemove = true } label: {
                        GroupRow(t("app.tickets.remove"), systemImage: "trash", titleColor: .red) { EmptyView() }
                    }
                    .buttonStyle(RowButtonStyle())
                    .disabled(working)
                    .accessibilityIdentifier("ticket.remove")
                }
            }
            if ticket.byEmail && ticket.bookedWith == nil {
                Label(t("app.tickets.email.ticketNote"), systemImage: "envelope")
                    .font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.horizontal, theme.margin + 16)
                    .accessibilityIdentifier("ticket.byEmail")
            }
            if let failure {
                Text(failure).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted).padding(.horizontal, theme.margin + 16)
            }
        }
    }

    private func remove(_ ticket: DeviceTicket) {
        working = true
        Task {
            defer { working = false }
            do {
                try await wallet?.remove(ticket.id)
                dismiss()
            } catch {
                failure = t("app.tickets.remove.failed")
            }
        }
    }
}

/// A pass's bookings that are not cancelled, each a ticket of its own with its code, and a way
/// to cancel each while the pass is managed here.
struct PassBookingsList: View {
    let pass: DeviceTicket
    @Environment(\.wallet) private var wallet
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @State private var working: String?
    @State private var failure: String?

    var body: some View {
        let bookings = wallet?.bookings(of: pass.id) ?? []
        if !bookings.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                RowGroup(header: t("app.tickets.pass.bookings")) {
                    ForEach(bookings) { booking in
                        VStack(spacing: 0) {
                            Button { actions.navigate(.ticket(booking.id)) } label: { TicketRow(ticket: booking) }
                                .buttonStyle(RowButtonStyle())
                                .accessibilityIdentifier("ticket.\(booking.id)")
                            if pass.booksSessions {
                                Button(t("app.tickets.book.cancel"), role: .destructive) { cancel(booking) }
                                    .font(theme.font(.subheadline, .semibold))
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 56)
                                    .padding(.bottom, 12)
                                    .disabled(working != nil)
                                    .accessibilityIdentifier("booking.cancel.\(booking.id)")
                            }
                        }
                    }
                }
                if let failure {
                    Text(failure).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted).padding(.horizontal, theme.margin + 16)
                }
            }
        }
    }

    private func cancel(_ booking: DeviceTicket) {
        working = booking.id
        Task {
            defer { working = nil }
            do {
                try await wallet?.cancelBooking(passId: pass.id, bookingId: booking.id)
                failure = nil
            } catch {
                failure = TicketText.failure(error, t)
            }
        }
    }
}

// MARK: On a session's screen

/// On a session's screen: the install's tickets for it, and "Book with my pass" for each pass
/// claimed with `manage` that books it, with why it cannot when it cannot. Booking needs a
/// connection.
struct SessionTicketsSection: View {
    let sessionId: String
    @Environment(\.wallet) private var wallet
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.event) private var event
    @Environment(\.now) private var now
    /// Each pass that books this session, with its state for it.
    @State private var entries: [(pass: DeviceTicket, entry: PassSessions.Entry)] = []
    @State private var offline = false
    @State private var working = false
    @State private var picking = false
    @State private var failure: String?

    init(sessionId: String) {
        self.sessionId = sessionId
    }

    /// Fixed states, for golden images: nothing is asked of the server.
    init(sessionId: String, entries: [(pass: DeviceTicket, entry: PassSessions.Entry)], offline: Bool) {
        self.sessionId = sessionId
        _entries = State(initialValue: entries)
        _offline = State(initialValue: offline)
        loads = false
    }

    private var loads = true

    var body: some View {
        let mine = wallet?.tickets(session: sessionId) ?? []
        let passes = wallet?.bookingPasses ?? []
        // Nothing at all, not even the screen's spacing, without a ticket or a pass.
        if !mine.isEmpty || !passes.isEmpty {
            section(mine: mine, passes: passes)
        }
    }

    private func section(mine: [DeviceTicket], passes: [DeviceTicket]) -> some View {
        VStack(alignment: .leading, spacing: theme.spacing(16)) {
            if !mine.isEmpty {
                RowGroup(header: t("app.tickets.yours")) {
                    ForEach(mine) { ticket in
                        Button { actions.navigate(.ticket(ticket.id)) } label: {
                            TicketRow(ticket: ticket, passName: ticket.bookedWith.flatMap { wallet?.ticket($0)?.name })
                        }
                        .buttonStyle(RowButtonStyle())
                        .accessibilityIdentifier("session.ticket.\(ticket.id)")
                    }
                }
            }
            if !passes.isEmpty, offline || !entries.isEmpty {
                booking
            }
        }
        .task(id: passes.map(\.id) + mine.map(\.id)) { if loads { await load(fresh: false) } }
        .sheet(isPresented: $picking) { picker }
    }

    private var bookable: [(pass: DeviceTicket, entry: PassSessions.Entry)] { entries.filter { $0.entry.state == "bookable" } }

    @ViewBuilder private var booking: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(entries.filter { $0.entry.state == "booked" }, id: \.pass.id) { item in
                HStack {
                    Label(t("app.tickets.bookedWith", ("pass", item.pass.name)), systemImage: "checkmark.circle.fill")
                        .font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.text)
                    Spacer(minLength: 8)
                    if let bookingId = item.entry.bookingId {
                        Button(t("app.tickets.book.cancel"), role: .destructive) { cancel(item.pass, bookingId) }
                            .font(theme.font(.subheadline, .semibold))
                            .disabled(working)
                            .accessibilityIdentifier("booking.cancel.\(bookingId)")
                    }
                }
            }
            let open = entries.filter { $0.entry.state != "booked" }
            if offline || !open.isEmpty {
                Button { bookTapped() } label: { ActionLabel(title: t("app.tickets.book")) }
                    .buttonStyle(PressableStyle())
                    .disabled(offline || bookable.isEmpty || working)
                    .opacity(offline || bookable.isEmpty ? 0.5 : 1)
                    .accessibilityIdentifier("session.book")
                if offline {
                    Text(t("app.tickets.book.offline")).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
                } else if bookable.isEmpty {
                    ForEach(open, id: \.pass.id) { item in
                        Text(open.count > 1 ? "\(item.pass.name): \(TicketText.passState(item.entry, passName: item.pass.name, timeZone: timeZone, year: event.ticketYear(at: now), t))"
                             : TicketText.passState(item.entry, passName: item.pass.name, timeZone: timeZone, year: event.ticketYear(at: now), t))
                            .font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
                    }
                }
            }
            if let failure {
                Text(failure).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
            }
        }
        .padding(theme.cardPadding)
        .frame(maxWidth: .infinity, alignment: .leading)
        .odeonCard()
        .padding(.horizontal, theme.margin)
    }

    /// Several passes: the person picks one, each with whether it books this session.
    private var picker: some View {
        NavigationStack {
            ScrollView {
                RowGroup {
                    ForEach(entries.filter { $0.entry.state != "booked" }, id: \.pass.id) { item in
                        Button {
                            picking = false
                            book(item.pass)
                        } label: {
                            GroupRow(item.pass.name, subtitle: [item.pass.holderName, item.pass.pass.map { TicketText.uses($0, t) },
                                                                 TicketText.passState(item.entry, passName: item.pass.name, timeZone: timeZone, year: event.ticketYear(at: now), t)].compactMap { $0 }.joined(separator: " · ")) { EmptyView() }
                        }
                        .buttonStyle(RowButtonStyle())
                        .disabled(item.entry.state != "bookable")
                        .accessibilityIdentifier("session.book.pass.\(item.pass.id)")
                    }
                }
                .padding(.top, 8)
            }
            .groupedPage()
            .navigationTitle(t("app.tickets.book.pick"))
            .navigationBarTitleDisplayMode(.inline)
        }
        .presentationDetents([.medium, .large])
    }

    private func bookTapped() {
        if bookable.count == 1, entries.filter({ $0.entry.state != "booked" }).count == 1 {
            book(bookable[0].pass)
        } else {
            picking = true
        }
    }

    private func load(fresh: Bool) async {
        guard let wallet else { return }
        var out: [(pass: DeviceTicket, entry: PassSessions.Entry)] = []
        var noAnswer = false
        for pass in wallet.bookingPasses {
            do {
                if let entry = try await wallet.passSessions(pass.id, fresh: fresh).entry(session: sessionId) { out.append((pass, entry)) }
            } catch {
                if error == .offline { noAnswer = true }
            }
        }
        entries = out
        offline = noAnswer && out.isEmpty
    }

    private func book(_ pass: DeviceTicket) {
        working = true
        Task {
            defer { working = false }
            do {
                try await wallet?.book(passId: pass.id, sessionId: sessionId)
                failure = nil
            } catch {
                failure = TicketText.failure(error, t)
            }
            await load(fresh: true)
        }
    }

    private func cancel(_ pass: DeviceTicket, _ bookingId: String) {
        working = true
        Task {
            defer { working = false }
            do {
                try await wallet?.cancelBooking(passId: pass.id, bookingId: bookingId)
                failure = nil
            } catch {
                failure = TicketText.failure(error, t)
            }
            await load(fresh: true)
        }
    }
}

/// Where openodeon Go sells (`ticketsTest`): the checkout is the test checkout. Nothing is charged
/// and its tickets are test tickets, which check-in scans as `test`.
struct TestModeNote: View {
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: "testtube.2").foregroundStyle(theme.colors.accentText).accessibilityHidden(true)
            Text(t("app.tickets.testMode")).font(theme.font(.footnote)).foregroundStyle(theme.colors.text)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(10)
        .background(theme.colors.accentText.opacity(0.12), in: .rect(cornerRadius: theme.smallRadius, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("tickets.test")
    }
}

// MARK: Under More

/// The first group of More while the install can hold tickets (`AppModel.offersMyTickets`): My
/// tickets, with how many tickets are still to use, and under it, while one is usable today
/// (`TodayTickets`), what it is, when and where, and Show ticket, which opens its code. With
/// several today, the next by time; the others are in My tickets.
///
/// Ids: `more.tickets` (the row), `more.tickets.today` (Show ticket).
struct MoreTicketsGroup: View {
    /// The tickets usable today, the next first.
    let today: [DeviceTicket]
    /// How many tickets are still to use (coming, and the passes).
    let count: Int
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @Environment(\.displayTimeZone) private var timeZone

    var body: some View {
        RowGroup(dividerInset: RowIcon.dividerInset) {
            Button { actions.navigate(.tickets) } label: {
                GroupRow(t("app.tickets.title"), systemImage: "ticket") {
                    HStack(spacing: 8) {
                        if count > 0 {
                            Text(count, format: .number).font(theme.font(.body)).monospacedDigit().foregroundStyle(theme.colors.muted)
                        }
                        RowChevron()
                    }
                }
            }
            .buttonStyle(RowButtonStyle())
            .accessibilityIdentifier("more.tickets")
            if let ticket = today.first {
                VStack(alignment: .leading, spacing: 12) {
                    summary(ticket).frame(maxWidth: .infinity, alignment: .leading)
                    show(ticket)
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 16)
                .accessibilityElement(children: .contain)
            }
        }
    }

    private func summary(_ ticket: DeviceTicket) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(when(ticket)).font(theme.font(.footnote, .bold)).foregroundStyle(theme.colors.primaryText)
                .textCase(.uppercase)
            Text(ticket.session?.name ?? ticket.name).font(theme.font(.headline)).foregroundStyle(theme.colors.text)
                .fixedSize(horizontal: false, vertical: true)
            if ticket.session?.name != nil {
                Text(ticket.name).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// "Today · 21:00 · Main stage", or "Today · valid all day".
    private func when(_ ticket: DeviceTicket) -> String {
        var parts = [t("app.tickets.today")]
        if let start = ticket.startsAt {
            parts.append(EventTime.time(start, timeZone: timeZone, locale: t.locale))
            if let place = ticket.session?.placeName { parts.append(place) }
        } else {
            parts.append(t("app.tickets.allDay"))
        }
        return parts.joined(separator: " · ")
    }

    private func show(_ ticket: DeviceTicket) -> some View {
        Button { actions.navigate(.ticket(ticket.id)) } label: {
            Label(t("app.tickets.show"), systemImage: "qrcode")
                .font(theme.font(.subheadline, .bold))
                .foregroundStyle(theme.colors.onPrimary)
                .padding(.horizontal, 16)
                .frame(maxWidth: .infinity, minHeight: 44)
                .background(theme.colors.primary, in: .capsule)
        }
        .buttonStyle(PressableStyle())
        .accessibilityIdentifier("more.tickets.today")
    }
}
