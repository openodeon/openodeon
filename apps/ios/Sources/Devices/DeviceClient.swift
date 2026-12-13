import Foundation

/// What the app wants the server to hold about this install. Compared with what was last
/// sent to decide whether a `PATCH` is due.
struct DeviceState: Codable, Sendable, Equatable {
    var appVersion: String
    var build: Int
    /// The content locale the app shows.
    var locale: String
    var timeZone: String?
    /// The APNs token as hex; nil when there is none.
    var pushToken: String?
    var apnsEnvironment: ApnsEnvironment
    var notificationsEnabled: Bool

    /// The build number as the server takes it (`0...2147483647`), or nil for one it would refuse
    /// the whole body for: an install whose build number is out of range still registers, and so
    /// still claims tickets, without it.
    var sentBuild: Int? { (0...Int(Int32.max)).contains(build) ? build : nil }

    /// The fields of a registration body.
    var registration: [String: Any] {
        var out: [String: Any] = [
            "platform": "ios",
            "appVersion": appVersion,
            "locale": locale,
            "apnsEnvironment": apnsEnvironment.rawValue,
            "notificationsEnabled": notificationsEnabled,
        ]
        if let sentBuild { out["build"] = sentBuild }
        if let timeZone { out["timeZone"] = timeZone }
        if let pushToken { out["pushToken"] = pushToken }
        return out
    }

    /// A `PATCH` body with what changed since `old`; `null` removes a token or time zone. Without
    /// `old`, every field.
    func patch(since old: DeviceState?) -> [String: Any] {
        var out: [String: Any] = [:]
        if old?.appVersion != appVersion { out["appVersion"] = appVersion }
        if old?.build != build, let sentBuild { out["build"] = sentBuild }
        if old?.locale != locale { out["locale"] = locale }
        if old == nil || old?.timeZone != timeZone { out["timeZone"] = timeZone ?? NSNull() }
        if old == nil || old?.pushToken != pushToken { out["pushToken"] = pushToken ?? NSNull() }
        if old?.apnsEnvironment != apnsEnvironment { out["apnsEnvironment"] = apnsEnvironment.rawValue }
        if old?.notificationsEnabled != notificationsEnabled { out["notificationsEnabled"] = notificationsEnabled }
        return out
    }
}

/// A favorite as the store and the server serialise it (`openodeon-sync`).
struct FavoriteEntry: Codable, Sendable, Equatable {
    var itemId: String
    var favorite: Bool
    var updatedAt: Int64
    var deviceId: String
}

enum DeviceError: Error, Equatable {
    /// `401 device_unauthorized`: the install is unknown or the secret wrong. Register again.
    case unauthorized
    /// `429 rate_limited`, after this many seconds.
    case rateLimited(Int)
    /// Any other status, with the body's error code and `index` when it has them.
    case http(Int, code: String?, index: Int?)
    /// The event the app is for is not known yet (no id in the snapshot, the bundle or the launch
    /// arguments).
    case noEvent
    /// The person deleted their data on the server; nothing is sent until they ask to sync again.
    case deleted
}

/// The device calls of `/v1/devices` (CONTRACT.md, Devices and push), with `X-Odeon-Client`.
/// Requests go to `address`, read per request.
struct DeviceClient: Sendable {
    let address: ApiAddress
    let client: ClientInfo
    let session: URLSession

    var baseURL: URL { address.url }

    init(address: ApiAddress, client: ClientInfo, session: URLSession) {
        self.address = address
        self.client = client
        self.session = session
    }

    init(baseURL: URL, client: ClientInfo, session: URLSession) {
        self.init(address: ApiAddress(fixed: baseURL), client: client, session: session)
    }

    struct Challenge: Decodable, Sendable, Equatable {
        var challenge: String
        var bits: Int
    }

    struct Registered: Decodable, Sendable {
        var id: String
        var secret: String
    }

    func challenge(eventId: String) async throws -> Challenge {
        try JSONDecoder().decode(Challenge.self, from: try await send("GET", "devices/challenge", query: ["event": eventId]))
    }

    func register(eventId: String, pow: String, state: DeviceState) async throws -> DeviceIdentity {
        var body = state.registration
        body["pow"] = pow
        let out = try JSONDecoder().decode(Registered.self, from: try await send("POST", "devices", query: ["event": eventId], body: body))
        return DeviceIdentity(id: out.id, secret: out.secret)
    }

    func update(_ identity: DeviceIdentity, _ patch: [String: Any]) async throws {
        _ = try await send("PATCH", "devices/\(identity.id)", body: patch, secret: identity.secret)
    }

    func delete(_ identity: DeviceIdentity) async throws {
        _ = try await send("DELETE", "devices/\(identity.id)", secret: identity.secret)
    }

    /// Posts at most 500 entries and answers the merged set the server holds.
    func mergeFavorites(_ identity: DeviceIdentity, _ entries: [FavoriteEntry]) async throws -> [FavoriteEntry] {
        struct Body: Codable { var favorites: [FavoriteEntry] }
        let data = try await send("POST", "devices/\(identity.id)/favorites", json: try JSONEncoder().encode(Body(favorites: entries)), secret: identity.secret)
        return try JSONDecoder().decode(Body.self, from: data).favorites
    }

    /// `POST /v1/devices/{id}/stats` with a body the store drained; `204` when taken.
    func postStats(_ identity: DeviceIdentity, body: String) async throws {
        _ = try await send("POST", "devices/\(identity.id)/stats", json: Data(body.utf8), secret: identity.secret)
    }

    func send(_ method: String, _ path: String, query: [String: String] = [:], body: [String: Any]? = nil, secret: String? = nil) async throws -> Data {
        try await send(method, path, query: query, json: try body.map { try JSONSerialization.data(withJSONObject: $0, options: [.sortedKeys]) }, secret: secret)
    }

    func send(_ method: String, _ path: String, query: [String: String] = [:], json: Data?, secret: String?) async throws -> Data {
        var url = baseURL.appending(path: "v1/\(path)")
        if !query.isEmpty { url.append(queryItems: query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue(client.header, forHTTPHeaderField: ClientInfo.headerName)
        address.identify(&request)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let secret { request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization") }
        if let json {
            request.httpBody = json
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        // A redirect is not followed: across hosts it would drop `Authorization`, the other install
        // would answer `401`, and the app would register again under a new identity. A moved event's
        // `308` fails the call, which runs again once the pointer moved the address.
        let (data, response) = try await session.data(for: request, delegate: NoRedirect.shared)
        let http = response as? HTTPURLResponse
        let status = http?.statusCode ?? 0
        guard (200..<300).contains(status) else {
            throw Self.error(status: status, body: data, retryAfter: http?.value(forHTTPHeaderField: "Retry-After"))
        }
        return data
    }

    static func error(status: Int, body: Data, retryAfter: String?) -> DeviceError {
        struct Body: Decodable {
            struct E: Decodable { var code: String?; var index: Int? }
            var error: E?
        }
        let e = (try? JSONDecoder().decode(Body.self, from: body))?.error
        if status == 401 { return .unauthorized }
        if status == 429 { return .rateLimited(retryAfter.flatMap(Int.init) ?? 60) }
        return .http(status, code: e?.code, index: e?.index)
    }
}

/// A task delegate that refuses every redirect: the task ends with the redirect's own answer.
final class NoRedirect: NSObject, URLSessionTaskDelegate, Sendable {
    static let shared = NoRedirect()

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest) async -> URLRequest? {
        nil
    }
}
