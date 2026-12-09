import Foundation

/// A ticket the install claimed, as `GET /v1/devices/{id}/tickets` serves it (`DeviceTicket`,
/// CONTRACT.md, My tickets). The store keeps the server's JSON whole; this is what the screens
/// read of it. A field missing or of another shape falls back, so one odd ticket never hides the
/// others.
struct DeviceTicket: Decodable, Sendable, Equatable, Identifiable {
    struct Uses: Decodable, Sendable, Equatable {
        var uses: Int
        var maxUses: Int?
        var usesLeft: Int?
    }

    struct Session: Decodable, Sendable, Equatable {
        var id: String
        var label: String?
        var title: String?
        var startsAt: String?
        var endsAt: String?
        var placeId: String?
        var placeName: String?
        var cancelled: Bool

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            label = try? c.decodeIfPresent(String.self, forKey: .label)
            title = try? c.decodeIfPresent(String.self, forKey: .title)
            startsAt = try? c.decodeIfPresent(String.self, forKey: .startsAt)
            endsAt = try? c.decodeIfPresent(String.self, forKey: .endsAt)
            placeId = try? c.decodeIfPresent(String.self, forKey: .placeId)
            placeName = try? c.decodeIfPresent(String.self, forKey: .placeName)
            cancelled = (try? c.decodeIfPresent(Bool.self, forKey: .cancelled)) ?? false
        }

        private enum CodingKeys: String, CodingKey { case id, label, title, startsAt, endsAt, placeId, placeName, cancelled }

        /// What names it: its title, else its label.
        var name: String? { title ?? label }
    }

    var id: String
    var ticketTypeId: String
    var sessionId: String?
    var name: String
    var bookedWith: String?
    var pass: Uses?
    var holderName: String?
    /// `valid`, `cancelled` or `blocked`.
    var state: String
    var test: Bool
    var secret: String?
    var orderCode: String?
    /// `view` or `manage`.
    var capability: String
    var personalized: Bool
    var session: Session?
    var shareUrl: String?
    /// Brought by the install's verified address, not by a link: it leaves with the address, and is
    /// not removed alone (`409 order_from_email`).
    var byEmail: Bool

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        ticketTypeId = (try? c.decode(String.self, forKey: .ticketTypeId)) ?? ""
        session = try? c.decodeIfPresent(Session.self, forKey: .session)
        sessionId = (try? c.decodeIfPresent(String.self, forKey: .sessionId)) ?? session?.id
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        bookedWith = try? c.decodeIfPresent(String.self, forKey: .bookedWith)
        pass = try? c.decodeIfPresent(Uses.self, forKey: .pass)
        holderName = (try? c.decodeIfPresent(String.self, forKey: .holderName)).flatMap { $0?.isEmpty == false ? $0 : nil }
        state = (try? c.decode(String.self, forKey: .state)) ?? "valid"
        test = (try? c.decode(Bool.self, forKey: .test)) ?? false
        secret = (try? c.decodeIfPresent(String.self, forKey: .secret)).flatMap { $0?.isEmpty == false ? $0 : nil }
        orderCode = try? c.decodeIfPresent(String.self, forKey: .orderCode)
        capability = (try? c.decode(String.self, forKey: .capability)) ?? "view"
        personalized = (try? c.decode(Bool.self, forKey: .personalized)) ?? false
        shareUrl = try? c.decodeIfPresent(String.self, forKey: .shareUrl)
        byEmail = (try? c.decodeIfPresent(Bool.self, forKey: .byEmail)) ?? false
    }

    private enum CodingKeys: String, CodingKey {
        case id, ticketTypeId, sessionId, name, bookedWith, pass, holderName, state, test, secret, orderCode, capability, personalized, session, shareUrl, byEmail
    }

    var isValid: Bool { state == "valid" }
    var manages: Bool { capability == "manage" }
    /// A pass that books sessions through this install.
    var booksSessions: Bool { pass != nil && manages && isValid }
    var startsAt: Date? { EventTime.parse(session?.startsAt) }
    var endsAt: Date? { EventTime.parse(session?.endsAt) }

    /// Over by `now`: its session ended (else started more than a day ago).
    func isPast(at now: Date) -> Bool {
        if let end = endsAt { return end <= now }
        if let start = startsAt { return start.addingTimeInterval(24 * 3600) <= now }
        return false
    }

    /// Decodes each ticket of the store on its own: one that does not decode is left out.
    static func decode(_ rows: [String]) -> [DeviceTicket] {
        rows.compactMap { try? JSONDecoder().decode(DeviceTicket.self, from: Data($0.utf8)) }
    }
}

/// How My tickets groups the install's tickets: what is coming (session tickets by their time),
/// the passes and day tickets, then what is over or cancelled.
struct TicketGroups: Equatable, Sendable {
    var upcoming: [DeviceTicket] = []
    var passes: [DeviceTicket] = []
    var past: [DeviceTicket] = []

    /// How many are still to use: coming, and the passes.
    var current: Int { upcoming.count + passes.count }

