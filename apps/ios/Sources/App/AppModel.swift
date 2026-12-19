import Foundation
import Observation
import OpenodeonCore
import SwiftUI

/// The app's state: the content locale, its snapshot and resolved content from the store, sync
/// and the live channel, the gates and the person's settings. Content shows as soon as the store
/// has it (seeded from the bundle on first launch); sync runs after and fails quietly.
///
/// In openodeon Go the same model shows a draft: `draft` replaces the pointer and the
/// event's channel, there is no bundle, and the gates do not apply.
@MainActor
@Observable
final class AppModel {
    enum Phase: Equatable {
        case starting
        case ready
        /// The store could not be opened or seeded: a broken build or a full disk.
        case failed(String)
    }

    private(set) var phase: Phase = .starting
    private(set) var locale: String
    private(set) var snapshot: LayoutSnapshot?
    /// The bytes `snapshot` was decoded from, which the core reads the needed feeds of.
    @ObservationIgnored private var snapshotData: Data?
    /// `bundle` or `remote`: where the shown snapshot came from.
    private(set) var snapshotSource: String?
    private(set) var content = ResolvedContent.empty
    /// Raised with every new `content`, and each minute.
    private(set) var contentRevision = 0
    private(set) var moment = MomentState.before
    /// The minute the content is resolved at.
    private(set) var now: Date
    /// A sync round runs, or another is about to.
    private(set) var isSyncing = false
    /// The last sync round got no answer from the server (the core's `RoundResult.offline`).
    private(set) var isOffline = false
    private(set) var lastSync: Date?
    /// The `proto` of the last pointer the server answered; 0 before any.
    private(set) var pointerProto = 0
    private(set) var pointerMinSupportedBuild = 0
    private(set) var pointerRecommendedBuild = 0
    /// The server answered `503 organization_suspended` (CONTRACT.md, Suspended organizations): the
    /// content is hidden behind the maintenance screen until a pointer check says otherwise. Kept in
    /// the store's settings.
    private(set) var suspended = false
    private(set) var localeOverride: String?
    /// The clock picked in settings; nil: the one the language writes times on.
    private(set) var timeFormat: TimeFormat?
    private(set) var dismissedRecommendedBuild = 0
    /// The notification sheet that is showing.
    var pushSheet: NotificationAsk.Sheet?
    /// Raised each time a newer draft replaced the one shown (openodeon Go).
    private(set) var draftUpdates = 0
    /// What the app does about usage counters, from the stored snapshot and the
    /// person's choice; nil before the store is read.
    private(set) var measurement: MeasurementState?

    let favorites: Favorites
    let router = Router()
    let client: ClientInfo
    let manifest: BundleManifest
    let reminders: ReminderScheduler
    /// The install's registration on the server; nil when the app never syncs (tests, offline).
    let devices: DeviceRegistration?
    /// Notification permission, token and taps; nil in unit tests.
    let push: PushCenter?
    /// The usage counters; nil in openodeon Go, which counts nothing.
    let stats: StatCounter?
    /// The https addresses that open this build; nil for a build without link hosts.
    let links: WebLinks?
    /// The tickets this install claimed. In openodeon Go, those claimed in the preview of this
    /// event (`goTickets`), under a device identity of Go's own for it; nil without one.
    let wallet: TicketWallet?
    /// The event's own sale: its ticket types and their states of the moment.
    let sale: TicketSale

