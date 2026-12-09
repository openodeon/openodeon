import Foundation
import Observation
import OpenodeonCore

/// openodeon Go's state: no link yet, opening one, the shell on its draft, or why a link
/// did not open. Opening fetches the draft first, reads the event's id from it and only then opens
/// the store of that server and event, so the token stays opaque and nothing comes from a bundle.
@MainActor
@Observable
final class GoSession {
    enum Failure: Equatable, Sendable {
        /// `410`: the link's time has passed. It is forgotten.
        case expired
        /// `401`, `404` or not a link at all. It is forgotten.
        case invalid
        /// The server could not be reached, or answered something unusable. Retrying may help.
        case offline
        /// A draft this build cannot read: a newer Go is needed.
        case unsupported
    }

    enum State {
        case start
        case opening(GoLink)
        case open(AppModel, GoLink)
        case failed(Failure, GoLink?)
    }

    private(set) var state: State = .start

    /// The last link opened, reopened at launch until the server says it expired.
    static let linkKey = "odeon.go.link"
    /// `-OdeonGoLink <link>` opens that link at launch, as a deep link would (development).
    static let launchArgument = "OdeonGoLink"

    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let directory: URL?
    @ObservationIgnored private let makeClient: @MainActor (GoLink) -> DraftClient
    @ObservationIgnored private let clock: @Sendable () -> Date
    @ObservationIgnored private var preferredLanguages: [String]
    @ObservationIgnored private var active = false
    /// A ticket link that arrived before a preview was open: claimed once one opens.
    @ObservationIgnored private var pendingTicketURL: URL?
    @ObservationIgnored private var generation = 0

    init(
        defaults: UserDefaults = .standard,
        directory: URL? = nil,
        preferredLanguages: [String] = Locale.preferredLanguages,
        clock: @escaping @Sendable () -> Date = { Date() },
        makeClient: @escaping @MainActor (GoLink) -> DraftClient = { DraftClient(link: $0) }
    ) {
        self.defaults = defaults
        self.directory = directory
        self.preferredLanguages = preferredLanguages
        self.clock = clock
        self.makeClient = makeClient
    }

    var model: AppModel? {
        if case .open(let model, _) = state { model } else { nil }
    }

    // MARK: Opening

    /// At launch: the development argument, else the remembered link. A link that arrived first
    /// (the URL that launched the app) wins.
    func launch() async {
        guard generation == 0 else { return }
        if let argument = defaults.string(forKey: Self.launchArgument) {
            await open(text: argument)
        } else if let saved = defaults.string(forKey: Self.linkKey), let link = GoLink.parse(saved) {
            await open(link)
        }
    }

    /// A URL the system handed the app: the scheme form, or the address itself; or an order's or
    /// a ticket's link (`openodeon-go://order/{token}`), which the order page's "Save to the app"
    /// sends back after a test order made in the preview: it is claimed into the preview open, or
    /// the one reopened at launch.
    func open(url: URL) {
        if GoLink.isTicketLink(url) {
            if let model {
                model.openURL(url)
            } else {
                pendingTicketURL = url
            }
            return
        }
        guard let link = GoLink.parse(url: url) else {
            fail(.invalid, link: nil)
            return
        }
        Task { await open(link) }
    }

    /// Scanned or pasted text.
    func open(text: String) async {
        guard let link = GoLink.parse(text) else {
            fail(.invalid, link: nil)
            return
        }
        await open(link)
    }

