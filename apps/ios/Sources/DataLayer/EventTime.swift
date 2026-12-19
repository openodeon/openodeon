import Foundation
import OpenodeonCore

/// The state a session is labelled with, by the message that names it.
enum SessionStatus: String, Sendable {
    case cancelled = "app.session.cancelled"
    case postponed = "app.session.postponed"
    case soldOut = "app.tickets.soldOut"
    case fewLeft = "app.session.fewLeft"
}

/// The event as blocks and screens see it: the snapshot's `event`, parsed.
struct EventInfo: Sendable, Equatable {
    /// Whether the event runs a year-round programme (a venue): its moment is always `open` and
    /// its edition has no dates.
    var perpetual: Bool
    var timeZoneId: String
    var timeZone: TimeZone
    /// Local `HH:MM` at which a festival day starts: a set at 01:00 belongs to the evening before.
    var dayStartsAt: String
    var startsOn: String?
    var endsOn: String?
    var name: String?
    /// What the event calls its activities, one and several ("Film", "Films"), when it names them.
    var activityName: String?
    var activityNamePlural: String?
    /// The name of a listed edition the event is seen in (`inEdition`); nil for the snapshot's.
    var editionName: String?
    var editionId: String?
    var defaultLocale: String
    var enabledLocales: [String]
    /// A venue's seasons by id: what a query's `seasonId` is resolved with.
    var seasons: [String: SnapshotSeason]
    var id: String
    /// The checkout's address while the event sells tickets itself, and the currency of its prices.
    var ticketsUrl: String?
    var ticketsCurrency: String?
    /// openodeon Go's draft: `ticketsUrl` is the test checkout, and these sessions sell in it
    /// whether or not sales are open.
    var ticketsTest: Bool
    var ticketsTestSessions: Set<String>

    init(_ e: SnapshotEvent) {
        id = e.id
        ticketsUrl = e.ticketsUrl.flatMap { $0.isEmpty ? nil : $0 }
        ticketsCurrency = e.ticketsCurrency
        ticketsTest = e.ticketsTest == true && ticketsUrl != nil
        ticketsTestSessions = ticketsTest ? Set(e.ticketsTestSessions ?? []) : []
        perpetual = e.perpetual
        timeZoneId = e.timeZone
        timeZone = TimeZone(identifier: e.timeZone) ?? .current
        dayStartsAt = e.dayStartsAt
        startsOn = e.startsOn
        endsOn = e.endsOn
        name = e.name
        activityName = e.activityName
        activityNamePlural = e.activityNamePlural
        editionId = e.editionId
        defaultLocale = e.defaultLocale
        enabledLocales = e.enabledLocales
        seasons = e.seasons ?? [:]
    }

    static let placeholder = EventInfo(SnapshotEvent(id: "", perpetual: false, timeZone: "UTC", defaultLocale: "en", enabledLocales: ["en"], dayStartsAt: "00:00"))

    /// The festival day (`YYYY-MM-DD`) of an instant, from the Rust core. An event the
    /// core cannot read gives the instant's UTC date.
    func festivalDay(_ instant: Date) -> String {
        do {
            return try OpenodeonCore.festivalDay(atMs: Int64((instant.timeIntervalSince1970 * 1000).rounded()), timeZone: timeZoneId, dayStartsAt: dayStartsAt)
        } catch {
            dataLog.error("festivalDay: \(String(describing: error), privacy: .public)")
            return String(EventTime.iso(instant).prefix(10))
        }
    }

    /// The year a day label leaves out (`EventTime.dayLabel`): a venue's programme runs from year
    /// to year, so its days name any other year than that of the festival day of `now`. Nil for
    /// a dated event, whose days never name their year.
    func labelYear(at now: Date) -> Int? {
        perpetual ? Int(festivalDay(now).prefix(4)) : nil
    }