    @ObservationIgnored let store: ContentStore
    @ObservationIgnored private let bundle: BundledContent?
    @ObservationIgnored let syncer: Syncer?
    /// The draft this model shows instead of the published app (openodeon Go).
    @ObservationIgnored let draft: DraftClient?
    /// The server said the preview link no longer opens anything (openodeon Go).
    @ObservationIgnored var onPreviewEnded: @MainActor (SyncError) -> Void = { _ in }
    @ObservationIgnored private let live: LiveChannel?
    @ObservationIgnored let clock: @Sendable () -> Date
    @ObservationIgnored private var preferredLanguages: [String]
    @ObservationIgnored private var tickTask: Task<Void, Never>?
    @ObservationIgnored private var resolveGeneration = 0
    /// One round at a time, requests made meanwhile merged into the next.
    @ObservationIgnored let scheduler = SyncScheduler()
    /// Requests asked for, and the last request a finished round took.
    @ObservationIgnored private var requested = 0
    @ObservationIgnored private var completed = 0
    @ObservationIgnored private var roundWaiters: [(Int, CheckedContinuation<Void, Never>)] = []
    /// Feeds stopped on another edition than the shown snapshot's: the next round reads the
    /// stored snapshot again.
    @ObservationIgnored private var snapshotStale = false
    /// The scene is in the foreground (`setActive`).
    @ObservationIgnored private var sceneActive = false
    /// openodeon Go left this model for another draft (`close`).
    @ObservationIgnored private var closed = false
    @ObservationIgnored var pendingLinks: [AppLink] = []
    /// A link opened the app or reached it during this launch.
    @ObservationIgnored var receivedLink = false
    @ObservationIgnored var pushAsked = NotificationAsk.Record()
    /// The moment whose sheet waits for the usage counters' question to be answered.
    @ObservationIgnored var heldAsk: NotificationAsk.Moment?
    /// The maps' offline files; nil without a server or a files directory.
    @ObservationIgnored let mapFiles: MapFiles?
    /// The custom collections the stored map features target, synced with the map's feeds.
    @ObservationIgnored private var mapTargets: [String] = []
    /// The custom collections a link opened an item of (`collection:<key>`), synced from then on.
    @ObservationIgnored private(set) var linkedCollections: [String] = []
    @ObservationIgnored private var mapFilesChecked = false
    /// Watches `NetworkMonitor.becameAvailable` once the services started.
    @ObservationIgnored var networkObserver: (any NSObjectProtocol)?

    init(
        store: ContentStore,
        bundle: BundledContent?,
        manifest: BundleManifest,
        syncer: Syncer?,
        draft: DraftClient? = nil,
        live: LiveChannel? = nil,
        devices: DeviceSync? = nil,
        goTickets: (devices: DeviceSync, pending: PendingClaimStore)? = nil,
        push: PushCenter? = nil,
        client: ClientInfo = .current,
        links: WebLinks? = WebLinks.main,
        preferredLanguages: [String] = Locale.preferredLanguages,
        clock: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.store = store
        self.bundle = bundle
        self.manifest = manifest
        self.syncer = syncer
        self.draft = draft
        self.live = live
        self.client = client
        self.links = links
        self.clock = clock
        self.preferredLanguages = preferredLanguages
        now = clock()
        locale = manifest.defaultLocale
        favorites = Favorites(store: store, now: clock)
        reminders = ReminderScheduler(store: store)
        self.devices = devices.map { DeviceRegistration(sync: $0) }
        // Without a server (`-OdeonOffline`) the stored tickets still show; links wait.
        // openodeon Go claims the test orders bought in the preview under an identity of its own
        // for the event, registered at the first claim; it registers nothing else (no favorites,
        // no notifications).
        wallet = draft == nil
            ? TicketWallet(store: store, devices: devices, pending: KeychainPendingClaims(eventId: manifest.event), now: clock)
            : goTickets.map { TicketWallet(store: store, devices: $0.devices, pending: $0.pending, now: clock) }
        sale = TicketSale(store: store,
                          devices: syncer.map { DeviceClient(address: $0.client.address, client: $0.client.client, session: $0.client.session) },
                          now: clock)
        self.push = push
        stats = draft == nil ? StatCounter(store: store) : nil
        mapFiles = store.mapFilesDirectory.flatMap { dir in syncer.map { MapFiles(directory: dir, client: $0.client, store: store) } }
        live?.onSync = { [weak self] request in self?.requestSync(request) }
        live?.onStop = { [weak self] answers in self?.takeAnswers(answers) }
        live?.behind = { [weak self] in self?.scheduler.isBehind() ?? false }
        wallet?.onCheckoutClaimed = { [weak self] in self?.checkoutClaimed() }
        wallet?.onCheckoutPaid = { [weak self] in self?.checkoutPaid() }
    }

