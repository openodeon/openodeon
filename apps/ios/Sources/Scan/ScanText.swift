import Foundation
import OpenodeonCore
import SwiftUI

/// The words and colours of openodeon Scan's results, lists and header. Ids are catalog ids
/// (`packages/i18n/catalogs/app`), written as literals for the i18n check.
enum ScanText {
    /// The clock the views read: "today", "3 min ago", a list's window. The golden tests fix it.
    nonisolated(unsafe) static var clock: @Sendable () -> Date = { Date() }
    static var nowMs: Int64 { Int64(clock().timeIntervalSince1970 * 1000) }

    static func outcome(_ o: CheckInOutcome, _ t: Strings) -> String {
        switch o {
        case .ok: t("app.scan.outcome.ok")
        case .alreadyUsed: t("app.scan.outcome.alreadyUsed")
        case .cancelled: t("app.scan.outcome.cancelled")
        case .blocked: t("app.scan.outcome.blocked")
        case .revoked: t("app.scan.outcome.revoked")
        case .wrongList: t("app.scan.outcome.wrongList")
        case .notYetValid: t("app.scan.outcome.notYetValid")
        case .expired: t("app.scan.outcome.expired")
        case .test: t("app.scan.outcome.test")
        case .unknown: t("app.scan.outcome.unknown")
        }
    }

    /// What the person at the door does about it.
    static func advice(_ o: CheckInOutcome, _ t: Strings) -> String? {
        switch o {
        case .ok, .alreadyUsed: nil
        case .wrongList: t("app.scan.advice.wrongList")
        case .notYetValid: t("app.scan.advice.notYetValid")
        case .test: t("app.scan.advice.test")
        case .cancelled, .blocked, .revoked, .expired, .unknown: t("app.scan.advice.refused")
        }
    }

    /// What VoiceOver says when a result shows.
    static func announcement(_ shown: ShownResult, _ t: Strings, timeZone: TimeZone = .current) -> String {
        let r = shown.result
        var parts = [outcome(r.outcome, t)]
        if let name = r.typeName { parts.append(name) }
        if let holder = r.holderName { parts.append(holder) }
        if let text = shown.checkInText { parts.append(t("app.scan.result.check", ("text", text))) }
        if let first = r.firstScan { parts.append(firstScan(first, t, timeZone: timeZone)) }
        return parts.joined(separator: ". ")
    }

    static func firstScan(_ p: PriorScan, _ t: Strings, timeZone: TimeZone = .current) -> String {
        t("app.scan.result.firstScan", ("time", time(p.atMs, t, timeZone: timeZone, withSeconds: true)), ("device", p.device))
    }

    static func time(_ ms: Int64, _ t: Strings, timeZone: TimeZone = .current, withSeconds: Bool = false) -> String {
        var style = Date.FormatStyle(date: .omitted, time: withSeconds ? .standard : .shortened).locale(t.locale)
        style.timeZone = timeZone
        let date = Date(timeIntervalSince1970: Double(ms) / 1000)
        // Another day than today: the day too.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        if !calendar.isDate(date, inSameDayAs: clock()) {
            var full = Date.FormatStyle(date: .abbreviated, time: withSeconds ? .standard : .shortened).locale(t.locale)
            full.timeZone = timeZone
            return date.formatted(full)
        }
        return date.formatted(style)
    }

    /// "3 min ago".
    static func ago(_ ms: Int64, now: Int64, _ t: Strings) -> String {
        let seconds = Double(now - ms) / 1000
        if seconds < 60 { return t("app.scan.status.justNow") }
        let f = RelativeDateTimeFormatter()
        f.locale = t.locale
        f.unitsStyle = .short
        return f.localizedString(fromTimeInterval: -seconds)
    }

    /// The header's badge: "Online", "Offline, synced 3 min ago".
    static func connectivity(_ status: ScanStatus, now: Int64, _ t: Strings) -> String {
        switch status.connectivity {
        case .online:
            return t("app.scan.status.online")
        case .offline, .localFirst:
            guard let at = status.lastSyncAtMs else { return t("app.scan.status.offlineNever") }
            return t("app.scan.status.offline", ("ago", ago(at, now: now, t)))
        }
    }

    /// A list's name; a nameless one (the server's automatic lists) by what it admits: its
    /// session's title, its day, or the whole edition.
    static func listTitle(_ l: ScanList, _ t: Strings) -> String {
        if let name = l.name, !name.isEmpty { return name }
        if let title = l.sessionTitle, !title.isEmpty { return title }
        switch l.admits {
        case .edition: return t("app.scan.list.edition")
        case let .day(day): return dayLabel(day, locale: t.locale)
        case .session: return t("app.scan.list.session")
        }
    }

    /// A festival day (`YYYY-MM-DD`) as words: `Friday 10 July`.
    static func dayLabel(_ day: String, locale: Locale) -> String {
        guard let date = try? Date("\(day)T12:00:00Z", strategy: .iso8601) else { return day }
        var style = Date.FormatStyle(locale: locale).weekday(.wide).day().month(.wide)
        style.timeZone = .gmt
        return date.formatted(style)
    }

    enum Window: Equatable {
        case open, notYet, closed, none
    }

    /// Whether the list's window in force holds `now`. A list without one (the edition's, a day's
    /// default) says nothing.
    static func window(_ l: ScanList, now: Int64) -> Window {
        if l.validFromMs == nil, l.validUntilMs == nil { return .none }
        if let from = l.validFromMs, now < from { return .notYet }
        if let until = l.validUntilMs, now >= until { return .closed }
        return .open
    }
}

/// Colours that hold in bright sunlight: saturated fields under white or black text, every one
/// with an icon and words of its own, so colour is never the only sign. One rule in both apps:
/// green for `ok`, amber for `ok` with a check to make and for `test`, red for every other outcome.
enum ScanPalette {
    static let ok = Color(red: 0.0, green: 0.45, blue: 0.2)
    static let refused = Color(red: 0.72, green: 0.1, blue: 0.1)
    static let attention = Color(red: 1.0, green: 0.76, blue: 0.0)
    /// Text on the system background, light or dark.
    static let okText = Color(light: Color(red: 0.0, green: 0.42, blue: 0.18), dark: Color(red: 0.35, green: 0.85, blue: 0.5))
    static let warningText = Color(light: Color(red: 0.6, green: 0.3, blue: 0.0), dark: Color(red: 1.0, green: 0.75, blue: 0.3))

    static func background(_ tone: ScanTone) -> Color {
        switch tone {
        case .ok: ok
        case .refused: refused
        case .attention, .checkIn: attention
        }
    }

    static func foreground(_ tone: ScanTone) -> Color {
        tone == .attention || tone == .checkIn ? .black : .white
    }

    static func symbol(_ tone: ScanTone) -> String {
        switch tone {
        case .ok: "checkmark.circle.fill"
        case .refused: "xmark.octagon.fill"
        case .attention: "exclamationmark.triangle.fill"
        case .checkIn: "person.text.rectangle.fill"
        }
    }
}

extension Color {
    init(light: Color, dark: Color) {
        self.init(uiColor: UIColor { $0.userInterfaceStyle == .dark ? UIColor(dark) : UIColor(light) })
    }
}
