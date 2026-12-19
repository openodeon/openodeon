import CryptoKit
import Foundation
import OpenodeonCore

/// What `scripts/bundle-content.sh` wrote into `Bundle/manifest.json`.
struct BundleManifest: Codable, Sendable, Equatable {
    var apiUrl: String
    /// The install's own API address when `apiUrl` is on the event's domain: where a round falls
    /// back when that domain does not answer or no longer leads to the install.
    var installApiUrl: String?
    /// The event's id (a uuid), which names it on the server, in the store's file name and in the
    /// device identity's Keychain item.
    var event: String
    var defaultLocale: String
    /// Every enabled locale of the event, each a folder with `snapshot.json` and one complete
    /// response per feed (`sessions.json`, ..., `collection-<key>.json`).
    var locales: [String]
    /// The bundled feeds (`collection:<key>` for a custom collection); absent: every file there.
    var feeds: [String]?
    /// The bundled maps' app styles (`map-styles/<name>.json`), whose files are at `map-tiles/` and
    /// `media/`; absent without maps.
    var mapStyles: [String]?
    /// The openodeon release the app is built from and where its source is (LICENSE-APP-STORE),
    /// which Settings › About shows and opens. Absent in openodeon Go, which bundles nothing.
    var source: BundleSource?
}

/// `source` of the bundle's manifest: the openodeon release (`0.4.0`, or a commit's first 12 hex
/// digits while unreleased) and the address of its exact source.
struct BundleSource: Codable, Sendable, Equatable {
    var release: String
    var url: String
}

/// The content a build ships with, so a fresh install works offline in every locale.
struct BundledContent: Sendable {
    let dir: URL

    static var main: BundledContent { BundledContent(dir: Bundle.main.bundleURL.appending(path: "Bundle")) }

    func manifest() throws -> BundleManifest {
        try JSONDecoder().decode(BundleManifest.self, from: Data(contentsOf: dir.appending(path: "manifest.json")))
    }

    func snapshot(locale: String) throws -> Data {
        try Data(contentsOf: dir.appending(path: locale).appending(path: "snapshot.json"))
    }

    /// Every bundled feed response of a locale: the manifest's feeds, else every file but the snapshot.
    func feeds(locale: String, names: [String]? = nil) throws -> [Data] {
        let folder = dir.appending(path: locale)
        if let names {
            return try names.map { try Data(contentsOf: folder.appending(path: "\($0.replacingOccurrences(of: ":", with: "-")).json")) }
        }
        let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        return try files
            .filter { $0.pathExtension == "json" && $0.lastPathComponent != "snapshot.json" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
            .map { try Data(contentsOf: $0) }
    }
}

/// The offline store of the event: one SQLite file holding every locale's snapshot and
/// feeds, the favorites and the app's settings. Its methods are synchronous; `run` calls them off
/// the main actor.
final class ContentStore: Sendable {
    let store: Store
    /// Where the maps' offline files are kept (`map-tiles/`, `media/`), beside the
    /// store's file; nil keeps none (tests).
    let mapFilesDirectory: URL?

    init(store: Store, mapFilesDirectory: URL? = nil) {
        self.store = store
        self.mapFilesDirectory = mapFilesDirectory
    }

    /// Opens (or creates) the store of `event` in Application Support. A file the store cannot use
    /// is rebuilt empty, and the bundle seeds it again. Throws `StoreError.Unavailable` when the
    /// file cannot be opened now (a lock, I/O, a full disk); nothing was deleted. Blocks: call it
    /// off the main thread. The directory is left out of backups and device transfers: the bundle
    /// and the server fill it again, and the device identity it names stays on this device.
    static func open(event: String, in directory: URL? = nil) throws -> ContentStore {
        var base = directory ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appending(path: "Openodeon")
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        try? base.setResourceValues(excluded)
        let safe = event.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) || $0 == "-" ? String($0) : "_" }.joined()
        let store = try Store.open(path: base.appending(path: "\(safe).sqlite").path)
        if let why = store.recovery() {
            dataLog.notice("store rebuilt: \(why, privacy: .public)")
        }
        return ContentStore(store: store, mapFilesDirectory: base.appending(path: "\(safe)-map", directoryHint: .isDirectory))
    }

    func run<T: Sendable>(_ body: @escaping @Sendable (Store) throws -> T) async throws -> T {
        try await Task.detached(priority: .userInitiated) { [store] in try body(store) }.value
    }

    /// Seeds every bundled locale whose bundle is not in the store yet. The bundle id is the build
    /// and the snapshot's name, so a new build or new bundled content seeds again (the store keeps
    /// newer synced records).
    nonisolated func seed(from bundle: BundledContent, manifest: BundleManifest, build: Int) throws {
        for locale in manifest.locales {
            let snapshot = try bundle.snapshot(locale: locale)
            let id = "\(build)/\(Self.sha256(snapshot))"
            guard try store.seededBundle(locale: locale) != id else { continue }
            let seeded = try store.seed(locale: locale, bundleId: id, snapshot: snapshot, feeds: try bundle.feeds(locale: locale, names: manifest.feeds))
            dataLog.notice("seeded \(locale, privacy: .public) from the bundle: \(seeded)")
        }
        if let dir = mapFilesDirectory, !(manifest.mapStyles ?? []).isEmpty {
            MapFiles.seed(from: bundle, manifest: manifest, store: store, directory: dir)
        }
    }

    /// The device id favorites are written with (last writer wins across devices). Made here once;
    /// server registration takes it over.
    nonisolated func ensureDeviceId() throws -> String {
        if let id = try store.deviceId() { return id }
        let id = UUID().uuidString.lowercased()
        try store.setDeviceId(id: id)
        return id
    }

    static func sha256(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
}

/// Keys of the store's settings table the app writes.
enum SettingKey {
    /// A locale the person picked in settings; absent: follow the device languages.
    static let localeOverride = "odeon.localeOverride"
    /// The clock the person picked in settings (`12` or `24`); absent: the language's own.
    static let timeFormat = "odeon.timeFormat"
    /// The recommended build whose prompt was dismissed.
    static let dismissedRecommendedBuild = "odeon.dismissedRecommendedBuild"
    /// The last pointer's protocol and build numbers, so the gates hold offline.
    static let pointerProto = "odeon.pointerProto"
    static let pointerMinSupportedBuild = "odeon.pointerMinSupportedBuild"
    static let pointerRecommendedBuild = "odeon.pointerRecommendedBuild"
    /// When a sync round last finished, in epoch seconds.
    static let lastSync = "odeon.lastSync"
    /// `1` while the server answers `503 organization_suspended`.
    static let suspended = "odeon.suspended"
    /// The `DeviceState` last sent to the server, as JSON, and when, in epoch seconds.
    static let deviceSent = "odeon.device.sent"
    static let devicePatchedAt = "odeon.device.patchedAt"
    /// How often the notification sheet showed and when last (`NotificationAsk.Record.raw`).
    static let pushAsked = "odeon.push.asked"
    /// `1` once the first launch asked the server for the target of an app link.
    static let linkClaimed = "odeon.link.claimed"
    /// Minutes before a favorited session its reminder shows; `0` is off.
    static let reminderLead = "odeon.reminders.leadMinutes"
}