    /// Where map views find the maps' files and the API. Offline, files written before
    /// (or seeded from the bundle) still draw.
    var mapServices: MapServices {
        var base = syncer?.client.baseURL.absoluteString ?? manifest.apiUrl
        while base.hasSuffix("/") { base.removeLast() }
        return MapServices(files: mapFiles, client: syncer?.client,
                           locations: MapStyleLocations(assets: MapAssets.url.absoluteString, apiBase: base,
                                                        files: store.mapFilesDirectory?.absoluteString))
    }

    /// The feeds the shown snapshot needs, in the order a round reads them (the core's
    /// `neededFeeds`): with the custom collections the stored map features target while it draws
    /// a map, and those a link opened an item of.
    func feedPlan() -> [String] {
        guard let snapshotData else { return [] }
        return (try? neededFeeds(snapshot: snapshotData, mapTargets: mapTargets, linked: linkedCollections)) ?? []
    }

    /// Brings `collection:<key>` and `collections` up to date now, for a link to an item the store
    /// does not hold; a collection the plan does not sync joins it. Says whether the content changed.
    func syncLinkedCollection(_ key: String) async -> Bool {
        let feed = "collection:\(key)"
        guard snapshot != nil, syncer != nil else { return false }
        let before = contentRevision
        await sync(syncRequestLinked(feed: feed))
        if !feedPlan().contains(feed) { linkedCollections.append(feed) }
        return contentRevision != before
    }

    /// After a round that read the map's feeds: the collections map features target (read at once
    /// when new, their reports returned), and the maps' files when the maps changed, or once per
    /// launch.
    private func mapsChanged(_ changed: [String], locale: String, edition: String) async -> [FeedReport] {
        guard let syncer, snapshot != nil else { return [] }
        var reports: [FeedReport] = []
        if changed.contains("map-features") || mapTargets.isEmpty {
            let targets = (try? await store.run { try $0.mapTargetFeeds(locale: locale) }) ?? []
            let before = Set(feedPlan())
            mapTargets = targets
            let added = feedPlan().filter { !before.contains($0) }
            if !added.isEmpty { reports = await syncer.syncFeeds(added, locale: locale, edition: edition) }
        }
        if let mapFiles, changed.contains("maps") || !mapFilesChecked {
            mapFilesChecked = true
            Task { [weak self] in
                let outcome = await mapFiles.run(.sync)
                // A map shown without its style draws once the style is stored.
                if !outcome.styles.isEmpty { self?.contentRevision += 1 }
            }
        }
        return reports
    }

    // MARK: Derived state

    var event: EventInfo { snapshot.map { EventInfo($0.event) } ?? .placeholder }
    var app: SnapshotApp? { snapshot?.app }
    var killSwitches: KillSwitches { KillSwitches(snapshot?.killSwitches ?? []) }
    var theme: AppTheme { app?.theme ?? ThemeEngine.defaultTheme }
    var strings: Strings { Strings(localeIdentifier: locale, overrides: snapshot?.strings ?? [:], region: Locale.current.region?.identifier, timeFormat: timeFormat) }

    /// The event's enabled locales: the snapshot's, else the bundle's.
    var enabledLocales: [String] { snapshot?.event.enabledLocales ?? manifest.locales }

    /// openodeon Go: a draft, not the event's app.
    var isPreview: Bool { draft != nil }

    /// The core's gate. A preview has no gates: they are levers for the published app.
    var gate: UpdateGate.Decision {
        guard !isPreview else { return .open }
        return UpdateGate.evaluate(GateControls(
            build: Int64(client.build),
            pointerProto: Int64(pointerProto),
            pointerMinSupportedBuild: Int64(pointerMinSupportedBuild),
            pointerRecommendedBuild: Int64(pointerRecommendedBuild),
            snapshotMinSupportedBuild: Int64(snapshot?.minSupportedBuild ?? 0),
            snapshotRecommendedBuild: Int64(snapshot?.recommendedBuild ?? 0),
            dismissedRecommendedBuild: Int64(dismissedRecommendedBuild),
            maintenance: snapshot?.maintenance?.message,
            suspended: suspended
        ))
    }

