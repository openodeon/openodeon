import Foundation

/// `GET /v1/snapshots/current`: always re-checked, never cached.
struct SnapshotPointer: Decodable, Sendable, Equatable {
    var name: String
    var proto: Int
    var minSupportedBuild: Int
    var recommendedBuild: Int
    /// The event's API address as the server sees it now: the app moves there once that
    /// address has answered the pointer itself (`Syncer.followPointer`).
    var apiUrl: String?
    /// By feed name, the cursor that feed of the snapshot's edition ends at now: a feed whose
    /// stored cursor has reached it is not read (the core's `planFeeds`).
    var heads: [String: String]?
}

enum SyncError: Error, Equatable {
    /// A status the client does not handle, with the error code of the body when there is one.
    case http(Int, code: String?)
    /// `503 live_full` and the like: ask again after this many seconds.
    case retryAfter(Int)
    /// The body does not hash to the name it was served under (`ETag` of the draft).
    case digestMismatch
    /// The pointer is in this protocol, not the build's: the snapshot it names is not read.
    case otherProtocol(Int)
}

/// The public sync reads, with this binary's `X-Odeon-Client` on every request.
/// Requests go to `address`, read per request, so a move applies to the next one.
struct SyncClient: Sendable {
    let address: ApiAddress
    let client: ClientInfo
    let session: URLSession

    var baseURL: URL { address.url }

    init(address: ApiAddress, client: ClientInfo, session: URLSession) {
        self.address = address
        self.client = client
        self.session = session
    }

    /// A client of a fixed address.
    init(baseURL: URL, client: ClientInfo, session: URLSession) {
        self.init(address: ApiAddress(fixed: baseURL), client: client, session: session)
    }

    static func live(address: ApiAddress) -> SyncClient {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 20
        config.waitsForConnectivity = false
        config.httpMaximumConnectionsPerHost = 4
        return SyncClient(address: address, client: .current, session: URLSession(configuration: config))
    }

    /// A live client of a fixed address (openodeon Go).
    static func live(baseURL: URL) -> SyncClient {
        live(address: ApiAddress(fixed: baseURL))
    }

    /// The same client against another, fixed address: the probe of an offered one.
    func at(_ url: URL) -> SyncClient {
        SyncClient(address: ApiAddress(fixed: url, event: address.event), client: client, session: session)
    }

    /// The caps hash travels in the header. A server that has not seen it answers
    /// `400 caps_unknown`, and the request is repeated with the block list.
    func pointer(event: String, locale: String) async throws -> SnapshotPointer {
        var query = ["event": event, "locale": locale, "surface": "app"]
        do {
            return try JSONDecoder().decode(SnapshotPointer.self, from: try await get("snapshots/current", query: query))
        } catch SyncError.http(400, code: "caps_unknown") {
            query["caps"] = client.caps
            return try JSONDecoder().decode(SnapshotPointer.self, from: try await get("snapshots/current", query: query))
        }
    }

    /// The snapshot's canonical JSON as served; the store checks it against its name.
    func snapshot(name: String) async throws -> Data {
        try await get("snapshots/\(name)", query: [:])
    }

    /// One page of a feed after `since`. A custom collection's feed (`collection:<key>`) is served
    /// at `feeds/collections/<key>`.
    func feedPage(_ feed: String, edition: String, locale: String, since: String?, limit: Int) async throws -> Data {
        var query = ["edition": edition, "locale": locale, "limit": String(limit)]
        if let since { query["since"] = since }
        return try await get(Self.feedPath(feed), query: query)
    }

    static func feedPath(_ feed: String) -> String {
        feed.hasPrefix("collection:") ? "feeds/collections/\(feed.dropFirst("collection:".count))" : "feeds/\(feed)"
    }

    /// `GET /v1/live?edition=`: the live channel's request.
    func liveRequest(edition: String, lastEventId: String?) -> URLRequest {
        var request = URLRequest(url: url("live", query: ["edition": edition]))
        request.setValue(client.header, forHTTPHeaderField: ClientInfo.headerName)
        address.identify(&request)
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        if let lastEventId { request.setValue(lastEventId, forHTTPHeaderField: "Last-Event-ID") }
        request.timeoutInterval = 90
        return request
    }

    func url(_ path: String, query: [String: String]) -> URL {
        var url = baseURL.appending(path: "v1/\(path)")
        if !query.isEmpty {
            url.append(queryItems: query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) })
        }
        return url
    }

    private func get(_ path: String, query: [String: String]) async throws -> Data {
        var request = URLRequest(url: url(path, query: query))
        request.setValue(client.header, forHTTPHeaderField: ClientInfo.headerName)
        address.identify(&request)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let (data, response) = try await session.data(for: request)
        let http = response as? HTTPURLResponse
        let status = http?.statusCode ?? 0
        guard status == 200 else { throw Self.error(status: status, body: data, retryAfter: http?.value(forHTTPHeaderField: "Retry-After")) }
        return data
    }

    static func error(status: Int, body: Data, retryAfter: String?) -> SyncError {
        let code = errorCode(body)
        if status == 503, code != "organization_suspended", let s = retryAfter.flatMap(Int.init) { return .retryAfter(s) }
        return .http(status, code: code)
    }

    /// `error.code` of an error answer (`{ "error": { "code" } }`), or nil.
    static func errorCode(_ body: Data) -> String? {
        struct Body: Decodable { struct E: Decodable { var code: String? }; var error: E? }
        return (try? JSONDecoder().decode(Body.self, from: body))?.error?.code
    }
}