    /// The year a ticket's date leaves out (`EventTime.when`, `shortDate`): this year on the
    /// event's clock, for every kind of event, as Android and the web ticket pages have it.
    func ticketYear(at now: Date) -> Int? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: timeZoneId) ?? .gmt
        return calendar.component(.year, from: now)
    }

    /// The festival day of a session: from its start, else its `day`.
    func festivalDay(of s: SessionUpsert) -> String? {
        if let start = EventTime.parse(s.startsAt) { return festivalDay(start) }
        return s.day
    }

    /// Where the event stands, as the home bar says it under an edition without a name: `Day 2 of 3`
    /// during an event of several days, else its dates. Nil for an event without dates (a venue).
    func status(moment: Moment, now: Date, strings t: Strings) -> String? {
        guard let startsOn, let start = EventTime.dayDate(startsOn) else { return nil }
        let end = endsOn.flatMap(EventTime.dayDate).flatMap { $0 > start ? $0 : nil } ?? start
        func number(from: Date, to: Date) -> Int { Int((to.timeIntervalSince(from) / 86400).rounded()) + 1 }
        let days = number(from: start, to: end)
        if moment == .during, days > 1, let today = EventTime.dayDate(festivalDay(now)).map({ number(from: start, to: $0) }), (1...days).contains(today) {
            return t("app.bar.day", ("day", today.formatted(.number.locale(t.locale))), ("days", days.formatted(.number.locale(t.locale))))
        }
        return EventTime.dayRange(start, end, locale: t.locale)
    }
}

