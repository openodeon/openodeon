import SwiftUI
import UIKit
import UserNotifications

@main
struct OpenodeonApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    #if !ODEON_GO
    @State private var launch: AppLaunch?
    /// The build's launch image is still inside its least time (`BuiltLaunchScreen.shown`).
    @State private var launchHeld = BuiltLaunchScreen.view()?.image != nil
    #endif
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            #if ODEON_GO
            // openodeon Go: the same shell, opened on a draft by a link.
            GoRoot()
            #else
            Group {
                switch launch?.state {
                case .open(let model)?:
                    RootView(model: model, launchHeld: launchHeld)
                        .task {
                            await model.start()
                            model.setActive(scenePhase == .active)
                            model.sceneMoved(to: scenePhase)
                        }
                        .onChange(of: scenePhase) { _, phase in
                            model.setActive(phase == .active)
                            model.sceneMoved(to: phase)
                        }
                        .onReceive(NotificationCenter.default.publisher(for: NSLocale.currentLocaleDidChangeNotification)) { _ in
                            Task { await model.preferredLanguagesChanged(Locale.preferredLanguages) }
                        }
                case .failed?:
                    let strings = Strings(localeIdentifier: Bundle.main.preferredLocalizations.first ?? "en", region: Locale.current.region?.identifier)
                    StartFailedView { await launch?.open() }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .environment(\.strings, strings)
                        .environment(\.locale, strings.locale)
                        .environment(\.layoutDirection, .leftToRight)
                case .opening?, nil:
                    // The system's launch screen stays up, in the app's own drawing of it.
                    if let launchScreen = BuiltLaunchScreen.view() { launchScreen } else { Color.clear }
                }
            }
            .task { await ensureLaunch()?.open() }
            .task {
                guard launchHeld else { return }
                try? await Task.sleep(for: BuiltLaunchScreen.shown)
                launchHeld = false
            }
            // A scheme link, or the Smart App Banner's `app-argument` (an app link).
            .onOpenURL { ensureLaunch()?.openURL($0) }
            // A universal link: an app link on one of the build's link hosts.
            .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                if let url = activity.webpageURL { ensureLaunch()?.openURL(url) }
            }
            #endif
        }
    }

    #if !ODEON_GO
    /// The launch, made on first use: a link that launched the app may arrive before the first
    /// `task`. The launch holds it until the model exists, and the model until its content shows.
    private func ensureLaunch() -> AppLaunch? {
        if let launch { return launch }
        guard !Self.isUnitTestHost else { return nil }
        let made = AppLaunch()
        launch = made
        return made
    }
    #endif

    /// Unit tests build their own models; the host app stays idle.
    static var isUnitTestHost: Bool {
        ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
    }

    /// The bundle's manifest names the server and the event (by its id). Launch arguments override
    /// them for development: `-OdeonApiURL <url>`, `-OdeonEvent <event id>`, and `-OdeonOffline YES`
    /// never syncs. Without `-OdeonApiURL` the server is the address the app moved to for the event,
    /// else the manifest's (`ApiAddress`).
    /// In debug builds `-OdeonNow <RFC 3339 instant>` starts the app's clock at that instant, to see
    /// the event's days before they come.
    static func launchManifest() -> (manifest: BundleManifest, api: ApiAddress?) {
        // The bundle is part of the build: a missing manifest is a broken build, not a runtime state.
        var manifest: BundleManifest
        do {
            manifest = try BundledContent.main.manifest()
        } catch {
            fatalError("The bundle's manifest does not read: \(error)")
        }
        let defaults = UserDefaults.standard
        if let event = defaults.string(forKey: "OdeonEvent") { manifest.event = event }
        let launch = defaults.string(forKey: "OdeonApiURL")
        let api = (ApiAddress.parse(manifest.apiUrl) ?? launch.flatMap(ApiAddress.parse)).map {
            ApiAddress(event: manifest.event, bundled: $0, install: manifest.installApiUrl.flatMap(ApiAddress.parse),
                       defaults: defaults, launchArgument: launch)
        }
        return (manifest, api)
    }

    /// The model over the opened store, with the server at `api` unless `-OdeonOffline`.
    static func makeModel(store: ContentStore, manifest: BundleManifest, api: ApiAddress?) -> AppModel {
        let bundle = BundledContent.main
        let defaults = UserDefaults.standard
        let offline = defaults.bool(forKey: "OdeonOffline")
        let address = offline ? nil : api
        let client = address.map { SyncClient.live(address: $0) }
        let devices = client.map {
            DeviceSync(client: DeviceClient(address: $0.address, client: $0.client, session: $0.session),
                       store: store, identities: KeychainIdentityStore(eventId: manifest.event))
        }
        return AppModel(
            store: store,
            bundle: bundle,
            manifest: manifest,
            syncer: client.map { Syncer(client: $0, store: store, event: manifest.event) },
            live: client.map { LiveChannel(client: $0) },
            devices: devices,
            push: PushCenter.shared,
            clock: launchClock()
        )
    }

    /// The app's clock: the device's, or in debug builds from `-OdeonNow`.
    static func launchClock() -> @Sendable () -> Date {
        #if DEBUG
        if let start = EventTime.parse(UserDefaults.standard.string(forKey: "OdeonNow")) {
            let shift = start.timeIntervalSinceNow
            return { Date().addingTimeInterval(shift) }
        }
        #endif
        return { Date() }
    }
}

#if !ODEON_GO
/// Opens the event's store off the main thread, then makes the model. An open that fails (a lock
/// held, an I/O error, a full disk: nothing was deleted) shows the failed start with a retry.
@MainActor
@Observable
final class AppLaunch {
    enum State {
        case opening
        case open(AppModel)
        case failed
    }

    private(set) var state = State.opening
    @ObservationIgnored private var pendingURLs: [URL] = []
    @ObservationIgnored private var opening = false

    func open() async {
        if case .open = state { return }
        guard !opening else { return }
        opening = true
        defer { opening = false }
        state = .opening
        let (manifest, api) = OpenodeonApp.launchManifest()
        let event = manifest.event
        do {
            let store = try await Task.detached(priority: .userInitiated) { try ContentStore.open(event: event) }.value
            let model = OpenodeonApp.makeModel(store: store, manifest: manifest, api: api)
            state = .open(model)
            for url in pendingURLs { model.openURL(url) }
            pendingURLs = []
        } catch {
            dataLog.error("store not opened: \(String(describing: error), privacy: .public)")
            state = .failed
        }
    }

    /// A link: to the model, or held until it exists.
    func openURL(_ url: URL) {
        if case .open(let model) = state { model.openURL(url) } else { pendingURLs.append(url) }
    }
}
#endif

/// The notification center's delegate is set before launch finishes, so a tap that launched the
/// app reaches `PushCenter`; APNs answers the token request here. openodeon Go has no notifications
/// of any kind and leaves the notification center alone.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        #if !ODEON_GO
        if !OpenodeonApp.isUnitTestHost {
            UNUserNotificationCenter.current().delegate = PushCenter.shared
        }
        #endif
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        MainActor.assumeIsolated { PushCenter.shared.didRegister(token: deviceToken) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        MainActor.assumeIsolated { PushCenter.shared.didFailToRegister(error) }
    }
}
