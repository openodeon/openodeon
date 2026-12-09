import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden images of My tickets (G3): the list, a ticket with its code, a cancelled one, a pass
/// with its bookings, larger text; a session's buy button in its states (J3) and the tickets and
/// "Book with my pass" on its screen; choosing tickets: the `sale` block's cards in every state,
/// chosen with the stepper, the bar (offline, test mode), larger text, dark, and a session's sheet.
/// Pinned simulator as BlockGoldenTests.
@MainActor
final class TicketGoldenTests: XCTestCase {
    /// The middle of the fixture edition: the evening's session is coming, last night's is over.
    static let now = try! Date("2027-07-10T12:00:00Z", strategy: .iso8601)
    static let pass = "7a000000-0000-4000-8000-000000000001"
    static let evening = "7a000000-0000-4000-8000-000000000002"
    static let booking = "7a000000-0000-4000-8000-000000000003"
    static let past = "7a000000-0000-4000-8000-000000000004"
    static let cancelled = "7a000000-0000-4000-8000-000000000005"
    static let day = "7a000000-0000-4000-8000-000000000006"
    static let tomorrow = "7a000000-0000-4000-8000-000000000007"
    static let session = "5e550000-0000-4000-8000-0000000000aa"

    static func session(_ id: String, _ title: String, _ start: String, _ end: String, cancelled: Bool = false) -> [String: Any] {
        ["id": id, "title": title, "startsAt": start, "endsAt": end, "placeName": "Main stage", "cancelled": cancelled]
    }

    static func ticket(_ id: String, _ name: String, session: [String: Any]? = nil, state: String = "valid", extra: [String: Any] = [:]) -> [String: Any] {
        var t: [String: Any] = ["id": id, "ticketTypeId": "a1", "name": name, "state": state, "test": false, "price": 0,
                                "orderCode": "K7Q-4M2", "capability": "manage", "personalized": false,
                                "shareUrl": "https://fest.example/ticket/\(id).v.AbCdEfGhIjKlMnOpQrSt_-"]
        if state == "valid" { t["secret"] = "NCF:6ZK4N7$9C-F6:Q1QZ0X1JE2C3%M8W0O.L5HG10*SM6U7JBNVA3:\(id.suffix(4))" }
        if let session { t["session"] = session; t["sessionId"] = session["id"] }
        return t.merging(extra) { $1 }
    }

    static var answer: [[String: Any]] {
        [
            ticket(pass, "5 films", extra: ["pass": ["uses": 1, "maxUses": 5, "usesLeft": 4], "holderName": "Ana Ruiz", "personalized": true]),
            ticket(booking, "Adult", session: session(Self.session, "Opening film", "2027-07-10T19:00:00Z", "2027-07-10T21:00:00Z"),
                   extra: ["bookedWith": pass, "holderName": "Ana Ruiz"]),
            ticket(evening, "Adult", session: session("5e550000-0000-4000-8000-0000000000ab", "Night concert", "2027-07-10T20:30:00Z", "2027-07-10T22:30:00Z")),
            ticket(tomorrow, "Reduced", session: session("5e550000-0000-4000-8000-0000000000ac", "Silent disco", "2027-07-11T21:00:00Z", "2027-07-11T23:00:00Z")),
            ticket(day, "Day ticket Friday"),
            ticket(past, "Adult", session: session("5e550000-0000-4000-8000-0000000000ad", "Welcome party", "2027-07-09T19:00:00Z", "2027-07-09T22:00:00Z")),
            ticket(cancelled, "Adult", session: session("5e550000-0000-4000-8000-0000000000ae", "Late show", "2027-07-11T23:00:00Z", "2027-07-12T01:00:00Z"),
                   state: "cancelled"),
        ]
    }

    final class NoPending: PendingClaimStore, @unchecked Sendable {
        func load() -> [PendingClaim] { [] }
        func save(_ claims: [PendingClaim]) {}
        func loadCheckouts() -> [CheckoutClaim] { [] }
        func saveCheckouts(_ checkouts: [CheckoutClaim]) {}
    }