/// Instants on the wire are RFC 3339 UTC; screens show them in the display time zone (venue time)
/// and the content locale.
enum EventTime {
    static func parse(_ s: String?) -> Date? {
        guard let s else { return nil }
        return (try? Date(s, strategy: .iso8601)) ?? (try? Date(s, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)))
    }

    static func iso(_ date: Date) -> String {
        date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: false))
    }

    /// `21:00`, or `9:00 PM` where the locale uses a 12-hour clock.
    static func time(_ date: Date, timeZone: TimeZone, locale: Locale) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .shortened, locale: locale)
        style.timeZone = timeZone
        return date.formatted(style)
    }

    /// `21:00 – 22:30`, `8:00 – 10:30 PM`; over midnight the two times without their dates.
    static func range(_ start: Date, _ end: Date?, timeZone: TimeZone, locale: Locale) -> String {
        guard let end, end > start else { return time(start, timeZone: timeZone, locale: locale) }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        guard calendar.isDate(start, inSameDayAs: end) else {
            return "\(time(start, timeZone: timeZone, locale: locale)) – \(time(end, timeZone: timeZone, locale: locale))"
        }
        var style = Date.IntervalFormatStyle(date: .omitted, time: .shortened, locale: locale)
        style.timeZone = timeZone
        return (start..<end).formatted(style)
    }

    /// A calendar day (`YYYY-MM-DD`) as a heading: `Friday 9 July`, and `Friday 9 July 2027` when
    /// its year is not `year` (`EventInfo.labelYear`; nil: never).
    static func dayLabel(_ day: String, locale: Locale, year: Int? = nil) -> String {
        guard let date = try? Date("\(day)T12:00:00Z", strategy: .iso8601) else { return day }
        var style = Date.FormatStyle(locale: locale).weekday(.wide).day().month(.wide)
        if let year, Int(day.prefix(4)) != year { style = style.year() }
        style.timeZone = .gmt
        return date.formatted(style)
    }

    /// A calendar day as a chip: `Fri 9`.
    static func shortDayLabel(_ day: String, locale: Locale) -> String {
        guard let date = try? Date("\(day)T12:00:00Z", strategy: .iso8601) else { return day }
        var style = Date.FormatStyle(locale: locale).weekday(.abbreviated).day()
        style.timeZone = .gmt
        return date.formatted(style)
    }

    /// A ticket's day and time, as Android and the web ticket pages write it: the date the event's
    /// clock shows, in the locale's order, with its year only when it is not `year`
    /// (`EventInfo.ticketYear`; nil: never). Short in a dense row (a sale card, a session's sheet,
    /// My tickets' rows, a booking): `Sat 10 Jul · 21:00 – 22:30`; in full where it has room (a
    /// ticket's screen): `Saturday 10 July, 21:00 – 22:30`.
    static func when(_ start: Date, _ end: Date?, timeZone: TimeZone, locale: Locale, year: Int? = nil, short: Bool = true) -> String {
        var style = short ? Date.FormatStyle(locale: locale).weekday(.abbreviated).day().month(.abbreviated)
            : Date.FormatStyle(locale: locale).weekday(.wide).day().month(.wide)
        style.timeZone = timeZone
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        if let year, calendar.component(.year, from: start) != year { style = style.year() }
        var from = time(start, timeZone: timeZone, locale: locale)
        if let end, end > start { from += " – \(time(end, timeZone: timeZone, locale: locale))" }
        return short ? "\(start.formatted(style)) · \(from)" : "\(start.formatted(style)), \(from)"
    }

    /// A ticket's day (`YYYY-MM-DD`) in a dense row: `Sat 10 Jul`, with its year when it is not
    /// `year` (as `when` writes it).
    static func shortDate(_ day: String, locale: Locale, year: Int?) -> String {
        guard let date = dayDate(day) else { return day }
        var style = Date.FormatStyle(locale: locale).weekday(.abbreviated).day().month(.abbreviated)
        if let year, Int(day.prefix(4)) != year { style = style.year() }
        style.timeZone = .gmt
        return date.formatted(style)
    }

    /// An article's date: `9 July 2027`.
    static func date(_ date: Date, timeZone: TimeZone, locale: Locale) -> String {
        var style = Date.FormatStyle(date: .long, time: .omitted, locale: locale)
        style.timeZone = timeZone
        return date.formatted(style)
    }

    static func minutes(_ s: SessionUpsert) -> Int {
        guard let a = parse(s.startsAt), let b = parse(s.endsAt), b > a else { return 0 }
        return Int(b.timeIntervalSince(a) / 60)
    }

    /// A session's length as the locale abbreviates it: `45 min`, `1 hr 15 min`, `6 h` (es), or nil
    /// without one.
    static func length(_ s: SessionUpsert, locale: Locale) -> String? {
        length(minutes: minutes(s), locale: locale)
    }

    static func length(minutes: Int, locale: Locale) -> String? {
        guard minutes > 0 else { return nil }
        return Duration.seconds(minutes * 60).formatted(.units(allowed: [.hours, .minutes], width: .condensedAbbreviated).locale(locale))
    }

    /// A session's length in words, for VoiceOver: `1 hour, 15 minutes`.
    static func spokenLength(_ s: SessionUpsert, locale: Locale) -> String? {
        let m = minutes(s)
        guard m > 0 else { return nil }
        return Duration.seconds(m * 60).formatted(.units(allowed: [.hours, .minutes], width: .wide).locale(locale))
    }

    /// Cancelled: it stays in the programme, marked as cancelled, and is never on.
    static func isCancelled(_ s: SessionUpsert) -> Bool { s.cancelledAt != nil }

    /// Postponed: it stays in the programme, marked as postponed, and is never on.
    static func isPostponed(_ s: SessionUpsert) -> Bool { s.postponedAt != nil }

    /// The one state a session is labelled with: cancelled, else postponed, else sold out, else
    /// few tickets left.
    static func status(_ s: SessionUpsert) -> SessionStatus? {
        if isCancelled(s) { return .cancelled }
        if isPostponed(s) { return .postponed }
        switch s.availability {
        case .soldOut: return .soldOut
        case .fewLeft: return .fewLeft
        default: return nil
        }
    }

    /// The session's ticket link: its first link of kind `tickets`, when it is a web address.
    static func ticketURL(_ s: SessionUpsert) -> URL? {
        s.links?.first { $0.kind == .tickets }.flatMap { URL(string: $0.url) }
            .flatMap { $0.scheme?.hasPrefix("http") == true ? $0 : nil }
    }

    /// `€25`, `€25 – €35`, `free` for a price of 0 alone, `Free – €9` from 0; nil without a price.
    static func price(_ s: SessionUpsert, locale: Locale, free: String) -> String? {
        guard let low = s.priceMin else { return nil }
        if low == 0, s.priceMax == nil { return free }
        let amount = { (v: Double) -> String in
            let whole = v.rounded() == v
            if let c = s.currency {
                let style = FloatingPointFormatStyle<Double>.Currency(code: c, locale: locale)
                return v.formatted(whole ? style.precision(.fractionLength(0)) : style)
            }
            return v.formatted(.number.precision(.fractionLength(whole ? 0 : 2)).locale(locale))
        }
        guard let high = s.priceMax, high != low else { return low == 0 ? free : amount(low) }
        return "\(low == 0 ? free : amount(low)) – \(amount(high))"
    }

    /// In progress at `now`. A cancelled or postponed session never is.
    static func isOn(_ s: SessionUpsert, at now: Date) -> Bool {
        guard !isCancelled(s), !isPostponed(s), let a = parse(s.startsAt), let b = parse(s.endsAt) else { return false }
        return a <= now && now < b
    }

    /// Ended by `now`. A session without an end is never over.
    static func isOver(_ s: SessionUpsert, at now: Date) -> Bool {
        guard let b = parse(s.endsAt) else { return false }
        return b <= now
    }

    /// `4 PM`, `16h`: an hour of a timetable's ruler. On the 24-hour clock a locale that writes the
    /// bare number (`16`, `09`) gets an `h` after it, so it reads as an hour; one that names the
    /// hour itself (`16 h`, `16 Uhr`) keeps its own.
    static func hour(_ date: Date, timeZone: TimeZone, locale: Locale) -> String {
        var style = Date.FormatStyle(locale: locale).hour()
        style.timeZone = timeZone
        let text = date.formatted(style)
        guard !text.isEmpty, text.allSatisfy(\.isNumber) else { return text }
        let hour = text.drop { $0 == "0" }
        return (hour.isEmpty ? "0" : String(hour)) + "h"
    }

    /// Noon UTC of a calendar day (`YYYY-MM-DD`).
    static func dayDate(_ day: String) -> Date? { try? Date("\(day)T12:00:00Z", strategy: .iso8601) }

    /// An event's days: `Jul 11 – 13`, or its one day in full.
    static func dayRange(_ start: Date, _ end: Date, locale: Locale) -> String {
        guard end > start else {
            var style = Date.FormatStyle(locale: locale).weekday(.wide).day().month(.wide)
            style.timeZone = .gmt
            return start.formatted(style)
        }
        return (start..<end).formatted(Date.IntervalFormatStyle(locale: locale, timeZone: .gmt).month(.abbreviated).day())
    }

    /// `Sat`: a day of the day picker.
    static func weekday(_ day: String, locale: Locale) -> String {
        guard let date = dayDate(day) else { return day }
        var style = Date.FormatStyle(locale: locale).weekday(.abbreviated)
        style.timeZone = .gmt
        return date.formatted(style).capitalized(with: locale)
    }

    /// `Jul 11`: under the weekday in the day picker.
    static func monthDay(_ day: String, locale: Locale) -> String {
        guard let date = dayDate(day) else { return day }
        var style = Date.FormatStyle(locale: locale).month(.abbreviated).day()
        style.timeZone = .gmt
        return date.formatted(style)
    }
}

