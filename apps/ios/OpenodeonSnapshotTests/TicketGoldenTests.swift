import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden images of My tickets (G3): the list and a ticket with its code; and of choosing tickets:
/// the `sale` block's cards in every state, chosen with the stepper, and the bar. Pinned simulator
/// as BlockGoldenTests.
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
        @ViewBuilder let view: () -> V

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            view()
                .environment(\.wallet, wallet)
                .environment(\.event, EventInfo(SnapshotEvent(id: "e1", perpetual: false, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"],
                                                              ticketsUrl: "https://fest.example/tickets", ticketsCurrency: "EUR", dayStartsAt: "06:00")))
                .environment(\.displayTimeZone, TimeZone(identifier: "Europe/Paris")!)
                .environment(\.now, TicketGoldenTests.now)
                .environment(\.liveClock, false)
                .environment(\.remoteMediaEnabled, false)
                .environment(\.strings, strings)
                .environment(\.locale, strings.locale)
                .environment(\.dynamicTypeSize, .large)
                .odeonTheme(ThemeEngine.defaultTheme)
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
        assertImage(Stage(wallet: wallet) { NavigationStack { MyTicketsView() } }, "list-en-light", height: 1100)
    }

    func testATicket() async throws {
        let wallet = try await wallet()
        assertImage(Stage(wallet: wallet) { NavigationStack { TicketScreen(ticketId: Self.evening, raisesBrightness: false) } }, "ticket-en-light", height: 1000)
    }

    /// Choosing tickets, a week before the fixture edition (`BlockGoldenTests.now`).
    struct SaleStage<V: View>: View {
        @ViewBuilder let view: () -> V

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            let theme = ThemeEngine.defaultTheme
            let event = SnapshotEvent(id: "e1", perpetual: false, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"],
                                      ticketsUrl: "https://fest.example/tickets", ticketsCurrency: "EUR", dayStartsAt: "06:00")
            let tokens = ThemeEngine.tokens(for: theme, reduceMotion: false)
            return view()
                .background(tokens.colors.background)
                .environment(\.ticketSale, BlockGoldenTests.sale)
                .environment(\.isOffline, false)
                .environment(\.event, EventInfo(event))
                .environment(\.displayTimeZone, TimeZone(identifier: "Europe/Paris")!)
                .environment(\.now, BlockGoldenTests.now)
                .environment(\.liveClock, false)
                .environment(\.remoteMediaEnabled, false)
                .environment(\.strings, strings)
                .environment(\.locale, strings.locale)
                .environment(\.dynamicTypeSize, .large)
                .odeonTheme(theme)
        }
    }

    /// The `sale` block's cards, one chosen with its stepper, in every state: few left, sold out,
    /// in checkouts, not on sale yet; and the bar of the choice.
    struct Cards: View {
        let choice = ["71000000-0000-4000-8000-000000000001": 2, "71000000-0000-4000-8000-000000000002": 1]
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
                SaleBar(count: total.count, amount: total.amount, offline: offline, onClear: {}) {}
            }
        }
    }

    func testChoosingTickets() {
        assertImage(SaleStage { Cards() }, "sale-light")
    }
}