    func wallet() async throws -> TicketWallet {
        let dir = FileManager.default.temporaryDirectory.appending(path: "ticket-golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let store = try ContentStore.open(event: "e7e00000-0000-4000-8000-000000000001", in: dir)
        let json = String(decoding: try JSONSerialization.data(withJSONObject: ["tickets": Self.answer]), as: UTF8.self)
        _ = try store.store.replaceTickets(answer: json)
        let wallet = TicketWallet(store: store, devices: nil, pending: NoPending())
        await wallet.load()
        return wallet
    }

    struct Stage<V: View>: View {
        let wallet: TicketWallet
        var dark = false
        var typeSize: DynamicTypeSize = .large
        @ViewBuilder let view: () -> V

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            var theme = ThemeEngine.defaultTheme
            if dark { theme.colors = BlockGoldenTests.darkColors }
            return view()
                .environment(\.wallet, wallet)
                .environment(\.event, EventInfo(SnapshotEvent(id: "e1", perpetual: false, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"],
                                                              ticketsUrl: "https://fest.example/tickets", ticketsCurrency: "EUR", dayStartsAt: "06:00")))
                .environment(\.displayTimeZone, TimeZone(identifier: "Europe/Paris")!)
                .environment(\.now, TicketGoldenTests.now)
                .environment(\.liveClock, false)
                .environment(\.remoteMediaEnabled, false)
                .environment(\.strings, strings)
                .environment(\.locale, strings.locale)
                .environment(\.dynamicTypeSize, typeSize)
                .odeonTheme(theme)
        }
    }

    /// Every pixel within the perceptual precision: a word added or changed (the bar's Clear is
    /// about a tenth of a percent of an image) never passes as within tolerance.
    private func assertImage<V: View>(_ view: V, _ name: String, height: CGFloat? = nil, file: StaticString = #filePath, line: UInt = #line) {
        withSnapshotTesting(record: Golden.record) {
            if let height {
                assertSnapshot(of: view.frame(width: 393, height: height),
                               as: .image(precision: 1, perceptualPrecision: 0.98, layout: .fixed(width: 393, height: height), traits: UITraitCollection(displayScale: 1)),
                               named: name, file: file, testName: "tickets", line: line)
            } else {
                assertSnapshot(of: view.padding(.vertical, 16).frame(width: 393).fixedSize(horizontal: false, vertical: true),
                               as: .image(precision: 1, perceptualPrecision: 0.98, layout: .sizeThatFits, traits: UITraitCollection(displayScale: 1)),
                               named: name, file: file, testName: "tickets", line: line)
            }
        }
    }

    func testMyTickets() async throws {
        let wallet = try await wallet()
        for dark in [false, true] {
            assertImage(Stage(wallet: wallet, dark: dark) { NavigationStack { MyTicketsView() } }, "list-en-\(dark ? "dark" : "light")", height: 1100)
        }
    }

    func testATicket() async throws {
        let wallet = try await wallet()
        assertImage(Stage(wallet: wallet) { NavigationStack { TicketScreen(ticketId: Self.evening, raisesBrightness: false) } }, "ticket-en-light", height: 1000)
        assertImage(Stage(wallet: wallet, dark: true) { NavigationStack { TicketScreen(ticketId: Self.evening, raisesBrightness: false) } }, "ticket-en-dark", height: 1000)
        assertImage(Stage(wallet: wallet) { NavigationStack { TicketScreen(ticketId: Self.cancelled, raisesBrightness: false) } }, "cancelled-en-light", height: 760)
        assertImage(Stage(wallet: wallet) { NavigationStack { TicketScreen(ticketId: Self.pass, raisesBrightness: false) } }, "pass-en-light", height: 1200)
        assertImage(Stage(wallet: wallet, typeSize: .accessibility2) { NavigationStack { TicketScreen(ticketId: Self.evening, raisesBrightness: false) } },
                    "ticket-en-large", height: 1500)
    }

