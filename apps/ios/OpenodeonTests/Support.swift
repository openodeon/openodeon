import Foundation
import OpenodeonCore
@testable import Openodeon

/// Serves canned responses to URLSession, or fails every request when `handler` is nil.
final class StubProtocol: URLProtocol, @unchecked Sendable {
    struct Response {
        var status: Int = 200
        var body: Data
        var headers: [String: String] = [:]
    }

    private static let lock = NSLock()
    nonisolated(unsafe) private static var _handler: (@Sendable (URLRequest) -> Response?)?
    nonisolated(unsafe) private static var _requests: [URLRequest] = []

    /// nil: every request fails as offline. A handler returning nil fails that request.
    static var handler: (@Sendable (URLRequest) -> Response?)? {
        get { lock.withLock { _handler } }
        set { lock.withLock { _handler = newValue; _requests = [] } }
    }

    static var requests: [URLRequest] { lock.withLock { _requests } }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }

    override func startLoading() {
        Self.lock.withLock { Self._requests.append(request) }
        guard let response = Self.handler?(request) else {
            client?.urlProtocol(self, didFailWithError: URLError(.notConnectedToInternet))
            return
        }
        let http = HTTPURLResponse(url: request.url!, statusCode: response.status, httpVersion: "HTTP/1.1", headerFields: response.headers.merging(["Content-Type": "application/json"]) { a, _ in a })!
        // A redirect, as a server's: the session follows it, or its task delegate refuses it.
        if (300..<400).contains(response.status), response.status != 304,
           let location = response.headers["Location"].flatMap({ URL(string: $0, relativeTo: request.url) }) {
            var next = request
            next.url = location.absoluteURL
            client?.urlProtocol(self, wasRedirectedTo: next, redirectResponse: http)
            client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: response.body)
            client?.urlProtocolDidFinishLoading(self)
            return
        }
        client?.urlProtocol(self, didReceive: http, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: response.body)
        client?.urlProtocolDidFinishLoading(self)
    }

    override func stopLoading() {}

    static func session() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [StubProtocol.self]
        return URLSession(configuration: config)
    }
}

