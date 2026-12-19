import Foundation
import OpenodeonCore

/// When the app asks for the notification permission with its own sheet. The rules are the same
/// in the Android app (`push/NotificationAsk.kt`), and so are the cases of their tests.
///
/// By itself the app asks at a moment a notification is worth something to the person: the first
/// favorite, the first ticket. The event's controls can add the launch (`notificationsAtLaunch`).
/// The sheet can always be put off.
enum NotificationAsk {
    /// What the system lets the app do about the permission.
    enum Permission: Sendable {
        /// The system's prompt can still show.
        case canAsk
        /// Refused: only the system's settings change it.
        case blocked
        case granted
    }

    enum Moment: Sendable {
        case launch
        case favorite
        case ticket
    }

    /// The sheet to show: the one that leads to the system's prompt, or the one that leads to the
    /// system's settings once the prompt cannot show any more.
    enum Sheet: String, Identifiable, Sendable {
        case ask
        case settings
        var id: String { rawValue }
    }

    /// How often the sheet showed and on which day last (`yyyy-MM-dd`, the phone's), kept in the
    /// store's settings as `<count>|<day>`.
    struct Record: Equatable, Sendable {
        var shown = 0
        var lastDay: String?

        init(shown: Int = 0, lastDay: String? = nil) {
            self.shown = shown
            self.lastDay = lastDay
        }

        init(raw: String?) {
            let parts = (raw ?? "").split(separator: "|", maxSplits: 1).map(String.init)
            shown = parts.first.flatMap(Int.init) ?? 0
            lastDay = parts.count > 1 && !parts[1].isEmpty ? parts[1] : nil
        }

        var raw: String { "\(shown)|\(lastDay ?? "")" }

        func showing(on day: String) -> Record { Record(shown: shown + 1, lastDay: day) }
    }

    /// How many times the moments (a favorite, a ticket) bring the sheet up in all.
    static let momentLimit = 3

    /// The sheet `moment` brings up, if any. `useful` is false when the app has nothing to notify
    /// about (no push and reminders off). `atLaunch` is the snapshot's `app.notificationsAtLaunch`.
    static func sheet(at moment: Moment, permission: Permission, atLaunch: SnapshotAppNotificationsAtLaunch?,
                      record: Record, today: String, useful: Bool) -> Sheet? {
        guard permission != .granted, useful else { return nil }
        switch moment {
        case .launch:
            switch atLaunch {
            case nil: return nil
            // Once, and not to someone a favorite or a ticket already asked.
            case .first: return permission == .canAsk && record.shown == 0 ? .ask : nil
            case .every: return permission == .canAsk ? .ask : .settings
            // A value this build does not know asks nothing.
            case .unknown: return nil
            }
        case .favorite, .ticket:
            // Someone who refused the system's prompt is asked again only by the event's choice.
            guard permission == .canAsk, record.shown < momentLimit, record.lastDay != today else { return nil }
            return .ask
        }
    }

    /// `date` as the day a record keeps.
    static func day(_ date: Date, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }
}
