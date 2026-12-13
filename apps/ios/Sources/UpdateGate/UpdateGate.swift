import OpenodeonCore
import SwiftUI

/// The operational controls and the server's answers as the app applies them: the core's
/// `appGate`, in its order. A build below `minSupportedBuild` is forced to update; while the event's organization is suspended the
/// maintenance screen shows the app's own text; a build below `recommendedBuild` is asked to,
/// once per recommended build; maintenance mode shows its message instead of the app.
enum UpdateGate {
    enum Decision: Equatable {
        case open
        case forceUpdate
        case recommendUpdate(build: Int)
        /// An empty `message`: the app's own text.
        case maintenance(message: String)
    }

    static func evaluate(_ controls: GateControls) -> Decision {
        switch appGate(controls: controls) {
        case .open: .open
        case .forceUpdate: .forceUpdate
        case .recommendUpdate(let build): .recommendUpdate(build: Int(build))
        case .maintenance(let message): .maintenance(message: message ?? "")
        }
    }

    /// The store page of this app, when the build names it (`OdeonAppStoreID` in Info.plist, which
    /// a build has once its app exists in App Store Connect).
    static var storeURL: URL? {
        guard let id = Bundle.main.object(forInfoDictionaryKey: "OdeonAppStoreID") as? String, !id.isEmpty else { return nil }
        return storePage(id: id)
    }

    static func storePage(id: String) -> URL? { URL(string: "itms-apps://apps.apple.com/app/id\(id)") }

    /// The store page of a build that does not name it: the App Store's own lookup by bundle id,
    /// in the device's storefront. Nil when the store does not list the app there or does not answer.
    static func lookUpStoreURL(session: URLSession = .shared) async -> URL? {
        guard let bundleID = Bundle.main.bundleIdentifier, var query = URLComponents(string: "https://itunes.apple.com/lookup") else { return nil }
        query.queryItems = [URLQueryItem(name: "bundleId", value: bundleID)]
        if let region = Locale.current.region?.identifier {
            query.queryItems?.append(URLQueryItem(name: "country", value: region))
        }
        guard let url = query.url, let (data, _) = try? await session.data(from: url) else { return nil }
        return storePage(lookup: data)
    }

    /// The first app of a lookup answer (`{ "results": [{ "trackId": 123 }] }`).
    static func storePage(lookup data: Data) -> URL? {
        struct Answer: Decodable {
            struct App: Decodable { let trackId: Int }
            let results: [App]
        }
        guard let app = (try? JSONDecoder().decode(Answer.self, from: data))?.results.first else { return nil }
        return storePage(id: String(app.trackId))
    }

    /// Where the Update button goes when nothing names the app's page: the App Store's search for
    /// its name. A forced update never leaves someone without a way to the store.
    static var storeSearchURL: URL? {
        let name = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
            ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? ""
        guard var search = URLComponents(string: "itms-apps://apps.apple.com/search") else { return nil }
        search.queryItems = [URLQueryItem(name: "term", value: name)]
        return search.url
    }
}

/// A full-screen gate: forced update or maintenance.
struct GateScreen: View {
    enum Kind: Equatable {
        case forceUpdate
        case maintenance(String)
    }

    let kind: Kind
    var onRetry: () async -> Void = {}
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.openURL) private var openURL
    @State private var retrying = false
    @State private var storeURL = UpdateGate.storeURL

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            Image(systemName: isForce ? "arrow.down.app.fill" : "wrench.and.screwdriver.fill")
                .font(.system(size: 44, weight: .semibold))
                .foregroundStyle(theme.colors.onPrimary)
                .frame(width: 96, height: 96)
                .background(theme.colors.primary.gradient, in: .rect(cornerRadius: 28, style: .continuous))
                .accessibilityHidden(true)
            Text(title).font(theme.font(.title2, .bold)).multilineTextAlignment(.center)
                .accessibilityAddTraits(.isHeader)
            Text(message).font(theme.font(.body)).foregroundStyle(theme.colors.muted).multilineTextAlignment(.center)
            Spacer()
            if isForce {
                Button {
                    if let url = storeURL ?? UpdateGate.storeSearchURL { openURL(url) }
                } label: {
                    Text(t("app.update.button")).font(theme.font(.headline)).frame(maxWidth: .infinity).padding(.vertical, 14)
                }
                .primaryProminentButton()
                .accessibilityIdentifier("gate.update")
                .task { if storeURL == nil { storeURL = await UpdateGate.lookUpStoreURL() } }
            } else {
                Button {
                    retrying = true
                    Task { await onRetry(); retrying = false }
                } label: {
                    Group {
                        if retrying { ProgressView() } else { Text(t("app.retry")) }
                    }
                    .font(theme.font(.headline)).frame(maxWidth: .infinity).padding(.vertical, 14)
                }
                .primaryProminentButton()
                .disabled(retrying)
                .accessibilityIdentifier("gate.retry")
            }
        }
        .padding(28)
        .foregroundStyle(theme.colors.text)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.colors.background.ignoresSafeArea())
        .accessibilityIdentifier(isForce ? "gate.forceUpdate" : "gate.maintenance")
    }

    private var isForce: Bool { kind == .forceUpdate }
    private var title: String { isForce ? t("app.update.title") : t("app.maintenance.title") }
    private var message: String {
        switch kind {
        case .forceUpdate: t("app.update.required.body")
        case .maintenance(let m): m.isEmpty ? t("app.maintenance.default") : m
        }
    }
}

/// The soft prompt for a recommended build: a sheet that can be dismissed.
struct RecommendUpdateSheet: View {
    var onLater: () -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.openURL) private var openURL
    @State private var storeURL = UpdateGate.storeURL

    var body: some View {
        VStack(spacing: 16) {
            Image(systemName: "sparkles")
                .font(.system(size: 30, weight: .semibold))
                .foregroundStyle(theme.colors.primaryIcon)
                .padding(.top, 28)
                .accessibilityHidden(true)
            Text(t("app.update.available.title")).font(theme.font(.title3, .bold)).multilineTextAlignment(.center)
            Text(t("app.update.available.body")).foregroundStyle(theme.colors.muted).multilineTextAlignment(.center)
            Spacer(minLength: 8)
            if let url = storeURL {
                Button {
                    openURL(url)
                    onLater()
                } label: {
                    Text(t("app.update.button")).font(theme.font(.headline)).frame(maxWidth: .infinity).padding(.vertical, 12)
                }
                .primaryProminentButton()
            }
            Button(t("app.update.later"), action: onLater)
                .font(theme.font(.headline))
                .padding(.bottom, 12)
                .accessibilityIdentifier("gate.later")
        }
        .padding(.horizontal, 24)
        .task { if storeURL == nil { storeURL = await UpdateGate.lookUpStoreURL() } }
        .presentationDetents([.medium])
        .presentationBackground(theme.colors.background)
    }
}