    /// Fetches the draft, opens the store of its server and event, stores the draft and shows the
    /// shell. Opening another link while one is open switches stores.
    func open(_ link: GoLink) async {
        generation += 1
        let attempt = generation
        closeModel()
        state = .opening(link)
        let draft = makeClient(link)
        do {
            guard case .snapshot(let name, let data) = try await draft.fetch(locale: nil, stored: nil) else {
                throw SyncError.digestMismatch
            }
            let snapshot = try JSONDecoder().decode(LayoutSnapshot.self, from: data)
            let event = snapshot.event
            // Off the main thread. A store that cannot be opened now (a lock, a full disk) fails as
            // `offline`, which offers a retry.
            let storeName = link.storeName(eventId: event.id), directory = self.directory
            let store = try await Task.detached(priority: .userInitiated) { try ContentStore.open(event: storeName, in: directory) }.value
            // A preview is not a visit: this store never counts or sends.
            try await store.run { try $0.markPreview() }
            _ = try await store.run { try $0.putSnapshot(locale: snapshot.locale, name: name, data: data) }
            // The content locale as the shell will pick it; its draft is stored before the shell
            // shows, so the first screen is not empty. If that fails, the shell's first sync asks.
            let override = try? await store.run { try $0.setting(key: SettingKey.localeOverride) }
            let picked = override.flatMap { $0 }.flatMap { event.enabledLocales.contains($0) ? $0 : nil }
                ?? LocaleMatch.pick(preferred: preferredLanguages, enabled: event.enabledLocales, defaultLocale: event.defaultLocale)
            if picked != snapshot.locale, case .snapshot(let n, let d)? = try? await draft.fetch(locale: picked, stored: nil) {
                _ = try? await store.run { try $0.putSnapshot(locale: picked, name: n, data: d) }
            }
            guard attempt == generation else { return }
            let manifest = BundleManifest(apiUrl: link.baseURL.absoluteString, event: event.id, defaultLocale: event.defaultLocale,
                                          locales: event.enabledLocales, feeds: nil)
            // Test orders bought in the preview are claimed into this store, under a device
            // identity and kept links of Go's own for this server and event.
            let ticketDevices = DeviceSync(
                client: DeviceClient(address: draft.client.address, client: draft.client.client, session: draft.client.session),
                store: store, identities: KeychainIdentityStore(eventId: storeName))
            let model = AppModel(
                store: store,
                bundle: nil,
                manifest: manifest,
                syncer: Syncer(client: draft.client, store: store, event: event.id),
                draft: draft,
                live: LiveChannel(client: draft.client, preview: true),
                goTickets: (ticketDevices, KeychainPendingClaims(eventId: storeName)),
                client: draft.client.client,
                preferredLanguages: preferredLanguages,
                clock: clock
            )
            model.onPreviewEnded = { [weak self, weak model] error in
                guard let self, let model, self.model === model else { return }
                self.fail(Self.failure(for: error), link: link)
            }
            await model.start()
            guard attempt == generation else { return }
            guard model.phase == .ready else { throw SyncError.digestMismatch }
            defaults.set(link.address.absoluteString, forKey: Self.linkKey)
            state = .open(model, link)
            model.setActive(active)
            if let url = pendingTicketURL {
                pendingTicketURL = nil
                model.openURL(url)
            }
        } catch {
            guard attempt == generation else { return }
            goLog.notice("preview did not open: \(String(describing: error), privacy: .public)")
            fail(Self.failure(for: error), link: link)
        }
    }

    /// Tries the link that failed again.
    func retry() async {
        guard case .failed(_, let link?) = state else { return }
        await open(link)
    }

    /// "Close preview": back to the start screen, and the link is forgotten.
    func close() {
        generation += 1
        closeModel()
        defaults.removeObject(forKey: Self.linkKey)
        state = .start
    }

    private func fail(_ failure: Failure, link: GoLink?) {
        generation += 1
        closeModel()
        if failure == .expired || failure == .invalid { defaults.removeObject(forKey: Self.linkKey) }
        state = .failed(failure, link)
    }

    private func closeModel() {
        model?.setActive(false)
    }

    nonisolated static func failure(for error: any Error) -> Failure {
        switch error {
        case SyncError.http(410, _): .expired
        case SyncError.http(401, _), SyncError.http(404, _): .invalid
        case is DecodingError: .unsupported
        // The server unreachable, or the store unavailable for now (`StoreError.Unavailable`).
        default: .offline
        }
    }

    // MARK: Foreground

    func setActive(_ active: Bool) {
        self.active = active
        model?.setActive(active)
    }

    func preferredLanguagesChanged(_ preferred: [String]) async {
        preferredLanguages = preferred
        await model?.preferredLanguagesChanged(preferred)
    }
}