    /// The server's answers as the core reads them.
    var answers: Answers { Answers(suspended: suspended) }

    var reader: ContentReader { ContentReader(store: store, locale: locale, event: event, now: now) }

    /// What draws promos.
    var promoService: PromoService { PromoService.make(killSwitches, store: store, locale: locale, formPages: content.formsUrl != nil, clock: clock) }

    /// The event's id (uuid) devices register and claim with: the manifest's (or the development
    /// override's, `-OdeonEvent`), which names the store, the sync and the kept identity too. Not
    /// the shown snapshot's: before the first sync of a build whose override names another event,
    /// that is the bundled event's, and an identity registered under it claims none of this
    /// event's orders.
    var eventId: String? { manifest.event }

    /// What the server should hold about this install now.
    var deviceState: DeviceState {
        DeviceState(
            appVersion: client.version,
            build: client.build,
            locale: locale,
            timeZone: TimeZone.current.identifier,
            pushToken: push?.token,
            apnsEnvironment: ApnsEnvironment.current,
            notificationsEnabled: push?.isAuthorized ?? false
        )
    }

    // MARK: Start

    /// Seeds the store from the bundle (first launch, or a new bundle), reads the settings, picks
    /// the locale and shows its snapshot.
    func start() async {
        let store = self.store, bundle = self.bundle, manifest = self.manifest, build = client.build
        do {
            let settings = try await store.run { s -> [String: String] in
                if let bundle { try store.seed(from: bundle, manifest: manifest, build: build) }
                _ = try store.ensureDeviceId()
                var out: [String: String] = [:]
                for key in [SettingKey.localeOverride, SettingKey.timeFormat, SettingKey.dismissedRecommendedBuild,
                            SettingKey.pointerProto, SettingKey.pointerMinSupportedBuild, SettingKey.pointerRecommendedBuild, SettingKey.lastSync,
                            SettingKey.pushAsked, SettingKey.suspended] {
                    if let v = try s.setting(key: key) { out[key] = v }
                }
                return out
            }
            localeOverride = settings[SettingKey.localeOverride]
            timeFormat = settings[SettingKey.timeFormat].flatMap(TimeFormat.init(rawValue:))
            dismissedRecommendedBuild = settings[SettingKey.dismissedRecommendedBuild].flatMap(Int.init) ?? 0
            pointerProto = settings[SettingKey.pointerProto].flatMap(Int.init) ?? 0
            pointerMinSupportedBuild = settings[SettingKey.pointerMinSupportedBuild].flatMap(Int.init) ?? 0
            pointerRecommendedBuild = settings[SettingKey.pointerRecommendedBuild].flatMap(Int.init) ?? 0
            lastSync = settings[SettingKey.lastSync].flatMap(Double.init).map(Date.init(timeIntervalSince1970:))
            pushAsked = NotificationAsk.Record(raw: settings[SettingKey.pushAsked])
            suspended = settings[SettingKey.suspended] != nil
            await showLocale(pickLocale(enabled: manifest.locales, defaultLocale: manifest.defaultLocale))
            // The snapshot names the event's current locales; they may differ from the bundle's.
            let picked = pickLocale(enabled: enabledLocales, defaultLocale: snapshot?.event.defaultLocale ?? manifest.defaultLocale)
            if picked != locale { await showLocale(picked) }
            await favorites.reload()
            await reminders.load()
            phase = .ready
            startServices()
        } catch {
            dataLog.error("start: \(String(describing: error), privacy: .public)")
            phase = .failed(String(describing: error))
        }
    }

    /// Starts again after a failed start (a full disk freed, a lock released).
    func retryStart() async {
        guard case .failed = phase else { return }
        phase = .starting
        await start()
        guard phase == .ready, sceneActive else { return }
        setActive(true)
        sceneMoved(to: .active)
    }

