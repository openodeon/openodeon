import Foundation
import UIKit

/// Device registration, favorites upload, notifications, reminders and links, wired to
/// the model once its content shows. None of it delays the first screen.
extension AppModel {
    /// The app's URL scheme: the first of `CFBundleURLTypes`.
    static let urlScheme: String? = {
        let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]]
        return (types?.first?["CFBundleURLSchemes"] as? [String])?.first
    }()

    func startServices() {
        favorites.onToggle = { [weak self] _, on in self?.favoriteToggled(on: on) }
        if networkObserver == nil {
            networkObserver = NotificationCenter.default.addObserver(forName: NetworkMonitor.becameAvailable, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.networkAvailable() }
            }
            _ = NetworkMonitor.shared
        }
        // A preview schedules nothing: with no inputs the scheduler never runs.
        if !isPreview {
            reminders.inputs = { [weak self] in
                guard let self else { return nil }
                return ReminderScheduler.Inputs(authorized: push?.isAuthorized ?? false, favorites: favorites.ids,
                                                locale: locale, strings: strings, timeZone: event.timeZone, now: clock())
            }
        }
        if let devices {
            devices.inputs = { [weak self] in
                guard let self else { return nil }
                return (eventId, deviceState)
            }
            devices.onFavoritesChanged = { [weak self] in
                guard let self else { return }
                Task {
                    await self.favorites.reload()
                    self.reminders.setNeedsReschedule()
                }
            }
        }
        if let push {
            push.onChange = { [weak self] in self?.notificationStateChanged() }
            Task {
                await push.refreshAuthorization()
                if push.isAuthorized { push.registerForRemote() }
                reminders.setNeedsReschedule()
                // Once a launch: the model starts its services once.
                offerNotifications(at: .launch)
            }
            push.attach(open: { [weak self] link in
                guard let self else { return }
                receivedLink = true
                Task { await self.open(link) }
            }, opened: { [weak self] notificationId in
                self?.stats?.pushOpen(notificationId)
            })
        }
        if let devices { Task { await devices.start() } }
        startTickets()
        let waiting = pendingLinks
        pendingLinks = []
        for link in waiting { Task { await open(link) } }
        claimLink()
    }

    /// The first launch of a build with link hosts asks the server for the link tapped before the
    /// install, once, in the background. A link that reached the app meanwhile wins.
    private func claimLink() {
        guard !isPreview, links != nil, let eventId, let client = syncer?.client else { return }
        let claim = LinkClaim(address: client.address, client: client.client, session: client.session)
        let store = self.store
        Task {
            guard let link = await claim.claimOnce(eventId: eventId, store: store), !receivedLink else { return }
            await open(link)
        }
    }

    /// The snapshot (kill switches, the event's id) or the locale changed.
    func servicesInputsChanged() {
        devices?.kick()
        reminders.setNeedsReschedule()
    }

    private func notificationStateChanged() {
        if let push, push.isAuthorized, push.token == nil { push.registerForRemote() }
        devices?.kick()
        reminders.setNeedsReschedule()
    }

    private func favoriteToggled(on: Bool) {
        devices?.favoritesChanged()
        reminders.setNeedsReschedule()
        if on { offerNotifications(at: .favorite) }
    }

    // MARK: Notification permission

    /// What the system lets the app do about notifications; nil without notifications (a preview).
    var notificationPermission: NotificationAsk.Permission? {
        guard let push, !isPreview else { return nil }
        switch push.authorization {
        case .notDetermined: return .canAsk
        case .denied: return .blocked
        default: return .granted
        }
    }

    /// Notifications are off and the person can turn them on: what the rows of the favorites and
    /// of My tickets show for.
    var notificationsOff: Bool {
        guard let permission = notificationPermission else { return false }
        return permission != .granted
    }

    /// A moment a notification is worth something to the person, or the launch: the app's own
    /// sheet explains first, and the system's prompt follows only if they agree
    /// (`NotificationAsk`). While the usage counters' question shows, the sheet waits for its answer.
    func offerNotifications(at moment: NotificationAsk.Moment) {
        guard let permission = notificationPermission, pushSheet == nil else { return }
        if showsMeasurementAsk {
            heldAsk = heldAsk ?? moment
            return
        }
        heldAsk = nil
        let today = NotificationAsk.day(clock())
        // An iOS build can always be sent the organizers' news, so there is something to notify about.
        guard let sheet = NotificationAsk.sheet(at: moment, permission: permission, atLaunch: app?.notificationsAtLaunch,
                                                record: pushAsked, today: today, useful: true) else { return }
        pushAsked = pushAsked.showing(on: today)
        let store = self.store, raw = pushAsked.raw
        Task { _ = try? await store.run { try $0.setSetting(key: SettingKey.pushAsked, value: raw) } }
        stats?.pushAskShown()
        pushSheet = sheet
    }

    /// The sheet's "Not now".
    func declineNotifications() {
        pushSheet = nil
        stats?.pushAskLater()
    }

    /// The person agreed in the sheet, or tapped "Turn on" in settings, in the favorites or in My
    /// tickets: the system's prompt while it can show, else the system's settings.
    func requestNotifications() async {
        if pushSheet != nil { stats?.pushAskAllow() }
        pushSheet = nil
        guard let push else { return }
        if push.authorization == .denied {
            if let url = URL(string: UIApplication.openSettingsURLString) { await UIApplication.shared.open(url) }
            return
        }
        await push.requestAuthorization()
    }

    // MARK: Usage counters

    /// The one-time question of `ask`: shown until the person answers it.
    var showsMeasurementAsk: Bool {
        phase == .ready && !isPreview && measurement?.mustAsk == true
    }

    /// The addresses tickets are sold at (for the `ticket_click` counter): the web links and shops
    /// of every tickets block.
    var ticketAddresses: Set<String> {
        var out = Set<String>()
        for block in (snapshot?.screens ?? []).flatMap(\.blocks) {
            guard case .tickets(let b) = block else { continue }
            for link in block.links where link.kind == .url { if let url = link.url.flatMap(URL.init(string:)) { out.insert(url.absoluteString) } }
            if let shop = b.props.shopURL { out.insert(shop.absoluteString) }
        }
        return out
    }

    /// A web address is opened in the in-app browser: a ticket shop's counts as a ticket click.
    /// The event's own checkout opens with a claim code, which the wallet asks about until the
    /// order it pays is claimed (`TicketWallet.openCheckout`).
    func browse(_ url: URL) {
        if ticketAddresses.contains(url.absoluteString) { stats?.ticketClick() }
        if let wallet, wallet.connected, Checkout.isCheckout(url, ticketsUrl: event.ticketsUrl) {
            router.browser = Router.BrowserPage(url: wallet.openCheckout(url), checkout: true)
        } else {
            router.browser = Router.BrowserPage(url: url)
        }
    }

    /// The browser sheet closed, by the person or by the app: a checkout it showed is asked about
    /// in a burst.
    func browserClosed() {
        if router.browser?.checkout != true { wallet?.checkoutClosed() }
    }

    // MARK: Privacy

    func deleteRemoteData() async throws {
        guard let devices else { return }
        try await devices.deleteRemote()
        // The verified address went with the install: forgotten here too, with a code waiting.
        await wallet?.forgetEmail()
    }

    func resumeRemoteSync() async throws {
        try await devices?.resume()
    }

    // MARK: Links

    /// A scheme link, an app link from a universal link or from the Smart App Banner's
    /// `app-argument`. Other addresses are not the app's and are ignored.
    func openURL(_ url: URL) {
        guard let link = AppLink.parse(url: url, scheme: Self.urlScheme) ?? AppLink.parse(url: url, web: links) else { return }
        receivedLink = true
        Task { await open(link) }
    }

    /// Opens a notification's or a deep link's target with the app's navigation, once the content
    /// shows. A target that no longer exists (an item deleted, a screen removed, a page the website
    /// does not publish) is ignored.
    func open(_ link: AppLink) async {
        guard phase == .ready else { pendingLinks.append(link); return }
        let tabs = app?.navigation.tabs ?? []
        switch link {
        case .entity(let kind, let id):
            guard let route = Self.route(kind: kind, id: id), await exists(kind: kind, id: id) else {
                pushLog.notice("link to a missing \(kind, privacy: .public) ignored")
                return
            }
            router.browser = nil
            router.push(route)
        case .screen(let id):
            guard snapshot?.screens.contains(where: { $0.id == id }) ?? false else {
                pushLog.notice("link to a missing screen ignored")
                return
            }
            router.browser = nil
            router.open(screenId: id, tabs: tabs)
        case .page(let id):
            guard let url = content.pageUrls[id] else {
                pushLog.notice("link to a page without a website address ignored")
                return
            }
            router.browser = Router.BrowserPage(url: url)
        case .url(let url):
            router.browser = Router.BrowserPage(url: url)
        case .email(let email):
            if let url = URL(string: "mailto:\(email)") { await UIApplication.shared.open(url) }
        case .phone(let phone):
            if let url = URL(string: "tel:\(phone.filter { $0.isNumber || $0 == "+" })") { await UIApplication.shared.open(url) }
        case .settings:
            router.browser = nil
            router.push(.settings)
        case .home:
            return
        case .map(let mapId, let feature):
            router.browser = nil
            router.push(.map(mapId, feature))
        case .order(let token):
            await claimTickets(order: true, token: token)
        case .ticket(let token):
            await claimTickets(order: false, token: token)
        case .badTicketLink:
            wallet?.notice = .badLink
            showMyTickets()
        case .collectionItem(let key, let id):
            // Not stored yet (a collection no block or map shows, a first sync not done): sync it.
            var found = await customItemExists(key: key, id: id)
            if !found, await syncLinkedCollection(key) { found = await customItemExists(key: key, id: id) }
            guard found else {
                pushLog.notice("link to a missing custom item ignored")
                return
            }
            router.browser = nil
            router.push(.collectionItem(key, id))
        }
    }

    /// The item is stored, with its collection's definition: its screen has something to show.
    private func customItemExists(key: String, id: String) async -> Bool {
        await reader.read { store, locale in DetailData.collectionItem(key: key, id: id, store: store, locale: locale) != nil } ?? false
    }

    static func route(kind: String, id: String) -> Route? {
        switch kind {
        case "session": .session(id)
        case "participant": .participant(id)
        case "activity": .activity(id)
        case "place": .place(id)
        case "article": .article(id)
        default: nil
        }
    }

    /// The app holds the item: in the snapshot's edition, or in another one the snapshot lists.
    private func exists(kind: String, id: String) async -> Bool {
        await reader.read { store, locale in
            (try? store.findItem(locale: locale, feed: kind == "activity" ? "activities" : "\(kind)s", id: id)) != nil
        } ?? false
    }
}
