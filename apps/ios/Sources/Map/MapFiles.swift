import Foundation
import Network
import OpenodeonCore

/// The map's sprite and glyphs, bundled from `packages/map-style/assets` (project.yml): what an
/// `app` style's `odeon://map/` URLs become.
enum MapAssets {
    static var url: URL { Bundle.main.bundleURL.appending(path: "assets", directoryHint: .isDirectory) }
    /// The text of the system's location prompt, which scripts/apply-tenant.sh writes into the
    /// Info.plist in every locale (NSLocationWhenInUseUsageDescription).
    static let locationUsage = "app.map.locationUsage"
}

/// What the network costs, as the system sees the current path.
struct NetworkCost: Sendable, Equatable {
    /// Cellular, or a personal hotspot.
    var expensive = false
    /// Low Data Mode.
    var constrained = false

    static let free = NetworkCost()
}

/// The device's current path, kept up to date off the main actor. `becameAvailable` is posted when
/// the path is satisfied again after it was not.
final class NetworkMonitor: Sendable {
    static let shared = NetworkMonitor()
    static let becameAvailable = Notification.Name("com.openodeon.network.becameAvailable")
    private let monitor = NWPathMonitor()
    private let state = Locked(NetworkCost.free)
    private let satisfied = Locked(true)

    private init() {
        let state = self.state, satisfied = self.satisfied
        monitor.pathUpdateHandler = { path in
            state.set(NetworkCost(expensive: path.isExpensive, constrained: path.isConstrained))
            let now = path.status == .satisfied
            let before = satisfied.get()
            satisfied.set(now)
            if now, !before { NotificationCenter.default.post(name: Self.becameAvailable, object: nil) }
        }
        monitor.start(queue: DispatchQueue(label: "com.openodeon.network"))
    }

    var cost: NetworkCost { state.get() }
}

/// A value behind a lock.
final class Locked<T: Sendable>: @unchecked Sendable {
    private var value: T
    private let lock = NSLock()
    init(_ value: T) { self.value = value }
    func get() -> T { lock.withLock { value } }
    func set(_ v: T) { lock.withLock { value = v } }
}

