import CryptoKit
import Foundation
import OpenodeonCore
@testable import Openodeon

/// `/v1/devices` as the server serves it, in memory, behind `StubProtocol`: proof of work checked,
/// secrets checked, favorites merged with the core's function, `device_mismatch` for an entry
/// naming another install.
final class FakeDeviceServer: @unchecked Sendable {
    struct Device {
        var secret: String
        /// The event of the registration, from `?event=`.
        var event: String?
        var body: [String: Any]
        var favorites: [FavoriteEntry] = []
    }

    private let lock = NSLock()
    private var _devices: [String: Device] = [:]
    private var _calls: [String] = []
    private var _patches: [[String: Any]] = []
    private var _stats: [[String: Any]] = []
    var bits = 8
    /// Item ids answered with `400 invalid_body` and their index.
    var refused: Set<String> = []
    /// The status of `POST /stats`: 204 takes the body.
    var statsStatus = 204
    /// The install's other calls (`orders`, `tickets/...`, `claims`): method, the path's segments after the
    /// device id, the body and the device's id; nil falls through to `404`.
    var routes: (@Sendable (String, [String], [String: Any], String) -> StubProtocol.Response?)?

    var devices: [String: Device] { lock.withLock { _devices } }
    var calls: [String] { lock.withLock { _calls } }
    var patches: [[String: Any]] { lock.withLock { _patches } }
    /// The stats bodies the server took.
    var stats: [[String: Any]] { lock.withLock { _stats } }

    func forget(_ id: String) { lock.withLock { _ = _devices.removeValue(forKey: id) } }
    func setFavorites(_ id: String, _ entries: [FavoriteEntry]) { lock.withLock { _devices[id]?.favorites = entries } }

    func install() {
        StubProtocol.handler = { [self] request in handle(request) }
    }

    private func handle(_ request: URLRequest) -> StubProtocol.Response? {
        let method = request.httpMethod ?? "GET"
        let path = request.url!.path
        let parts = path.split(separator: "/").map(String.init)
        lock.withLock { _calls.append("\(method) \(path)") }
        let body = request.httpBody ?? request.httpBodyStream.map(Self.read) ?? Data()
        let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:]
        func error(_ status: Int, _ code: String, _ extra: [String: Any] = [:]) -> StubProtocol.Response {
            var e: [String: Any] = ["code": code]
            e.merge(extra) { $1 }
            return .init(status: status, body: Fixtures.json(["error": e]))
        }
        switch (method, parts.dropFirst().joined(separator: "/")) {
        case ("GET", "devices/challenge"):
            return .init(body: Fixtures.json(["challenge": "c.\(UUID().uuidString)", "bits": bits]))
        case ("POST", "devices"):
            // The event is the query's (`?event=`), never the body's.
            let query = URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []
            guard let event = query.first(where: { $0.name == "event" })?.value, json["eventId"] == nil else { return error(400, "invalid_query") }
            guard let pow = json["pow"] as? String, let colon = pow.lastIndex(of: ":"),
                  ProofOfWork.hasLeadingZeroBits(SHA256.hash(data: Data(pow.utf8)), bits),
                  !pow[pow.index(after: colon)...].isEmpty else { return error(422, "challenge_invalid") }
            let id = UUID().uuidString.lowercased(), secret = UUID().uuidString
            lock.withLock { _devices[id] = Device(secret: secret, event: event, body: json) }
            return .init(status: 201, body: Fixtures.json(["id": id, "secret": secret, "device": ["id": id]]))
        default:
            break
        }
        guard parts.count >= 3, parts[1] == "devices" else { return error(404, "not_found") }
        let id = parts[2]
        guard let device = devices[id], request.value(forHTTPHeaderField: "Authorization") == "Bearer \(device.secret)" else {
            return error(401, "device_unauthorized")
        }
        if parts.count >= 4, ["orders", "tickets", "claims", "email"].contains(parts[3]), let routes,
           let out = routes(method, Array(parts.dropFirst(3)), json, id) {
            return out
        }
        switch (method, parts.count) {
        case ("PATCH", 3):
            lock.withLock {
                _patches.append(json)
                _devices[id]?.body.merge(json) { $1 }
            }
            return .init(body: Fixtures.json(["id": id]))
        case ("DELETE", 3):
            forget(id)
            return .init(status: 204, body: Data())
        case ("POST", 4) where parts[3] == "stats":
            guard statsStatus == 204 else { return error(statsStatus, "internal") }
            guard json["v"] as? Int == 1, json["hours"] is [Any] else { return error(400, "invalid_body") }
            lock.withLock { _stats.append(json) }
            return .init(status: 204, body: Data())
        case ("POST", 4):
            let raw = (json["favorites"] as? [Any]) ?? []
            let entries = (try? JSONDecoder().decode([FavoriteEntry].self, from: JSONSerialization.data(withJSONObject: raw))) ?? []
            guard entries.count <= 500 else { return error(400, "invalid_body") }
            if let i = entries.firstIndex(where: { refused.contains($0.itemId) }) { return error(400, "invalid_body", ["field": "favorites.\(i).itemId", "index": i]) }
            if let i = entries.firstIndex(where: { $0.deviceId != id }) { return error(422, "device_mismatch", ["index": i]) }
            let stored = String(decoding: try! JSONEncoder().encode(device.favorites), as: UTF8.self)
            let incoming = String(decoding: try! JSONEncoder().encode(entries), as: UTF8.self)
            let merged = try! JSONDecoder().decode([FavoriteEntry].self, from: Data(try! mergeFavorites(a: stored, b: incoming).utf8))
            setFavorites(id, merged)
            return .init(body: try! JSONEncoder().encode(["favorites": merged]))
        default:
            return error(404, "not_found")
        }
    }

    private static func read(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var out = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { break }
            out.append(buffer, count: n)
        }
        return out
    }
}

final class MemoryIdentities: IdentityStore, @unchecked Sendable {
    private let lock = NSLock()
    private var value: DeviceIdentity?
    private var deleted = false

    func load() -> DeviceIdentity? { lock.withLock { value } }
    func save(_ identity: DeviceIdentity) { lock.withLock { value = identity } }
    func clear() { lock.withLock { value = nil } }
    func isDeleted() -> Bool { lock.withLock { deleted } }
    func setDeleted(_ deleted: Bool) { lock.withLock { self.deleted = deleted } }
}
