import Foundation
import Observation
import OpenodeonCore

/// What the app shows of the event's own sale (J3, J5): the public ticket types of the
/// `ticket-types` feed and the states of the moment from `GET /v1/events/{id}/availability`.
///
/// The types are the store's: a `sale` block makes the core's feed plan name `ticket-types`, and
/// the store lists the feed whole (`allItems`). The states are kept in the store's settings, with
/// when they were read: offline they show as last known, never as current.
@MainActor
@Observable
final class TicketSale {
    /// The edition's types as the feed serves them (published, not hidden), by `position`.
    private(set) var types: [TicketTypeUpsert] = []
    private(set) var availability: EventAvailability?
    /// When `availability` was read.
    private(set) var checkedAt: Date?
    /// `availability` is this launch's answer from the server, not a kept one.
    private(set) var fresh = false
    /// The passes and day tickets chosen in the `sale` block: a quantity per type id. Kept while
    /// the app runs, until the bar's Clear, and emptied once a checkout the app opened is paid
    /// and its tickets are on this phone.
    var passChoice: [String: Int] = [:]
    /// What was chosen in a session's sheet, by session id, kept as `passChoice` is: closing the
    /// sheet keeps it, the bar's Clear drops it.
    var sessionChoices: [String: [String: Int]] = [:]

    /// A checkout the app opened was paid: every choice starts again empty.
    func choicesBought() {
        passChoice = [:]
        sessionChoices = [:]
    }

    @ObservationIgnored private let store: ContentStore?
    @ObservationIgnored private let devices: DeviceClient?
    @ObservationIgnored private let now: @Sendable () -> Date
    @ObservationIgnored private var reading = false

    nonisolated static let availabilityKey = "odeon.tickets.availability"
    /// The endpoint is kept 20 seconds by the server: no sooner than that.
    nonisolated static let availabilityTTL: TimeInterval = 20

    init(store: ContentStore?, devices: DeviceClient?, now: @escaping @Sendable () -> Date = { Date() }) {
        self.store = store
        self.devices = devices
        self.now = now
    }

    /// Fixed content, for previews and golden images.
    init(types: [TicketTypeUpsert], availability: EventAvailability?, checkedAt: Date?, fresh: Bool) {
        store = nil
        devices = nil
        now = { Date() }
        self.types = types.sorted { $0.position < $1.position }
        self.availability = availability
        self.checkedAt = checkedAt
        self.fresh = fresh
    }

    /// The stored types of `locale` and the kept states.
    func load(locale: String) async {
        guard let store else { return }
        let (typesJSON, stateJSON) = (try? await store.run { s in
            (try s.allItems(locale: locale, collection: "ticket-types"), try s.setting(key: Self.availabilityKey))
        }) ?? (nil, nil)
        types = typesJSON.flatMap { try? JSONDecoder().decode([TicketTypeUpsert].self, from: Data($0.utf8)) }?
            .sorted { $0.position < $1.position } ?? []
        if !fresh, let stateJSON, let kept = try? JSONDecoder().decode(Kept.self, from: Data(stateJSON.utf8)) {
            availability = kept.availability
            checkedAt = Date(timeIntervalSince1970: kept.at)
        }
    }

    private struct Kept: Codable {
        var at: Double
        var availability: EventAvailability
    }

    /// The states of the moment, at most every 20 seconds; kept for when there is no answer.
    func refreshAvailability(eventId: String?) async {
        guard let devices, let eventId, !reading else { return }
        if fresh, let checkedAt, now().timeIntervalSince(checkedAt) < Self.availabilityTTL { return }
        reading = true
        defer { reading = false }
        guard let answer = try? await devices.availability(eventId: eventId) else { return }
        let at = now()
        availability = answer
        checkedAt = at
        fresh = true
        if let store, let data = try? JSONEncoder().encode(Kept(at: at.timeIntervalSince1970, availability: answer)) {
            let text = String(decoding: data, as: UTF8.self)
            _ = try? await store.run { try $0.setSetting(key: Self.availabilityKey, value: text) }
        }
    }