    init(_ tickets: [DeviceTicket], now: Date) {
        for t in tickets {
            if !t.isValid || t.session?.cancelled == true || t.isPast(at: now) {
                past.append(t)
            } else if t.sessionId == nil {
                passes.append(t)
            } else {
                upcoming.append(t)
            }
        }
        // By start; a session without a start after those with one, in the server's order.
        let order = Dictionary(uniqueKeysWithValues: tickets.enumerated().map { ($1.id, $0) })
        upcoming.sort { a, b in
            switch (a.startsAt, b.startsAt) {
            case let (x?, y?) where x != y: x < y
            case (_?, nil): true
            case (nil, _?): false
            default: order[a.id, default: 0] < order[b.id, default: 0]
            }
        }
        past.sort { ($0.startsAt ?? .distantPast) > ($1.startsAt ?? .distantPast) }
    }

    var isEmpty: Bool { upcoming.isEmpty && passes.isEmpty && past.isEmpty }
}

/// `GET /v1/devices/{id}/tickets/{ticketId}/sessions`: the sessions a pass books, each with whether
/// it books it now (`PassSessions`).
struct PassSessions: Decodable, Sendable, Equatable {
    struct Conflict: Decodable, Sendable, Equatable {
        var bookingId: String
        var sessionId: String
        var title: String?
        var startsAt: String?
    }

    struct Entry: Decodable, Sendable, Equatable {
        var session: DeviceTicket.Session
        /// `bookable`, `booked`, `cancelled`, `closed`, `notOpen`, `noUsesLeft`, `overlaps` or `soldOut`.
        var state: String
        var bookingId: String?
        var conflict: Conflict?
        var opensAt: String?
        var closesAt: String?
    }

    var ticketId: String
    var uses: DeviceTicket.Uses
    var sessions: [Entry]

    func entry(session id: String) -> Entry? { sessions.first { $0.session.id == id } }
}

/// `GET /v1/events/{id}/availability` (`EventAvailability`): states of the moment, never counts.
struct EventAvailability: Codable, Sendable, Equatable {
    struct SessionState: Codable, Sendable, Equatable {
        var availability: String?
        var types: [String: String]?
    }

    var open: Bool
    var editionId: String?
    var sessions: [String: SessionState]
    var ticketTypes: [String: String]

    init(open: Bool, editionId: String? = nil, sessions: [String: SessionState] = [:], ticketTypes: [String: String] = [:]) {
        self.open = open
        self.editionId = editionId
        self.sessions = sessions
        self.ticketTypes = ticketTypes
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        open = (try? c.decode(Bool.self, forKey: .open)) ?? false
        editionId = try? c.decodeIfPresent(String.self, forKey: .editionId)
        sessions = (try? c.decodeIfPresent([String: SessionState].self, forKey: .sessions)) ?? [:]
        ticketTypes = (try? c.decodeIfPresent([String: String].self, forKey: .ticketTypes)) ?? [:]
    }

    private enum CodingKeys: String, CodingKey { case open, editionId, sessions, ticketTypes }
}

/// Prices of the ticketing in minor units of the snapshot's `ticketsCurrency`.
enum TicketMoney {
    /// The decimals of a currency (2 for EUR, 0 for JPY), as the locale data has them.
    static func exponent(_ currency: String) -> Int {
        let f = NumberFormatter()
        f.numberStyle = .currency
        f.currencyCode = currency
        return f.maximumFractionDigits
    }

    /// `€15`, `€34.50`, or `free` for 0. Without a currency, the amount as a number.
    static func format(minor: Int, currency: String?, locale: Locale, free: String) -> String {
        if minor == 0 { return free }
        let exp = currency.map(exponent) ?? 2
        let value = Decimal(minor) / pow(Decimal(10), exp)
        let whole = minor % Int(pow(10, Double(exp))) == 0
        if let currency {
            let style = Decimal.FormatStyle.Currency(code: currency, locale: locale)
            return value.formatted(whole ? style.precision(.fractionLength(0)) : style.precision(.fractionLength(exp)))
        }
        return value.formatted(.number.precision(.fractionLength(whole ? 0 : exp)).locale(locale))
    }
}

/// The install's tickets usable today, which the home's card shows: valid and paid, and
///
/// - a session's ticket (a pass's booking too) whose session starts on today's festival day and
///   has not ended;
/// - a `days` ticket that lists today;
/// - a pass (`edition` scope) while today is a day of the edition.
///
/// Today is the festival day of `now` (the event's `dayStartsAt` in its time zone). A ticket of a
/// type the store does not hold is left out. Sessions first, by start; then day tickets and passes.
enum TodayTickets {
    static func usable(_ tickets: [DeviceTicket], types: [TicketTypeUpsert], event: EventInfo, now: Date) -> [DeviceTicket] {
        let today = event.festivalDay(now)
        let byId = Dictionary(types.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        var sessions: [(DeviceTicket, Date)] = []
        var days: [DeviceTicket] = []
        for t in tickets where t.isValid && t.secret != nil && t.session?.cancelled != true {
            if t.sessionId != nil {
                guard let start = t.startsAt, event.festivalDay(start) == today else { continue }
                if let end = t.endsAt, end <= now { continue }
                sessions.append((t, start))
            } else if let type = byId[t.ticketTypeId] {
                switch type.scope {
                case .days where (type.days ?? []).contains(today): days.append(t)
                case .edition where inEdition(today, event): days.append(t)
                default: break
                }
            }
        }
        return sessions.sorted { $0.1 < $1.1 }.map(\.0) + days
    }

    /// Whether `day` is within the edition's dates; never for an edition without them.
    static func inEdition(_ day: String, _ event: EventInfo) -> Bool {
        guard let start = event.startsOn else { return false }
        return start <= day && day <= (event.endsOn ?? start)
    }
}
