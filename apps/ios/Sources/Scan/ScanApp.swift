import Network
import OpenodeonCore
import SwiftUI
import UIKit

/// openodeon Scan: check-in at the door. Pairs with a code or an invite link from the admin, syncs
/// its lists, and scans tickets online first or on the device (CONTRACT.md, "openodeon Scan").
@main
struct ScanApp: App {
    @State private var root = ScanRoot()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ScanRootView(root: root)
                .environment(\.strings, root.strings)
                .task { await root.open() }
                .onOpenURL { url in Task { await root.open(link: url) } }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { Task { await root.model?.foreground() } }
                }
        }
    }
}

/// Opens the store, then runs the model's rounds: a sync every minute while paired (not while
/// the manual offline switch is on), and one when the connection comes back.
@MainActor
@Observable
final class ScanRoot {
    private(set) var model: ScanModel?
    private(set) var failure: String?
    let strings = Strings(localeIdentifier: Bundle.main.preferredLocalizations.first ?? "en")
    private let feedback = ScanFeedback()
    private let path = NWPathMonitor()
    private var timer: Task<Void, Never>?
    private var connected = true
    /// The address that launched the app, until the model is there to take it.
    private var link: URL?

    /// The app was opened with an address (an invite link's): the model's to judge.
    func open(link: URL) async {
        guard let model else {
            self.link = link
            return
        }
        await model.open(link: link)
    }

    func open() async {
        guard model == nil else { return }
        // A test run hosted by this app builds its own models.
        if ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil { return }
        do {
            let core = try await ScanCore.open(path: try ScanCore.defaultPath())
            let info = Bundle.main.infoDictionary ?? [:]
            let model = ScanModel(
                core: core, transport: URLSessionTransport(), tokens: KeychainTokenStore(), strings: strings,
                platform: "ios \(UIDevice.current.systemVersion)",
                appVersion: info["CFBundleShortVersionString"] as? String ?? "0.0.0"
            )
            model.signals = feedback
            self.model = model
            if let link {
                self.link = nil
                await model.open(link: link)
            }
            await model.start()
            watch(model)
        } catch {
            failure = String(describing: error)
        }
    }

    private func watch(_ model: ScanModel) {
        path.pathUpdateHandler = { [weak self] path in
            let now = path.status == .satisfied
            Task { @MainActor in
                guard let self else { return }
                let back = now && !self.connected
                self.connected = now
                if back { await model.sync() }
            }
        }
        path.start(queue: .main)
        timer = Task {
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                if model.phase == .ready, !model.manualOffline { await model.sync() }
            }
        }
    }
}

struct ScanRootView: View {
    let root: ScanRoot
    @Environment(\.strings) private var t

    var body: some View {
        if let model = root.model {
            ScanPhaseView(model: model)
        } else if let failure = root.failure {
            ContentUnavailableView(t("app.scan.openFailed"), systemImage: "exclamationmark.triangle", description: Text(failure))
        } else {
            ProgressView()
        }
    }
}

struct ScanPhaseView: View {
    let model: ScanModel
    @Environment(\.strings) private var t

    var body: some View {
        @Bindable var model = model
        switch model.phase {
        case .starting:
            ProgressView()
        case .pairing:
            PairingView(model: model)
        case .ready:
            NavigationStack {
                ListsView(model: model)
            }
            .alert(t("app.scan.link.paired.title"), isPresented: $model.linkWhilePaired) {
                // The system's alert: its button carries no element id, a flow taps it by its text.
                Button(t("app.scan.done")) {}
            } message: {
                Text(t("app.scan.link.paired.body"))
            }
        }
    }
}