    /// The public pass and day admissions the `sale` style lists at `now`: not needing a code,
    /// whose sale has not ended, in their order. The feed's `saleUntil` is the server's end of the
    /// sale, at the latest when a day ticket's last day or the edition ends, so it needs no day
    /// rule of the app's, and holds offline.
    func saleTypes(at now: Date) -> [TicketTypeUpsert] {
        types.filter { t in
            guard t.kind == .admission, t.scope == .edition || t.scope == .days, t.requiresCode != true, t.status == .published else { return false }
            if let until = EventTime.parse(t.saleUntil), until <= now { return false }
            return true
        }
    }

    /// The public types `session` sells and their prices for it, from the checkout's catalog
    /// (`GET /v1/events/{id}/checkout`, on the event's API address, with the test key of Go's test
    /// checkout); nil when it could not be read. Their names are the store's `ticket-types`, which
    /// the feed plan names while the event sells.
    func sessionPrices(_ session: String, eventId: String?, ticketsUrl: String?, locale: String) async -> [SessionPrice]? {
        guard let devices, let eventId else { return nil }
        let testKey = ticketsUrl.flatMap { URLComponents(string: $0)?.queryItems?.first { $0.name == "test" }?.value }
        guard let catalog = try? await devices.checkout(eventId: eventId, locale: locale, testKey: testKey) else { return nil }
        return catalog.sessions[session] ?? []
    }

    /// A type's state of the moment (`soldOut`, `fewLeft`, `inCheckout`, …), when known.
    func state(type id: String) -> String? { availability?.ticketTypes[id] }

    /// A native session's state of the moment, when known.
    func state(session id: String) -> String? { availability?.sessions[id]?.availability }

    /// A type's state of the moment for a session, when known.
    func state(session id: String, type: String) -> String? { availability?.sessions[id]?.types?[type] }

    /// The `sale` block's choices: its passes and day tickets at `now`.
    func passOptions(at now: Date) -> [SaleOption] {
        saleTypes(at: now).map { t in
            SaleOption(type: t, price: t.price, state: state(type: t.id), now: now)
        }
    }

    /// A session's choices at `now`: the types its prices name, in the feed's order, each with its
    /// price for the session and its state of the moment for it.
    func sessionOptions(_ session: String, prices: [SessionPrice], at now: Date) -> [SaleOption] {
        let byId = Dictionary(prices.map { ($0.ticketTypeId, $0.price) }, uniquingKeysWith: { a, _ in a })
        return types.compactMap { t in
            byId[t.id].map { SaleOption(type: t, price: $0, state: state(session: session, type: t.id), now: now) }
        }
    }
}

/// A price of a type for a session, as the checkout's catalog gives it.
struct SessionPrice: Codable, Sendable, Equatable {
    var ticketTypeId: String
    var price: Int
}

/// What the app reads of the checkout's catalog: the sessions' prices.
struct CheckoutCatalog: Decodable, Sendable {
    var open: Bool
    var sessions: [String: [SessionPrice]]

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        open = (try? c.decode(Bool.self, forKey: .open)) ?? false
        sessions = (try? c.decodeIfPresent([String: [SessionPrice]].self, forKey: .sessions)) ?? [:]
    }

    private enum CodingKeys: String, CodingKey { case open, sessions }
}

/// A type the person can choose in the app (the `sale` block, a session's sheet), with what keeps
/// it from being chosen now.
struct SaleOption: Identifiable, Equatable {
    enum Closed: Equatable {
        case soldOut, inCheckout, ended
        /// Not on sale yet: from when, when known.
        case opens(Date?)
        /// A state this build does not know: never chosen, and nothing said about it.
        case unavailable
    }

    var id: String
    var name: String
    var description: String?
    /// The days a day ticket is valid on.
    var days: [String]
    /// Minor units of the snapshot's `ticketsCurrency`.
    var price: Int
    /// The fewest and the most per order.
    var min: Int
    var max: Int
    var fewLeft: Bool
    var closed: Closed?

    init(id: String, name: String, description: String? = nil, days: [String] = [], price: Int, min: Int = 1, max: Int = SaleRules.defaultMax,
         fewLeft: Bool = false, closed: Closed? = nil) {
        self.id = id
        self.name = name
        self.description = description
        self.days = days
        self.price = price
        self.min = Swift.max(1, min)
        self.max = Swift.max(1, max)
        self.fewLeft = fewLeft
        self.closed = closed
    }

