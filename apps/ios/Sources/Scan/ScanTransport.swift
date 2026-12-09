import Foundation
import OpenodeonCore
import Security

/// Makes the calls the engine describes (`ScanRequest`) and hands back the server's answer. Nil is
/// no answer: no connection, or the request's own timeout (a scan's and a probe's 800 ms) passed.
protocol ScanTransport: Sendable {
    func send(_ request: ScanRequest, token: String?) async -> ScanResponse?
}

/// Where the device token lives. The engine gives it once, at pairing, and never stores it.
protocol TokenStore: Sendable {
    func read() -> String?
    func write(_ token: String) throws
    func delete()
}

/// The engine's store, its calls off the main thread: every engine method blocks for one SQLite
/// transaction at most.
actor ScanCore {
    private let engine: ScanEngine

    init(engine: ScanEngine) {
        self.engine = engine
    }

    /// Opens (or creates) the check-in store at `path`, off the main thread.
    static func open(path: String) async throws -> ScanCore {
        let engine = try await Task.detached { try ScanEngine.open(path: path) }.value
        return ScanCore(engine: engine)
    }

    func run<T: Sendable>(_ body: @Sendable (ScanEngine) throws -> T) rethrows -> T {
        try body(engine)
    }

    /// The store file in Application Support, excluded from backups: the device's pairing is
    /// this phone's, and a restored copy would carry a revoked device's tickets.
    static func defaultPath() throws -> String {
        var dir = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appending(path: "Scan", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? dir.setResourceValues(values)
        return dir.appending(path: "checkin.sqlite").path
    }
}

/// The transport over URLSession: no cache, no cookies; `timeoutMs` bounds the whole call.
struct URLSessionTransport: ScanTransport {
    /// For calls the engine gives no timeout of their own (sync pages, uploads, pairing).
    static let defaultTimeoutMs: UInt32 = 20_000

    private let session: URLSession

    init() {
        let config = URLSessionConfiguration.ephemeral
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.httpCookieStorage = nil
        config.waitsForConnectivity = false
        session = URLSession(configuration: config)
    }

    func send(_ request: ScanRequest, token: String?) async -> ScanResponse? {
        guard let url = URL(string: request.url) else { return nil }
        let timeoutMs = request.timeoutMs ?? Self.defaultTimeoutMs
        var r = URLRequest(url: url, timeoutInterval: Double(timeoutMs) / 1000)
        r.httpMethod = request.method == .get ? "GET" : "POST"
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body = request.body {
            r.httpBody = Data(body.utf8)
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if request.authorized, let token {
            r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let session = session, urlRequest = r
        return await withTaskGroup(of: ScanResponse?.self) { group in
            group.addTask {
                guard let (data, response) = try? await session.data(for: urlRequest), let http = response as? HTTPURLResponse else { return nil }
                return ScanResponse(status: UInt16(clamping: http.statusCode), body: String(decoding: data, as: UTF8.self))
            }
            group.addTask {
                try? await Task.sleep(for: .milliseconds(Int(timeoutMs)))
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first
        }
    }
}

/// The device token in the Keychain, this device only, readable once the phone was unlocked after
/// a restart (a gate phone left locked in a pocket still syncs).
struct KeychainTokenStore: TokenStore {
    private var query: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: "com.openodeon.scan",
            kSecAttrAccount as String: "device-token",
        ]
    }

    func read() -> String? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    func write(_ token: String) throws {
        delete()
        var q = query
        q[kSecValueData as String] = Data(token.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(q as CFDictionary, nil)
        guard status == errSecSuccess else { throw NSError(domain: NSOSStatusErrorDomain, code: Int(status)) }
    }

    func delete() {
        SecItemDelete(query as CFDictionary)
    }
}