/// Where the edition stands (its moment): before its window, during it or after, or `open` for a
/// venue, evaluated by the Rust core so every client agrees.
struct MomentState: Sendable, Equatable {
    var moment: Moment
    var windowStart: Date?
    var windowEnd: Date?
    /// When `moment` changes next; nil once it is `after`, and for a venue.
    var nextTransition: Date?

    static let before = MomentState(moment: .before)

    static func evaluate(_ event: EventInfo, now: Date) -> MomentState {
        struct In: Encodable { var perpetual: Bool; var timeZone: String; var dayStartsAt: String; var startsOn: String?; var endsOn: String? }
        struct Out: Decodable { var moment: String; var windowStart: String?; var windowEnd: String?; var nextTransition: String? }
        do {
            let input = String(decoding: try JSONEncoder().encode(In(perpetual: event.perpetual, timeZone: event.timeZoneId, dayStartsAt: event.dayStartsAt, startsOn: event.startsOn, endsOn: event.endsOn)), as: UTF8.self)
            let out = try JSONDecoder().decode(Out.self, from: Data(try OpenodeonCore.moment(event: input, now: EventTime.iso(now)).utf8))
            return MomentState(
                moment: Moment(rawValue: out.moment),
                windowStart: EventTime.parse(out.windowStart),
                windowEnd: EventTime.parse(out.windowEnd),
                nextTransition: EventTime.parse(out.nextTransition)
            )
        } catch {
            dataLog.error("moment: \(String(describing: error), privacy: .public)")
            return .before
        }
    }

    /// A placement's `moments`: absent or empty means always.
    func shows(_ moments: [Moment]?) -> Bool {
        guard let moments, !moments.isEmpty else { return true }
        return moments.contains(moment)
    }
}