    private func pickLocale(enabled: [String], defaultLocale: String) -> String {
        if let o = localeOverride, enabled.contains(o) { return o }
        return LocaleMatch.pick(preferred: preferredLanguages, enabled: enabled, defaultLocale: defaultLocale)
    }

    /// Makes `next` the content locale: the store releases other locales' handles, and its snapshot
    /// and content show.
    private func showLocale(_ next: String) async {
        locale = next
        let store = self.store
        _ = try? await store.run { try $0.setLocale(locale: next) }
        await sale.load(locale: next)
        await loadSnapshot()
    }

    private func loadSnapshot() async {
        let locale = self.locale
        let stored = try? await store.run { try $0.snapshot(locale: locale) }
        guard locale == self.locale else { return }
        if let stored, let decoded = try? JSONDecoder().decode(LayoutSnapshot.self, from: stored.data) {
            snapshot = decoded
            snapshotData = stored.data
            snapshotSource = stored.source
            router.reset(tabIds: decoded.app.map { nav in nav.navigation.tabs.map(\.id) + (nav.navigation.more.isEmpty ? [] : [Router.moreTab]) } ?? [])
        } else {
            dataLog.error("no usable snapshot for \(locale, privacy: .public)")
        }
        updateMoment()
        await readMeasurement()
        await resolve()
        if phase == .ready { servicesInputsChanged() }
    }

    /// After the store opened and after every stored snapshot: its `measurement` may have changed.
    func readMeasurement() async {
        measurement = try? await store.run { try $0.measurement() }
    }

    /// The person's answer to the question, or the settings switch moved.
    func setMeasurement(_ on: Bool) async {
        guard let stats else { return }
        if let next = await stats.setChoice(on) { measurement = next }
        if let held = heldAsk { offerNotifications(at: held) }
    }

    // MARK: Resolving

    /// Re-reads every block's items for the current locale and minute.
    func resolve() async {
        guard let snapshot else { return }
        resolveGeneration += 1
        let generation = resolveGeneration
        let locale = self.locale, now = self.now
        let shown = content
        // Compared off the main actor: content that reads the same (a new minute that moved no
        // session in or out of `now` or `next`) is not handed to the views as new.
        guard let (next, same) = try? await store.run({ store -> (ResolvedContent, Bool) in
            let next = Resolver.resolve(snapshot: snapshot, store: store, locale: locale, now: now)
            return (next, next == shown)
        }) else { return }
        guard generation == resolveGeneration else { return }
        if !same { content = next }
        contentRevision += 1
        // The theme's own font files: those on disk draw at once, the others are fetched. A closed
        // model's theme is not the one shown.
        if !closed { ThemeFontFiles.shared.use(theme.fonts, media: content.media) }
    }

    private func updateMoment() {
        let next = MomentState.evaluate(event, now: now)
        if next != moment { moment = next }
    }

    // MARK: Foreground, background

    /// The scene's phase moved: a session begins in the foreground and ends in the background,
    /// then the pending counters are sent; the background send runs inside a
    /// background task. Inactive (a system sheet, the app switcher) is neither.
    func sceneMoved(to phase: ScenePhase) {
        guard self.phase == .ready, let stats else { return }
        let devices = self.devices
        switch phase {
        case .active:
            stats.foreground { Task { await devices?.sendStats() } }
        case .background:
            let task = BackgroundTask.begin("stats")
            stats.background {
                Task {
                    await devices?.sendStats()
                    await task.end()
                }
            }
        default:
            break
        }
    }

    /// The app came to the foreground: re-check the pointer, sync, tick each minute and hold the
    /// live channel. In the background the channel and the ticks stop.
    func setActive(_ active: Bool) {
        sceneActive = active
        tickTask?.cancel()
        tickTask = nil
        guard active, phase == .ready else {
            updateLive()
            return
        }
        tick()
        Task {
            await sync()
            await refreshSale()
        }
        ticketsCameForward()
        devices?.kick()
        if let push { Task { await push.refreshAuthorization() } }
        tickTask = Task { [weak self] in
            while !Task.isCancelled {
                let wait = 60 - Date().timeIntervalSince1970.truncatingRemainder(dividingBy: 60)
                try? await Task.sleep(for: .seconds(wait + 0.05))
                guard !Task.isCancelled else { return }
                self?.tick()
            }
        }
        updateLive()
    }