    /// A session sold here: on sale (few left), in checkouts, sold out, before its sale opens.
    func testTheSessionBuyButton() async throws {
        let wallet = try await wallet()
        func s(_ availability: SessionAvailability?, onSaleAt: String? = nil) -> SessionUpsert {
            SessionUpsert(id: Self.session, position: 0, status: .published, priceMin: 8, priceMax: 12, currency: "EUR",
                          availability: availability, onSaleAt: onSaleAt, schemaVersion: 1, title: "Opening film",
                          sellsNatively: true, updatedAt: "2027-07-01T00:00:00Z")
        }
        let cases: [(String, SessionUpsert)] = [
            ("buy-fewLeft", s(.fewLeft)), ("buy-inCheckout", s(.inCheckout)), ("buy-soldOut", s(.soldOut)),
            ("buy-comingSoon", s(.onSale, onSaleAt: "2027-07-11T08:00:00Z")),
        ]
        for (name, session) in cases {
            assertImage(Stage(wallet: wallet) { VStack(spacing: 16) { SessionTickets(session: session) } }, name)
        }
    }

    /// On a session's screen: the install's ticket for it (a booking), then a pass that books it,
    /// two passes to pick from, and without a connection.
    func testTheSessionTicketsAndBooking() async throws {
        let wallet = try await wallet()
        let pass = try XCTUnwrap(wallet.ticket(Self.pass))
        func entry(_ state: String, id: String = Self.session) throws -> PassSessions.Entry {
            try JSONDecoder().decode(PassSessions.Entry.self, from: JSONSerialization.data(withJSONObject: [
                "session": ["id": id, "title": "Opening film", "cancelled": false], "state": state,
                "bookingId": Self.booking,
                "conflict": ["bookingId": Self.booking, "sessionId": Self.session, "title": "Opening film", "startsAt": "2027-07-10T19:00:00Z"],
            ] as [String: Any]))
        }
        var second = pass
        second.id = "7a000000-0000-4000-8000-000000000009"
        second.name = "Festival pass"
        second.pass = .init(uses: 0, maxUses: nil, usesLeft: nil)
        let other = "5e550000-0000-4000-8000-0000000000ab"
        let cases: [(String, String, [(pass: DeviceTicket, entry: PassSessions.Entry)], Bool)] = [
            ("session-booked", Self.session, [(pass, try entry("booked"))], false),
            ("session-bookable", other, [(pass, try entry("bookable", id: other)), (second, try entry("overlaps", id: other))], false),
            ("session-overlaps", other, [(pass, try entry("overlaps", id: other))], false),
            ("session-offline", other, [], true),
        ]
        for (name, sessionId, entries, offline) in cases {
            assertImage(Stage(wallet: wallet) { SessionTicketsSection(sessionId: sessionId, entries: entries, offline: offline) }, name)
        }
    }
    /// Choosing tickets, a week before the fixture edition (`BlockGoldenTests.now`).
    struct SaleStage<V: View>: View {
        var sale: TicketSale = BlockGoldenTests.sale
        var dark = false
        var typeSize: DynamicTypeSize = .large
        var test = false
        var offline = false
        @ViewBuilder let view: () -> V

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            var theme = ThemeEngine.defaultTheme
            if dark { theme.colors = BlockGoldenTests.darkColors }
            var event = SnapshotEvent(id: "e1", perpetual: false, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"],
                                      ticketsUrl: "https://fest.example/tickets", ticketsCurrency: "EUR", dayStartsAt: "06:00")
            if test { event.ticketsTest = true }
            let tokens = ThemeEngine.tokens(for: theme, reduceMotion: false)
            return view()
                .background(tokens.colors.background)
                .environment(\.ticketSale, sale)
                .environment(\.isOffline, offline)
                .environment(\.event, EventInfo(event))
                .environment(\.displayTimeZone, TimeZone(identifier: "Europe/Paris")!)
                .environment(\.now, BlockGoldenTests.now)
                .environment(\.liveClock, false)
                .environment(\.remoteMediaEnabled, false)
                .environment(\.strings, strings)
                .environment(\.locale, strings.locale)
                .environment(\.dynamicTypeSize, typeSize)
                .odeonTheme(theme)
        }
    }

    /// The `sale` block's cards, one chosen with its stepper, in every state: few left, sold out,
    /// in checkouts, not on sale yet; and the bar of the choice.
    struct Cards: View {
        var choice: [String: Int] = ["71000000-0000-4000-8000-000000000001": 2, "71000000-0000-4000-8000-000000000002": 1]
        var bar = true
        @Environment(\.ticketSale) private var sale
        @Environment(\.isOffline) private var offline

        var body: some View {
            let options = sale?.passOptions(at: BlockGoldenTests.now) ?? []
            let total = SaleRules.total(choice, options: options)
            VStack(spacing: 0) {
                VStack(spacing: 12) {
                    ForEach(options) { SaleTypeCard(option: $0, quantity: .constant(choice[$0.id] ?? 0)) }
                }
                .padding(16)
                if bar { SaleBar(count: total.count, amount: total.amount, offline: offline, onClear: {}) {} }
            }
        }
    }

    func testChoosingTickets() {
        assertImage(SaleStage { Cards() }, "sale-light")
        assertImage(SaleStage(dark: true) { Cards() }, "sale-dark")
        assertImage(SaleStage(typeSize: .accessibility2) { Cards(choice: ["71000000-0000-4000-8000-000000000001": 4]) }, "sale-large")
        assertImage(SaleStage(test: true, offline: true) { Cards(choice: ["71000000-0000-4000-8000-000000000002": 1]) }, "sale-bar-offline-test")
    }

    /// A session's sheet: its types and their prices for it, one chosen, one sold out, the bar.
    func testASessionsSheet() throws {
        func type(_ id: String, _ name: String, price: Int, position: Int, description: String? = nil) -> TicketTypeUpsert {
            TicketTypeUpsert(id: id, name: name, description: description, kind: .admission, scope: .session, price: price, position: position,
                             status: .published, schemaVersion: 1, updatedAt: "2027-06-01T00:00:00Z")
        }
        let sale = TicketSale(types: [
            type("72000000-0000-4000-8000-000000000001", "Adult", price: 1_200, position: 0),
            type("72000000-0000-4000-8000-000000000002", "Reduced", price: 800, position: 1, description: "Students and over 65s, with proof at the door."),
            type("72000000-0000-4000-8000-000000000003", "Front row", price: 2_500, position: 2),
        ], availability: EventAvailability(open: true, sessions: [Self.session: .init(availability: "fewLeft", types: [
            "72000000-0000-4000-8000-000000000001": "fewLeft", "72000000-0000-4000-8000-000000000003": "soldOut",
        ])]), checkedAt: nil, fresh: true)
        let session = SessionUpsert(id: Self.session, startsAt: "2027-07-10T19:00:00Z", position: 0, status: .published, schemaVersion: 1,
                                    title: "Opening film", sellsNatively: true, updatedAt: "2027-07-01T00:00:00Z")
        let prices = [SessionPrice(ticketTypeId: "72000000-0000-4000-8000-000000000001", price: 1_200),
                      SessionPrice(ticketTypeId: "72000000-0000-4000-8000-000000000002", price: 800),
                      SessionPrice(ticketTypeId: "72000000-0000-4000-8000-000000000003", price: 2_500)]
        assertImage(SaleStage(sale: sale) { SessionSaleSheet(session: session, prices: prices, choice: ["72000000-0000-4000-8000-000000000001": 2]) { _ in } },
                    "session-sheet-light", height: 760)
        assertImage(SaleStage(sale: sale, dark: true) { SessionSaleSheet(session: session, prices: prices) { _ in } },
                    "session-sheet-dark", height: 760)
    }

    // MARK: A verified address

    static let byEmail = "7a000000-0000-4000-8000-00000000000e"

    /// The wallet with a ticket an address brought among its own.
    func emailWallet(_ tickets: [[String: Any]]? = nil) async throws -> TicketWallet {
        let dir = FileManager.default.temporaryDirectory.appending(path: "ticket-golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let store = try ContentStore.open(event: "e7e00000-0000-4000-8000-000000000001", in: dir)
        let all = tickets ?? (Self.answer + [Self.ticket(Self.byEmail, "Weekend pass", extra: ["byEmail": true, "orderCode": "W2N-8HT"])])
        let json = String(decoding: try JSONSerialization.data(withJSONObject: ["tickets": all]), as: UTF8.self)
        _ = try store.store.replaceTickets(answer: json)
        let wallet = TicketWallet(store: store, devices: nil, pending: NoPending())
        await wallet.load()
        return wallet
    }

    /// My tickets with nothing yet: finding tickets bought elsewhere by email leads.
    func testMyTicketsEmptyLeadsWithEmail() async throws {
        let wallet = try await emailWallet([])
        wallet.fix(emailLink: nil)
        assertImage(Stage(wallet: wallet) { NavigationStack { MyTicketsView() } }, "email-empty-light", height: 760)
        assertImage(Stage(wallet: wallet, dark: true) { NavigationStack { MyTicketsView() } }, "email-empty-dark", height: 760)
    }

    /// My tickets' part of the address: the entry, the address linked, and waiting to be confirmed again.
    func testTheAddressInMyTickets() async throws {
        let wallet = try await emailWallet()
        wallet.fix(emailLink: nil)
        assertImage(Stage(wallet: wallet) { EmailTicketsSection(wallet: wallet) { _ in } }, "email-entry")
        wallet.fix(emailLink: .init(email: "ana+fest@example.org", name: "Ana Ruiz", device: "d"))
        assertImage(Stage(wallet: wallet) { EmailTicketsSection(wallet: wallet) { _ in } }, "email-linked")
        assertImage(Stage(wallet: wallet, dark: true) { EmailTicketsSection(wallet: wallet) { _ in } }, "email-linked-dark")
        wallet.fix(emailLink: .init(email: "ana+fest@example.org", name: nil, device: "old"), lapsed: true)
        assertImage(Stage(wallet: wallet) { EmailTicketsSection(wallet: wallet) { _ in } }, "email-lapsed")
        // A ticket the address brought: no "Remove from this phone", and why.
        assertImage(Stage(wallet: wallet) { NavigationStack { TicketScreen(ticketId: Self.byEmail, raisesBrightness: false) } }, "email-ticket", height: 1000)
    }

    /// Finding tickets by email: the address, the code, a wrong code, larger text.
    func testFindingByEmail() async throws {
        let wallet = try await emailWallet([])
        assertImage(Stage(wallet: wallet) { FindByEmailSheet(wallet: wallet, initialEmail: "ana+fest@example.org", step: .address) }, "email-address-light", height: 760)
        assertImage(Stage(wallet: wallet, dark: true) { FindByEmailSheet(wallet: wallet, initialEmail: "ana+fest@example.org", step: .address) }, "email-address-dark", height: 760)
        assertImage(Stage(wallet: wallet) { FindByEmailSheet(wallet: wallet, initialEmail: "ana+fest@example.org", step: .code) }, "email-code", height: 760)
        assertImage(Stage(wallet: wallet) { FindByEmailSheet(wallet: wallet, initialEmail: "ana+fest@example.org", step: .code, failure: .codeInvalid) },
                    "email-code-wrong", height: 760)
        assertImage(Stage(wallet: wallet, typeSize: .accessibility2) {
            FindByEmailSheet(wallet: wallet, initialEmail: "ana+fest@example.org", step: .code, failure: .rateLimited(540))
        }, "email-code-large", height: 1300)
    }

    /// My tickets under More: with today's ticket (the next by time), without one, dark, larger text.
    func testMyTicketsUnderMore() async throws {
        let wallet = try await wallet()
        let evening = try XCTUnwrap(wallet.ticket(Self.evening)), booking = try XCTUnwrap(wallet.ticket(Self.booking))
        let day = try XCTUnwrap(wallet.ticket(Self.day))
        assertImage(Stage(wallet: wallet) { MoreTicketsGroup(today: [evening, day], count: 3) }, "more-tickets-today")
        assertImage(Stage(wallet: wallet) { MoreTicketsGroup(today: [], count: 2) }, "more-tickets")
        assertImage(Stage(wallet: wallet, dark: true) { MoreTicketsGroup(today: [day], count: 1) }, "more-tickets-dark")
        assertImage(Stage(wallet: wallet, typeSize: .accessibility2) { MoreTicketsGroup(today: [booking, evening], count: 2) }, "more-tickets-large")
    }
}