    /// `type` at `price`, its state of the moment `state` (an availability state, when known). Only
    /// `onSale` and `fewLeft`, or no state, leave it free to choose.
    init(type t: TicketTypeUpsert, price: Int, state: String?, now: Date) {
        var closed: Closed?
        if let from = EventTime.parse(t.saleFrom), from > now { closed = .opens(from) }
        else if let until = EventTime.parse(t.saleUntil), until <= now { closed = .ended }
        else {
            switch state.map(SessionAvailability.init(rawValue:)) {
            case .onSale, .fewLeft, nil: break
            case .soldOut: closed = .soldOut
            case .inCheckout: closed = .inCheckout
            case .ended: closed = .ended
            case .comingSoon: closed = .opens(nil)
            case .unknown: closed = .unavailable
            }
        }
        self.init(id: t.id, name: t.name, description: t.description, days: t.scope == .days ? (t.days ?? []) : [], price: price,
                  min: t.minPerOrder ?? 1, max: t.maxPerOrder ?? SaleRules.defaultMax, fewLeft: state == "fewLeft", closed: closed)
    }
}

/// The rules of choosing tickets in the app, the checkout's own (`nextQuantity` of the website).
enum SaleRules {
    /// The most per order of a type that sets none, as the checkout offers.
    static let defaultMax = 10

    /// The quantity one step `by` (+1 or −1) leads to from `q`: up from 0 straight to `min`, down
    /// from `min` straight to 0, never above `max`.
    static func step(_ q: Int, by: Int, min: Int, max: Int) -> Int {
        let low = Swift.max(1, min)
        if by > 0 { return q < low ? Swift.min(low, max) : Swift.min(q + 1, max) }
        return q <= low ? 0 : q - 1
    }

    /// The lines of a choice that hold: chosen, of a type that can be chosen now, in `options`'
    /// order, each within its type's limits.
    static func lines(_ choice: [String: Int], options: [SaleOption]) -> [(option: SaleOption, quantity: Int)] {
        options.compactMap { o in
            guard o.closed == nil, let q = choice[o.id], q > 0 else { return nil }
            return (o, Swift.min(Swift.max(q, o.min), o.max))
        }
    }

    /// How many tickets and what they cost at the prices shown.
    static func total(_ choice: [String: Int], options: [SaleOption]) -> (count: Int, amount: Int) {
        lines(choice, options: options).reduce((0, 0)) { ($0.0 + $1.quantity, $0.1 + $1.quantity * $1.option.price) }
    }
}

/// The checkout's address the app opens in the in-app browser (CONTRACT.md, In the apps):
/// `{ticketsUrl}?source=app`, keeping the query `ticketsUrl` has (openodeon Go's test checkout,
/// `?test={key}`). With what the person chose: `session={id}` for a session's, then
/// `{ticketTypeId}={n}` per line and `hold=1`, so the checkout holds them on arrival. openodeon Go
/// says `source=go`, so the order page's "Save to the app" opens Go.
enum Checkout {
    #if ODEON_GO
    static let source = "go"
    #else
    static let source = "app"
    #endif

    static func url(_ ticketsUrl: String?, session: String? = nil, lines: [(ticketTypeId: String, quantity: Int)] = [],
                    source: String = Checkout.source) -> URL? {
        guard let ticketsUrl, var c = URLComponents(string: ticketsUrl),
              ["http", "https"].contains(c.scheme?.lowercased() ?? "") else { return nil }
        var items = c.queryItems ?? []
        if let session { items.append(URLQueryItem(name: "session", value: session)) }
        let chosen = lines.filter { $0.quantity > 0 }
        for line in chosen { items.append(URLQueryItem(name: line.ticketTypeId, value: String(line.quantity))) }
        if !chosen.isEmpty { items.append(URLQueryItem(name: "hold", value: "1")) }
        items.append(URLQueryItem(name: "source", value: source))
        c.queryItems = items
        return c.url
    }

    /// Whether `url` is the checkout of `ticketsUrl` as the app opens it: the same scheme, host,
    /// port and path, with `source=app` or `source=go`. Such an opening gets a claim code.
    static func isCheckout(_ url: URL, ticketsUrl: String?) -> Bool {
        guard let ticketsUrl, let base = URLComponents(string: ticketsUrl),
              let c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        let source = c.queryItems?.first { $0.name == "source" }?.value
        return c.scheme?.lowercased() == base.scheme?.lowercased() && c.host?.lowercased() == base.host?.lowercased()
            && c.port == base.port && c.path == base.path && (source == "app" || source == "go")
    }
}