/// The files a map draws offline (CONTRACT.md "The map"): the app styles the `maps` feed
/// names, the tile files and the overlay images they name, kept under one directory per event
/// store (`map-tiles/<path>`, `media/<path>`), while the store remembers which are complete.
///
/// Policy (when the files are fetched):
/// - Styles are small and always fetched after a sync that brought maps, whatever the network.
/// - Tile files (up to 64 MB, a festival ground about 4 MB) and overlay images are fetched in the
///   background only on a network that is neither expensive (cellular, hotspot) nor in Low Data
///   Mode. Until then the map draws them from the API, as MapLibre needs them.
/// - Opening a map fetches its files on an expensive network too (someone is looking at it, and
///   MapLibre reads the same bytes anyway), but never in Low Data Mode.
/// - A file is fetched in byte ranges into `<path>.part`, so an interrupted download resumes where
///   it stopped, then renamed into place and recorded. A disk without room for it stops the round
///   (the partial file is removed) and the map keeps drawing from the API.
actor MapFiles {
    enum Trigger: Sendable {
        /// After a sync round: the background policy.
        case sync
        /// The map screen was opened.
        case opened
    }

    struct Outcome: Sendable, Equatable {
        var styles: [String] = []
        var downloaded: [String] = []
        /// Files left for a cheaper network.
        var deferred: [String] = []
        var failed: [String] = []
        var deleted: [String] = []
        var outOfSpace = false
    }

    let directory: URL
    let client: SyncClient
    let store: ContentStore
    let network: @Sendable () -> NetworkCost
    /// Free bytes on the files' volume; nil when unknown.
    let freeSpace: @Sendable (URL) -> Int64?
    /// Bytes asked for per range request.
    let chunk: Int
    /// Room kept free beside a file, so the app never fills the disk.
    let reserve: Int64

    private var running = false
    private var again: Trigger?

    init(directory: URL, client: SyncClient, store: ContentStore,
         network: @escaping @Sendable () -> NetworkCost = { NetworkMonitor.shared.cost },
         freeSpace: @escaping @Sendable (URL) -> Int64? = MapFiles.availableCapacity,
         chunk: Int = 4 << 20, reserve: Int64 = 50 << 20) {
        self.directory = directory
        self.client = client
        self.store = store
        self.network = network
        self.freeSpace = freeSpace
        self.chunk = chunk
        self.reserve = reserve
    }

    /// The `file://` URL of the directory, as `MapStyleLocations.files` takes it.
    nonisolated var filesURL: String { directory.absoluteString }

    nonisolated var apiBase: String {
        var s = client.baseURL.absoluteString
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }

    /// Where an app style draws from, online or from this directory.
    nonisolated var locations: MapStyleLocations {
        MapStyleLocations(assets: MapAssets.url.absoluteString, apiBase: apiBase, files: filesURL)
    }

    static func availableCapacity(_ url: URL) -> Int64? {
        let values = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return values?.volumeAvailableCapacityForImportantUsage
    }

    /// One round of the plan: styles, then downloads (as the policy allows), then deletions. A call
    /// while a round runs is folded into one more round after it.
    @discardableResult
    func run(_ trigger: Trigger) async -> Outcome {
        if running {
            if again == nil || trigger == .opened { again = trigger }
            return Outcome()
        }
        running = true
        var outcome = await round(trigger)
        while let next = again {
            again = nil
            let more = await round(next)
            outcome.styles += more.styles
            outcome.downloaded += more.downloaded
            outcome.deferred = more.deferred
            outcome.failed += more.failed
            outcome.deleted += more.deleted
            outcome.outOfSpace = outcome.outOfSpace || more.outOfSpace
        }
        running = false
        return outcome
    }

    private func round(_ trigger: Trigger) async -> Outcome {
        var outcome = Outcome()
        let store = self.store.store
        let base = apiBase
        guard var plan = try? store.mapFiles(apiBase: base) else { return outcome }
        for name in plan.styles {
            do {
                let data = try await get(client.url("map-styles/\(name)", query: [:]))
                try store.putMapStyle(name: name, data: data)
                outcome.styles.append(name)
            } catch {
                mapLog.notice("map style \(name.prefix(12), privacy: .public) not fetched: \(String(describing: error), privacy: .public)")
            }
        }
        if !outcome.styles.isEmpty, let next = try? store.mapFiles(apiBase: base) { plan = next }

        let cost = network()
        let allowed = !cost.constrained && (trigger == .opened || !cost.expensive)
        for file in plan.download {
            guard allowed else { outcome.deferred.append(file.path); continue }
            guard let url = URL(string: file.url) else { continue }
            do {
                try await download(url, to: file.path)
                try store.recordMapFile(path: file.path)
                outcome.downloaded.append(file.path)
            } catch MapFilesError.outOfSpace {
                mapLog.error("no room for \(file.path, privacy: .public): the map draws online")
                try? FileManager.default.removeItem(at: partURL(file.path))
                outcome.outOfSpace = true
                break
            } catch {
                mapLog.notice("map file \(file.path, privacy: .public) stopped: \(String(describing: error), privacy: .public)")
                outcome.failed.append(file.path)
            }
        }

        // The plan names stale files only once every style is stored (a missing one may name them).
        if !plan.stale.isEmpty {
            for path in plan.stale {
                try? FileManager.default.removeItem(at: fileURL(path))
                try? FileManager.default.removeItem(at: partURL(path))
            }
            if (try? store.forgetMapFiles(paths: plan.stale)) != nil { outcome.deleted = plan.stale }
        }
        if !outcome.downloaded.isEmpty || !outcome.styles.isEmpty {
            mapLog.notice("map files: \(outcome.styles.count) styles, \(outcome.downloaded.count) files, \(outcome.deferred.count) deferred")
        }
        return outcome
    }

    nonisolated func fileURL(_ path: String) -> URL { directory.appending(path: path) }
    nonisolated func partURL(_ path: String) -> URL { directory.appending(path: path + ".part") }

    /// `url` to `<directory>/<path>`, in ranges, resuming from what `<path>.part` already holds.
    private func download(_ url: URL, to path: String) async throws {
        let fm = FileManager.default
        let target = fileURL(path), part = partURL(path)
        try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        var dir = directory
        try? dir.setResourceValues(excluded)
        if !fm.fileExists(atPath: part.path) { fm.createFile(atPath: part.path, contents: nil) }
        var offset = Int64((try? fm.attributesOfItem(atPath: part.path)[.size] as? Int64) ?? 0)
        var total: Int64?
        while total.map({ offset < $0 }) ?? true {
            try Task.checkCancellation()
            var request = URLRequest(url: url)
            request.setValue(client.client.header, forHTTPHeaderField: ClientInfo.headerName)
            client.address.identify(&request)
            request.setValue("bytes=\(offset)-\(offset + Int64(chunk) - 1)", forHTTPHeaderField: "Range")
            request.timeoutInterval = 60
            let (data, response) = try await client.session.data(for: request)
            let http = response as? HTTPURLResponse
            switch http?.statusCode ?? 0 {
            case 206:
                guard let range = http?.value(forHTTPHeaderField: "Content-Range").flatMap(Self.contentRange),
                      range.start == offset else { throw MapFilesError.badRange }
                if total == nil { try checkRoom(range.total - offset) }
                total = range.total
                try append(data, to: part)
                offset += Int64(data.count)
                if data.isEmpty { throw MapFilesError.badRange }
            case 200:
                // No ranges: the whole file in one answer.
                try checkRoom(Int64(data.count))
                try write(data, to: part)
                offset = Int64(data.count)
                total = offset
            case 416 where offset > 0:
                // The part already holds the whole file.
                total = offset
            case let status:
                throw SyncClient.error(status: status, body: data, retryAfter: nil)
            }
        }
        if fm.fileExists(atPath: target.path) { try fm.removeItem(at: target) }
        try fm.moveItem(at: part, to: target)
    }

    private func checkRoom(_ bytes: Int64) throws {
        if let free = freeSpace(directory), free < bytes + reserve { throw MapFilesError.outOfSpace }
    }

    private func append(_ data: Data, to url: URL) throws {
        do {
            let handle = try FileHandle(forWritingTo: url)
            defer { try? handle.close() }
            try handle.seekToEnd()
            try handle.write(contentsOf: data)
        } catch {
            throw Self.isOutOfSpace(error) ? MapFilesError.outOfSpace : error
        }
    }

    private func write(_ data: Data, to url: URL) throws {
        do { try data.write(to: url) } catch { throw Self.isOutOfSpace(error) ? MapFilesError.outOfSpace : error }
    }

    static func isOutOfSpace(_ error: any Error) -> Bool {
        let e = error as NSError
        if e.domain == NSCocoaErrorDomain && e.code == NSFileWriteOutOfSpaceError { return true }
        if e.domain == NSPOSIXErrorDomain && e.code == Int(ENOSPC) { return true }
        if let underlying = e.userInfo[NSUnderlyingErrorKey] as? NSError { return isOutOfSpace(underlying) }
        return false
    }

    /// `bytes <start>-<end>/<total>`.
    static func contentRange(_ header: String) -> (start: Int64, end: Int64, total: Int64)? {
        let parts = header.trimmingCharacters(in: .whitespaces).split(separator: " ")
        guard parts.count == 2, parts[0].lowercased() == "bytes" else { return nil }
        let rangeTotal = parts[1].split(separator: "/")
        let bounds = rangeTotal.first?.split(separator: "-") ?? []
        guard rangeTotal.count == 2, bounds.count == 2, let s = Int64(bounds[0]), let e = Int64(bounds[1]),
              let t = Int64(rangeTotal[1]), s <= e, e < t else { return nil }
        return (s, e, t)
    }

    private func get(_ url: URL) async throws -> Data {
        var request = URLRequest(url: url)
        request.setValue(client.client.header, forHTTPHeaderField: ClientInfo.headerName)
        client.address.identify(&request)
        let (data, response) = try await client.session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else { throw SyncClient.error(status: status, body: data, retryAfter: nil) }
        return data
    }

    // MARK: The bundle

    /// First launch from the bundle: the bundled maps' styles are stored and their
    /// files copied here and recorded, so a fresh install draws its maps offline. Runs after the
    /// bundle's feeds are seeded; a file already here is only recorded.
    nonisolated static func seed(from bundle: BundledContent, manifest: BundleManifest, store: Store, directory: URL) {
        let fm = FileManager.default
        for name in manifest.mapStyles ?? [] {
            guard let data = try? Data(contentsOf: bundle.dir.appending(path: "map-styles/\(name).json")) else { continue }
            do {
                if try store.mapStyle(name: name) == nil { try store.putMapStyle(name: name, data: data) }
                let files = try mapAppStyleFiles(style: String(decoding: data, as: UTF8.self), apiBase: manifest.apiUrl)
                for file in files {
                    let source = bundle.dir.appending(path: file.path)
                    let target = directory.appending(path: file.path)
                    guard fm.fileExists(atPath: source.path) else { continue }
                    if !fm.fileExists(atPath: target.path) {
                        try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
                        try fm.copyItem(at: source, to: target)
                    }
                    try store.recordMapFile(path: file.path)
                }
            } catch {
                mapLog.error("bundled map style \(name.prefix(12), privacy: .public): \(String(describing: error), privacy: .public)")
            }
        }
    }
}

enum MapFilesError: Error, Equatable {
    case outOfSpace
    case badRange
}
