import Foundation
import Observation
import OpenodeonCore
@preconcurrency import UserNotifications

/// Local reminders for favorited sessions: a notification `lead` minutes before each one starts.
/// `plan` is a pure function; `ReminderScheduler` makes the pending requests match it whenever
/// favorites, the content, the lead time, the locale or the permission change.
enum Reminders {
    /// Minutes; 0 is off.
    static let leadOptions = [0, 5, 10, 15, 30, 60]
    static let defaultLead = 15
    /// iOS keeps at most 64 pending local notifications per app; the nearest win.
    static let maxPending = 64
    static let idPrefix = "odeon.reminder.session."
    /// `userInfo` key holding the session id of a reminder.
    static let userInfoKey = "odeonReminder"

    struct Planned: Equatable, Sendable {
        /// One per session, so scheduling again replaces it.
        var id: String
        var sessionId: String
        var fireDate: Date
        var title: String
        var start: Date
        var placeName: String?
    }

    static func identifier(_ sessionId: String) -> String { idPrefix + sessionId }

    /// One reminder per favorited session that is not cancelled or postponed, starts after `now`
    /// and whose reminder time is still ahead, the `maxPending` soonest (by time, then id). Off
    /// (`leadMinutes <= 0`): none. A session cancelled or postponed after its reminder was
    /// scheduled drops out of the plan, so the next pass removes the reminder.
    static func plan(sessions: [SessionUpsert], favorites: Set<String>, placeNames: [String: String], now: Date, leadMinutes: Int) -> [Planned] {
        guard leadMinutes > 0 else { return [] }
        let lead = TimeInterval(leadMinutes * 60)
        var out: [Planned] = []
        var seen = Set<String>()
        for s in sessions where favorites.contains(s.id) && !EventTime.isCancelled(s) && !EventTime.isPostponed(s) && seen.insert(s.id).inserted {
            guard let start = EventTime.parse(s.startsAt), start > now else { continue }
            let fire = start.addingTimeInterval(-lead)
            guard fire > now else { continue }
            out.append(Planned(id: identifier(s.id), sessionId: s.id, fireDate: fire, title: s.title, start: start,
                               placeName: s.placeId.flatMap { placeNames[$0] }.flatMap { $0.isEmpty ? nil : $0 }))
        }
        out.sort { $0.fireDate != $1.fireDate ? $0.fireDate < $1.fireDate : $0.id < $1.id }
        return Array(out.prefix(maxPending))
    }
}

/// Keeps the pending reminders equal to the plan.
@MainActor
@Observable
final class ReminderScheduler {
    private(set) var leadMinutes = Reminders.defaultLead

    @ObservationIgnored private let store: ContentStore?
    @ObservationIgnored private var task: Task<Void, Never>?
    /// What the plan needs from the model at the time it runs.
    struct Inputs: Sendable {
        var authorized: Bool
        var favorites: Set<String>
        var locale: String
        var strings: Strings
        var timeZone: TimeZone
        var now: Date
    }

    @ObservationIgnored var inputs: @MainActor () -> Inputs? = { nil }

    init(store: ContentStore?) {
        self.store = store
    }

    func load() async {
        guard let store else { return }
        let raw = try? await store.run { try $0.setting(key: SettingKey.reminderLead) }
        if let value = raw.flatMap({ Int($0) }), Reminders.leadOptions.contains(value) { leadMinutes = value }
    }

    func setLead(_ minutes: Int) {
        guard Reminders.leadOptions.contains(minutes) else { return }
        leadMinutes = minutes
        if let store {
            let raw = String(minutes)
            Task { _ = try? await store.run { try $0.setSetting(key: SettingKey.reminderLead, value: raw) } }
        }
        setNeedsReschedule()
    }

    /// Coalesces bursts (a sync, a toggle, a locale switch) into one pass.
    func setNeedsReschedule() {
        task?.cancel()
        task = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(400))
            guard !Task.isCancelled else { return }
            await self?.reschedule()
        }
    }

    func reschedule() async {
        guard let store, let inputs = inputs() else { return }
        let lead = leadMinutes
        var planned: [Reminders.Planned] = []
        if inputs.authorized && lead > 0 {
            let ids = FavoriteKey.ids(inputs.favorites, kind: "session")
            let locale = inputs.locale
            let found = try? await store.run { s -> ([SessionUpsert], [String: String]) in
                let sessions: [SessionUpsert] = Resolver.items(s, locale, "sessions", ids)
                let places: [PlaceUpsert] = Resolver.items(s, locale, "places", Array(Set(sessions.compactMap(\.placeId))).sorted())
                return (sessions, Dictionary(places.map { ($0.id, $0.name) }, uniquingKeysWith: { a, _ in a }))
            }
            if let (sessions, names) = found {
                planned = Reminders.plan(sessions: sessions, favorites: Set(ids), placeNames: names, now: inputs.now, leadMinutes: lead)
            }
        }
        let center = UNUserNotificationCenter.current()
        let pending = await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(Reminders.idPrefix) }
        let keep = Set(planned.map(\.id))
        let stale = pending.filter { !keep.contains($0) }
        if !stale.isEmpty { center.removePendingNotificationRequests(withIdentifiers: stale) }
        for p in planned {
            try? await center.add(Self.request(p, strings: inputs.strings, timeZone: inputs.timeZone))
        }
        pushLog.notice("reminders: \(planned.count) pending, \(stale.count) removed")
    }

    nonisolated static func request(_ p: Reminders.Planned, strings t: Strings, timeZone: TimeZone) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = p.title
        let time = EventTime.time(p.start, timeZone: timeZone, locale: t.locale)
        content.body = p.placeName.map { t("app.reminders.body.place", ("time", time), ("place", $0)) } ?? t("app.reminders.body", ("time", time))
        content.sound = .default
        content.threadIdentifier = "odeon.reminders"
        content.userInfo = [Reminders.userInfoKey: p.sessionId]
        var utc = Calendar(identifier: .gregorian)
        utc.timeZone = .gmt
        let c = utc.dateComponents([.year, .month, .day, .hour, .minute, .second], from: p.fireDate)
        var when = DateComponents(calendar: utc, timeZone: utc.timeZone, year: c.year, month: c.month, day: c.day, hour: c.hour, minute: c.minute, second: c.second)
        when.calendar = utc
        return UNNotificationRequest(identifier: p.id, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: false))
    }
}