    /// openodeon Go shows this model no more: it leaves the foreground, and a round of its still
    /// under way leaves the theme's font files, which are the open model's, as they are.
    func close() {
        closed = true
        setActive(false)
    }

    /// A new minute: `upcoming`, `now`, `next`, `past` and the day, week and month of `today`,
    /// `thisWeek` and `thisMonth` move with it, and so may the moment.
    /// The content is read again only when a block's query filters by `when`, the one filter
    /// that reads the clock; otherwise it stands, and the revision alone tells the views that
    /// query the store themselves (what is on now at a place) to look again.
    private func tick() {
        now = clock()
        updateMoment()
        if snapshot?.screens.contains(where: { $0.blocks.contains { $0.query?.filter?.when != nil } }) == true {
            Task { await resolve() }
        } else {
            contentRevision += 1
        }
    }

    /// The device's network came back: a round that did not succeed runs again, and a reconnect
    /// of the stream that waits is brought forward (the core decides both).
    func networkAvailable() {
        guard phase == .ready else { return }
        if syncer != nil, scheduler.networkAvailable() {
            requested += 1
            Task { await runRounds() }
        }
        live?.networkAvailable()
        if let wallet { Task { await wallet.retryPending() } }
    }

    /// Holds the live channel when the core allows it: in the foreground, with an edition (any
    /// for the draft's channel) and no suspension holding.
    private func updateLive() {
        guard let live else { return }
        let key: String? = snapshot == nil ? nil : draft != nil ? "draft" : event.editionId
        let on = liveAllowed(foreground: tickTask != nil, hasStream: key != nil, answers: answers)
        guard on, let key else { return live.stop() }
        if let draft {
            live.start(key: key) { draft.liveRequest(lastEventId: $0) }
        } else {
            let client = live.client
            live.start(key: key) { client.liveRequest(edition: key, lastEventId: $0) }
        }
    }

    // MARK: Sync

    /// Asks for a round: merged with any request not yet started. Returns the request's
    /// number, which `waitForRound` waits for.
    @discardableResult
    func requestSync(_ request: SyncRequest) -> Int {
        guard syncer != nil else { return completed }
        requested += 1
        if scheduler.request(request: request) { Task { await runRounds() } }
        return requested
    }

    /// One round for the current locale (a full one by default), returning once a round that took
    /// the request has ended. Never throws: offline keeps what is shown.
    func sync(_ request: SyncRequest = syncRequestFull()) async {
        guard syncer != nil else { return }
        await waitForRound(requestSync(request))
    }

    private func waitForRound(_ number: Int) async {
        guard completed < number else { return }
        await withCheckedContinuation { roundWaiters.append((number, $0)) }
    }

    /// Runs rounds while the scheduler has requests.
    private func runRounds() async {
        isSyncing = true
        while let request = scheduler.take() {
            let upTo = requested
            await round(request)
            completed = max(completed, upTo)
            let done = roundWaiters.filter { $0.0 <= completed }
            roundWaiters.removeAll { $0.0 <= completed }
            for (_, waiter) in done { waiter.resume() }
        }
        isSyncing = false
    }

    /// Keeps the protocol the server answered the pointer in, for the gate and the next launches:
    /// one later than the build's forces the update.
    private func keepPointerProto(_ proto: Int) async {
        guard proto != pointerProto else { return }
        pointerProto = proto
        _ = try? await store.run { try $0.setSetting(key: SettingKey.pointerProto, value: String(proto)) }
    }

