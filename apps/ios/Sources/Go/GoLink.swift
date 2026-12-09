import CryptoKit
import Foundation

/// A preview link of openodeon Go: `{server}/go/{token}`, or the app's scheme form
/// `openodeon-go://open?link=<that address, percent-encoded>`, which the page at the address links
/// to. Everything before `/go/` is the API's base. The token is opaque: it is passed back to the
/// server as it came and never read.
struct GoLink: Equatable, Sendable {
    /// The API's base, without a trailing slash: `https://odeon.example` or `http://host:3000/prefix`.
    let baseURL: URL
    let token: String
    /// The https (or local http) address, the form kept and shown.
    let address: URL

    static let scheme = "openodeon-go"

    /// Accepts both forms, with surrounding whitespace (a pasted line); nil for anything else.
    static func parse(_ text: String) -> GoLink? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let url = URL(string: trimmed) else { return nil }
        return parse(url: url)
    }

    static func parse(url: URL) -> GoLink? {
        switch url.scheme?.lowercased() {
        case scheme:
            guard url.host()?.lowercased() == "open",
                  let inner = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "link" })?.value,
                  let address = URL(string: inner), ["http", "https"].contains(address.scheme?.lowercased() ?? "") else { return nil }
            return parse(url: address)
        case "http", "https":
            guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false),
                  let host = components.host, !host.isEmpty else { return nil }
            // The last segment is the token, the one before it `go`, the rest the base's path.
            var segments = components.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
            guard segments.count >= 2, segments[segments.count - 2] == "go" else { return nil }
            let token = segments.removeLast()
            segments.removeLast()
            guard !token.isEmpty else { return nil }
            components.percentEncodedPath = segments.isEmpty ? "" : "/" + segments.joined(separator: "/")
            components.query = nil
            components.fragment = nil
            components.user = nil
            components.password = nil
            guard let base = components.url else { return nil }
            components.percentEncodedPath += "/go/\(token)"
            guard let address = components.url else { return nil }
            return GoLink(baseURL: base, token: token.removingPercentEncoding ?? token, address: address)
        default:
            return nil
        }
    }

    /// `openodeon-go://order/{token}` or `openodeon-go://ticket/{token}`: a buyer's link the
    /// order page hands Go after a test order made in a preview, not a preview link.
    static func isTicketLink(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == scheme else { return false }
        let host = url.host()?.lowercased()
        return host == "order" || host == "ticket"
    }

    /// The scheme form of this link.
    var appURL: URL {
        var components = URLComponents()
        components.scheme = Self.scheme
        components.host = "open"
        components.queryItems = [URLQueryItem(name: "link", value: address.absoluteString)]
        guard let url = components.url else { preconditionFailure("A scheme, a host and a query always make a URL") }
        return url
    }

    /// What the strip names: the host, with its port when it has one.
    var host: String {
        let host = baseURL.host() ?? baseURL.absoluteString
        return baseURL.port.map { "\(host):\($0)" } ?? host
    }

    /// One store per server and event: the same event id on two servers is two events.
    func storeName(eventId: String) -> String {
        let digest = SHA256.hash(data: Data(baseURL.absoluteString.utf8)).prefix(6).map { String(format: "%02x", $0) }.joined()
        return "go-\(digest)-\(eventId)"
    }
}
