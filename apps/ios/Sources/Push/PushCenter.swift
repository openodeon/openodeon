import Foundation
import Observation
import UIKit
@preconcurrency import UserNotifications

/// Notification permission, the APNs token and taps on notifications, for remote pushes and local
/// reminders alike. The app delegate makes it the notification center's delegate at launch, so a
/// tap that launched the app is not lost: links wait in `inbox` until the model takes them.
@MainActor
@Observable
final class PushCenter: NSObject {
    static let shared = PushCenter()

    private(set) var authorization: UNAuthorizationStatus = .notDetermined
    /// The APNs token as hex, once the system gave one.
    private(set) var token: String?

    /// Called when the permission or the token changed.
    @ObservationIgnored var onChange: @MainActor () -> Void = {}
    @ObservationIgnored private var inbox: [AppLink] = []
    @ObservationIgnored private var handler: (@MainActor (AppLink) -> Void)?
    /// Ids of the event's notifications opened before the model was ready, for `push_open`.
    @ObservationIgnored private var openedInbox: [String] = []
    @ObservationIgnored private var openedHandler: (@MainActor (String) -> Void)?

    var isAuthorized: Bool {
        authorization == .authorized || authorization == .provisional || authorization == .ephemeral
    }

    func refreshAuthorization() async {
        let next = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        guard next != authorization else { return }
        authorization = next
        onChange()
    }

    /// The system prompt. Shown once by iOS; after a refusal only the Settings app can change it.
    func requestAuthorization() async {
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        await refreshAuthorization()
    }

    /// Asks APNs for a token. Without the push entitlement (the default development app) the
    /// system answers with an error, which only means there is no token.
    func registerForRemote() {
        UIApplication.shared.registerForRemoteNotifications()
    }

    func didRegister(token data: Data) {
        let hex = data.map { String(format: "%02x", $0) }.joined()
        guard hex != token else { return }
        token = hex
        onChange()
    }

    func didFailToRegister(_ error: any Error) {
        pushLog.notice("no APNs token: \(error.localizedDescription, privacy: .public)")
    }

    /// The model is ready to open links and count opened notifications: the ones waiting go first.
    func attach(open: @escaping @MainActor (AppLink) -> Void, opened: @escaping @MainActor (String) -> Void = { _ in }) {
        handler = open
        openedHandler = opened
        let waiting = inbox, waitingOpened = openedInbox
        inbox = []
        openedInbox = []
        waitingOpened.forEach(opened)
        waiting.forEach(open)
    }

    func deliver(_ link: AppLink) {
        if let handler { handler(link) } else { inbox.append(link) }
    }

    func deliverOpened(_ notificationId: String) {
        if let openedHandler { openedHandler(notificationId) } else { openedInbox.append(notificationId) }
    }

    /// The id of an opened notification of the event's server, to count: a test push or a local
    /// reminder has none.
    nonisolated static func openedId(for userInfo: [AnyHashable: Any]) -> String? {
        guard let payload = PushPayload.parse(userInfo), !payload.test,
              let id = payload.notificationId, AppLink.isValidId(id) else { return nil }
        return id
    }

    /// The link a notification opens: a reminder's session, else the push's `odeon.link`.
    nonisolated static func link(for userInfo: [AnyHashable: Any]) -> AppLink? {
        if let session = userInfo[Reminders.userInfoKey] as? String, AppLink.isValidId(session) {
            return .entity("session", session)
        }
        return PushPayload.parse(userInfo)?.link
    }
}

/// The completion-handler forms: UIKit requires the tap's handler on the main thread, which the
/// `async` forms do not guarantee (they resume on a background executor and the app aborts).
extension PushCenter: UNUserNotificationCenterDelegate {
    /// In the foreground a notification shows as a banner, as it would outside the app.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping () -> Void) {
        let opened = response.actionIdentifier == UNNotificationDefaultActionIdentifier
        let userInfo = response.notification.request.content.userInfo
        let link = opened ? Self.link(for: userInfo) : nil
        let openedId = opened ? Self.openedId(for: userInfo) : nil
        nonisolated(unsafe) let done = completionHandler
        DispatchQueue.main.async {
            MainActor.assumeIsolated {
                if let openedId { self.deliverOpened(openedId) }
                if let link { self.deliver(link) }
            }
            done()
        }
    }
}
