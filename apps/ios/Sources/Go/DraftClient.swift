import Foundation

/// The draft of an event's app for the holder of a preview link (CONTRACT.md "The draft app's
/// channel"): `GET /v1/app/draft` and its live channel. The answer's `ETag` is the sha256 of
/// the body, the name the store keeps a snapshot under, so a draft is stored like any snapshot.
struct DraftClient: Sendable {
    enum Answer: Sendable, Equatable {
        /// The stored snapshot is the draft.
        case notModified
        /// The draft as served, whose bytes hash to `name`.
        case snapshot(name: String, data: Data)
    }

    let client: SyncClient
    let token: String

    init(client: SyncClient, token: String) {
        self.client = client
        self.token = token
    }

    init(link: GoLink) {
        self.init(client: .live(baseURL: link.baseURL), token: link.token)
    }

    /// The draft in `locale` (nil: the event's default), unless it is still `stored`. Capabilities
    /// resolve as for the pointer: the hash in the header, the block list after `400 caps_unknown`.
    /// Throws `SyncError`: `.http(401 | 410 | 404, code)` once the link no longer opens anything,
    /// `.digestMismatch` for bytes that are not what the `ETag` names.
    func fetch(locale: String?, stored: String?) async throws -> Answer {
        do {
            return try await fetch(locale: locale, stored: stored, caps: nil)
        } catch SyncError.http(400, code: "caps_unknown") {
            return try await fetch(locale: locale, stored: stored, caps: client.client.caps)
        }
    }

    private func fetch(locale: String?, stored: String?, caps: String?) async throws -> Answer {
        var query = ["token": token]
        if let locale { query["locale"] = locale }
        if let caps { query["caps"] = caps }
        var request = URLRequest(url: client.url("app/draft", query: query))
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue(client.client.header, forHTTPHeaderField: ClientInfo.headerName)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let stored { request.setValue("\"\(stored)\"", forHTTPHeaderField: "If-None-Match") }
        let (data, response) = try await client.session.data(for: request)
        let http = response as? HTTPURLResponse
        let status = http?.statusCode ?? 0
        if status == 304 { return .notModified }
        guard status == 200 else { throw SyncClient.error(status: status, body: data, retryAfter: http?.value(forHTTPHeaderField: "Retry-After")) }
        let name = ContentStore.sha256(data)
        guard let tag = http?.value(forHTTPHeaderField: "ETag").map(Self.unquote), tag.lowercased() == name else {
            throw SyncError.digestMismatch
        }
        if name == stored { return .notModified }
        return .snapshot(name: name, data: data)
    }

    /// `"abc"` and `W/"abc"` to `abc`. A proxy that compresses the answer marks the tag with the
    /// coding (Caddy's `encode` sends `"<sha256>-gzip"`), and the body hashed here is decoded, so a
    /// coding after a sha256 is dropped.
    static func unquote(_ tag: String) -> String {
        var t = tag.trimmingCharacters(in: .whitespaces)
        if t.hasPrefix("W/") { t.removeFirst(2) }
        if t.count >= 2, t.hasPrefix("\""), t.hasSuffix("\"") { t = String(t.dropFirst().dropLast()) }
        if let dash = t.firstIndex(of: "-"), t.distance(from: t.startIndex, to: dash) == 64,
           t[..<dash].allSatisfy({ $0.isHexDigit }),
           t[t.index(after: dash)...].allSatisfy({ $0.isLetter || $0.isNumber }), t.index(after: dash) < t.endIndex {
            t = String(t[..<dash])
        }
        return t
    }

    /// `GET /v1/app/draft/live?token=`: the event's channel and `draft` events.
    func liveRequest(lastEventId: String?) -> URLRequest {
        var request = URLRequest(url: client.url("app/draft/live", query: ["token": token]))
        request.setValue(client.client.header, forHTTPHeaderField: ClientInfo.headerName)
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        if let lastEventId { request.setValue(lastEventId, forHTTPHeaderField: "Last-Event-ID") }
        request.timeoutInterval = 90
        return request
    }
}

extension SyncError {
    /// The link no longer opens anything: expired, not signed by this server, or its event deleted.
    var endsPreview: Bool {
        if case .http(let status, _) = self { return [401, 404, 410].contains(status) }
        return false
    }
}