    /// One round's I/O: the pointer (in Go, the draft) and snapshot when asked, then the feeds
    /// `planFeeds` names. The scheduler folds the reports.
    private func round(_ request: SyncRequest) async {
        guard let syncer else { return }
        // A round starts on the kept API address, whatever the last one fell back to.
        syncer.client.address.clearOverride()
        let locale = self.locale
        var pointer = PointerReport.notAsked
        var snapshotChanged = false
        var heads: [String: String] = [:]
        var reports: [FeedReport] = []
        if request.pointer {
            do {
                if let draft {
                    snapshotChanged = try await fetchDraft(draft, locale: locale)
                } else {
                    let outcome = try await syncer.checkPointer(locale: locale)
                    await keepPointerProto(outcome.pointer.proto)
                    // Only when the server names other builds: the gate, and with it the root
                    // view, is read again for each assignment.
                    if outcome.pointer.minSupportedBuild != pointerMinSupportedBuild || outcome.pointer.recommendedBuild != pointerRecommendedBuild {
                        pointerMinSupportedBuild = outcome.pointer.minSupportedBuild
                        pointerRecommendedBuild = outcome.pointer.recommendedBuild
                        let min = String(outcome.pointer.minSupportedBuild), rec = String(outcome.pointer.recommendedBuild)
                        _ = try? await store.run {
                            try $0.setSetting(key: SettingKey.pointerMinSupportedBuild, value: min)
                            try $0.setSetting(key: SettingKey.pointerRecommendedBuild, value: rec)
                        }
                    }
                    snapshotChanged = outcome.snapshotChanged
                    heads = outcome.pointer.heads ?? [:]
                }
                pointer = .checked(snapshotChanged: snapshotChanged)
            } catch {
                syncLog.notice("sync skipped: \(String(describing: error), privacy: .public)")
                if isPreview, let e = error as? SyncError, e.endsPreview { onPreviewEnded(e) }
                if case SyncError.otherProtocol(let proto) = error { await keepPointerProto(proto) }
                pointer = .failed(failure: callFailure(error))
            }
        }
        var pointerFailed = false
        if case .failed = pointer { pointerFailed = true }
        if !pointerFailed, locale == self.locale {
            let reread = snapshotStale
            snapshotStale = false
            if snapshotChanged || reread { await loadSnapshot() }
            if let snapshot, let edition = snapshot.event.editionId {
                let needed = feedPlan()
                // The store's cursors, read after the round's snapshot was stored: a feed at
                // its head in the pointer is not read.
                let since: [String: String] = heads.isEmpty ? [:] : ((try? await store.run { s in
                    try needed.reduce(into: [String: String]()) { cursors, feed in
                        cursors[feed] = try s.since(locale: locale, collection: feed)
                    }
                }) ?? [:])
                let feeds = planFeeds(
                    needed: needed, request: request, snapshotChanged: snapshotChanged,
                    heads: heads, since: since)
                reports = await syncer.syncFeeds(feeds, locale: locale, edition: edition)
                if needed.contains("maps") {
                    let changed = reports.filter { $0.outcome == .changed }.map(\.feed)
                    reports += await mapsChanged(changed, locale: locale, edition: edition)
                }
                // The other editions the snapshot lists: their feeds that differ by edition, by
                // cursor. The pointer's heads are the snapshot's edition's and say nothing of them,
                // and the app draws no map of theirs, so they come after the map's own handling.
                let listed = ((try? await store.run { try $0.editions(locale: locale) }) ?? []).map(\.id)
                let others = planEditionFeeds(needed: needed, editions: listed, request: request, snapshotChanged: snapshotChanged)
                if !others.isEmpty { reports += await syncer.syncFeeds(others, locale: locale) }
            }
        }
        let result = scheduler.finish(pointer: pointer, feeds: reports)
        if result.editionMoved { snapshotStale = true }
        isOffline = result.offline
        takeAnswers(result.answers)
        if !result.changed.isEmpty, locale == self.locale {
            if result.changed.contains("ticket-types") { await sale.load(locale: locale) }
            await resolve()
            reminders.setNeedsReschedule()
        } else if !pointerFailed, !closed {
            // The content stands: a font file of the theme that could not be fetched is asked again.
            ThemeFontFiles.shared.fetchMissing()
        }
        if !pointerFailed {
            lastSync = clock()
            let stamp = String(clock().timeIntervalSince1970)
            _ = try? await store.run { try $0.setSetting(key: SettingKey.lastSync, value: stamp) }
        }
        // The language changed during the round; the new one gets its own.
        if locale != self.locale { requestSync(syncRequestFull()) }
        syncLog.notice("round \(locale, privacy: .public): \(result.changed.count) changed, \(result.failed.count) failed")
        updateLive()
    }

    /// What the server's answers say beyond content (the core's `AnswerUpdate`): `503
    /// organization_suspended` is the maintenance screen with the app's own text, kept in the
    /// store's settings so a restart offline shows it too.
    func takeAnswers(_ update: AnswerUpdate) {
        let before = answers
        let after = applyAnswers(answers: before, update: update)
        guard after != before else { return }
        if after.suspended != before.suspended {
            suspended = after.suspended
            let value: String? = after.suspended ? "1" : nil
            Task { _ = try? await store.run { try $0.setSetting(key: SettingKey.suspended, value: value) } }
            syncLog.notice("\(after.suspended ? "organization suspended: content hidden" : "organization no longer suspended", privacy: .public)")
        }
        updateLive()
    }

    /// Stores the draft of `locale` when it is not the stored one. Says whether it was stored.
    private func fetchDraft(_ draft: DraftClient, locale: String) async throws -> Bool {
        let store = self.store
        let stored = try await store.run { try $0.snapshotName(locale: locale) }
        guard case .snapshot(let name, let data) = try await draft.fetch(locale: locale, stored: stored) else { return false }
        _ = try await store.run { try $0.putSnapshot(locale: locale, name: name, data: data) }
        syncLog.notice("draft \(name.prefix(12), privacy: .public) stored for \(locale, privacy: .public)")
        if stored != nil { draftUpdates += 1 }
        return true
    }

    // MARK: Settings

    /// A locale picked in settings, or nil to follow the device. Switching shows the locale's
    /// stored content at once and syncs it.
    func setLocaleOverride(_ next: String?) async {
        localeOverride = next
        let value = next
        _ = try? await store.run { try $0.setSetting(key: SettingKey.localeOverride, value: value) }
        let picked = pickLocale(enabled: enabledLocales, defaultLocale: snapshot?.event.defaultLocale ?? manifest.defaultLocale)
        guard picked != locale else { return }
        await showLocale(picked)
        await sync()
    }

    /// The clock picked in settings, or nil for the language's own. Reminders already set say
    /// their time on it too.
    func setTimeFormat(_ next: TimeFormat?) async {
        timeFormat = next
        let value = next?.rawValue
        _ = try? await store.run { try $0.setSetting(key: SettingKey.timeFormat, value: value) }
        reminders.setNeedsReschedule()
    }

    /// The device languages changed.
    func preferredLanguagesChanged(_ preferred: [String]) async {
        preferredLanguages = preferred
        let picked = pickLocale(enabled: enabledLocales, defaultLocale: snapshot?.event.defaultLocale ?? manifest.defaultLocale)
        guard picked != locale else { return }
        await showLocale(picked)
        await sync()
    }

    func dismissRecommendedUpdate() {
        guard case .recommendUpdate(let build) = gate else { return }
        dismissedRecommendedBuild = build
        let raw = String(build)
        Task { _ = try? await store.run { try $0.setSetting(key: SettingKey.dismissedRecommendedBuild, value: raw) } }
    }
}

/// Reads the store for one locale off the main actor: detail screens and search.
struct ContentReader: Sendable {
    let store: ContentStore
    let locale: String
    let event: EventInfo
    let now: Date

    func read<T: Sendable>(_ body: @escaping @Sendable (Store, String) -> T) async -> T? {
        let locale = self.locale
        return try? await store.run { body($0, locale) }
    }
}

extension EnvironmentValues {
    @Entry var reader: ContentReader? = nil
}
