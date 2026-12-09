import Foundation
import OpenodeonCore

/// Where a notification or a deep link asks to go, before it is checked against the content.
enum AppLink: Equatable, Sendable {
    /// `session`, `participant`, `activity`, `place` or `article`, by id.
    case entity(String, String)
    case screen(String)
    case page(String)
    case url(URL)
    case email(String)
    case phone(String)
    case settings
    /// `<scheme>://map[/<mapId>][?feature=<id>]`: a map (nil: the edition's), on a feature.
    case map(String?, feature: String?)
    /// `<scheme>://collection/<key>/<id>`: an item of a custom collection.
    case collectionItem(key: String, id: String)
    /// `https://{host}{linkPath}`: an app link to the app itself, which opens it where it is.
    case home
    /// `order/{orderToken}`: a buyer's link to an order, which the app claims (CONTRACT.md, My
    /// tickets). The token is a secret: it goes to the claim call only, never to a log.
    case order(String)
    /// `ticket/{ticketToken}`: a view or manage link to one ticket, which the app claims.
    case ticket(String)
    /// `order/…` or `ticket/…` whose token is not one (cut short, the wrong kind): the app says so
    /// instead of opening its home.
    case badTicketLink

    /// The ids the server accepts in item ids and links: the Rust core's `isAppLinkId`.
    static func isValidId(_ s: String) -> Bool { isAppLinkId(id: s) }

    /// A notification's `link`: a `LinkTarget` without its label, or `{ kind: "screen", screenId }`.
    /// Nil for a kind this build does not know or a link missing what its kind needs: the Rust
    /// core's `pushLink`, the reading Android follows.
    static func parse(link: [String: Any]) -> AppLink? {
        guard JSONSerialization.isValidJSONObject(link), let json = try? JSONSerialization.data(withJSONObject: link),
              let target = pushLink(link: String(decoding: json, as: UTF8.self)) else { return nil }
        switch target {
        case .entity(let entity, let id): return .entity(entity, id)
        case .screen(let id): return .screen(id)
        case .page(let id): return .page(id)
        case .url(let url): return URL(string: url).map(AppLink.url)
        case .email(let email): return .email(email)
        case .phone(let phone): return .phone(phone)
        }
    }

    /// What an access token of an order or a ticket names: `{orderId}.{mac}`, `{ticketId}.v.{mac}`,
    /// `{ticketId}.m.{mac}`. Nil for anything else. The Rust core's `accessTokenKind`.
    typealias AccessKind = AccessTokenKind

    static func accessKind(_ token: String) -> AccessKind? { accessTokenKind(token: token) }

    /// A target that carries a buyer's secret link, a good one or not: never recorded, never
    /// taken from the link claim.
    var carriesTicketToken: Bool {
        switch self {
        case .order, .ticket, .badTicketLink: true
        default: false
        }
    }

    /// A custom collection's key: a slug, `[a-z0-9]+(-[a-z0-9]+)*`. The Rust core's
    /// `isAppLinkCollectionKey`.
    static func isValidCollectionKey(_ s: String) -> Bool { isAppLinkCollectionKey(key: s) }

    // MARK: Addresses
    //
    // Where an address leads is the Rust core's reading (`appLinkOfAddress`,
    // `appLinkOfClaimedTarget`; CONTRACT.md, "App links"), the one Android follows:
    // `session/<id>`, `participant/<id>`, `activity/<id>`, `place/<id>`, `article/<id>`,
    // `screen/<id>`, `collection/<key>/<id>`, `map[/<mapId>][?feature=<id>]`, `order/<token>`,
    // `ticket/<token>` and, in the scheme only, `settings`.

    /// `<scheme>://<target>`, for the app's own scheme only. What the grammar does not allow is nil.
    static func parse(url: URL, scheme: String?) -> AppLink? {
        guard let scheme, !scheme.isEmpty else { return nil }
        return appLinkOfAddress(address: url.absoluteString, build: LinkBuild(scheme: scheme, hosts: [], path: "")).map(AppLink.init)
    }

    /// `https://{host}{linkPath}[/{target}]` for one of the build's link hosts: the app's home
    /// (`.home`) or a target. Every address under the path opens the app: a target this build
    /// cannot read (a kind of a newer release, extra segments) opens its closest readable parent,
    /// else the home.
    static func parse(url: URL, web: WebLinks?) -> AppLink? {
        guard let web else { return nil }
        return appLinkOfAddress(address: url.absoluteString, build: LinkBuild(scheme: nil, hosts: web.hosts, path: web.path)).map(AppLink.init)
    }

    /// A target as the link-claim route answers it (`session/<id>`, `map/<mapId>?feature=<id>`):
    /// the part of an app link after `{linkPath}/`, read as an app link reads it. Nil for none, an
    /// address of its own or a buyer's link, which the server never answers there.
    static func parse(webTarget: String) -> AppLink? {
        appLinkOfClaimedTarget(target: webTarget).map(AppLink.init)
    }

    /// The app's link for what the core read of an address.
    init(_ target: AppLinkTarget) {
        switch target {
        case .home: self = .home
        case .entity(let entity, let id): self = .entity(entity, id)
        case .screen(let id): self = .screen(id)
        case .collection(let key, let id): self = .collectionItem(key: key, id: id)
        case .map(let mapId, let feature): self = .map(mapId, feature: feature)
        case .settings: self = .settings
        case .claim(.order, let token): self = .order(token)
        case .claim(.ticket, let token): self = .ticket(token)
        case .badClaim: self = .badTicketLink
        }
    }
}

/// The https addresses that open this app: `https://{host}{path}[/{target}]` for each of
/// `hosts`, the canonical one first. A tenant build with link hosts has them in its Info.plist
/// (`OdeonLinkHosts`, `OdeonLinkPath`, written by scripts/apply-tenant.sh); the default app and
/// openodeon Go have none. openodeon Go shares items on the address its draft gives
/// (`init(home:)`), which opens the event's app and never Go.
struct WebLinks: Equatable, Sendable {
    var hosts: [String]
    /// An absolute path without a trailing slash: `/app`, or `/app/<eventId>`.
    var path: String
    /// `https` for a build's hosts. A draft's address may be a development server's, over `http`
    /// and on a port.
    var scheme = "https"
    var port: Int?

    /// Nil without a host or with a path that is not absolute.
    init?(hosts: [String], path: String) {
        let hosts = hosts.filter { !$0.isEmpty }
        guard !hosts.isEmpty, path.hasPrefix("/"), !path.hasSuffix("/") else { return nil }
        self.hosts = hosts
        self.path = path
    }

    /// The app link to the app's home as a draft gives it (the snapshot's `event.appLinkUrl`):
    /// `https://fest.example/app`, or `{api}/app/<eventId>`. Nil for anything else than a web
    /// address with a path and nothing after it.
    init?(home: String?) {
        guard let home, let c = URLComponents(string: home), let scheme = c.scheme?.lowercased(), ["https", "http"].contains(scheme),
              let host = c.host, c.user == nil, c.password == nil, c.query == nil, c.fragment == nil else { return nil }
        self.init(hosts: [host], path: c.path)
        self.scheme = scheme
        self.port = c.port
    }

    static let main: WebLinks? = {
        guard let hosts = Bundle.main.object(forInfoDictionaryKey: "OdeonLinkHosts") as? [String],
              let path = Bundle.main.object(forInfoDictionaryKey: "OdeonLinkPath") as? String else { return nil }
        return WebLinks(hosts: hosts, path: path)
    }()

    /// The app link to `target` on the canonical host, the target written as the Rust core writes
    /// it (`appLinkTargetText`), the form the server writes too.
    func url(_ target: AppLinkTarget) -> URL? {
        guard let text = appLinkTargetText(target: target) else { return nil }
        var c = URLComponents()
        c.scheme = scheme
        c.host = hosts[0]
        c.port = port
        c.path = path
        guard let home = c.string else { return nil }
        return URL(string: text.isEmpty ? home : "\(home)/\(text)")
    }
}

/// The `odeon` object of a notification: `{ v, notificationId, eventId, link?, test? }`,
/// beside `aps`. Keys this build does not know are ignored, and so is a link it cannot read.
struct PushPayload: Equatable, Sendable {
    var version: Int?
    var notificationId: String?
    var eventId: String?
    var link: AppLink?
    var test: Bool

    /// Nil when there is no `odeon` object: not a notification of the event's server.
    static func parse(_ userInfo: [AnyHashable: Any]) -> PushPayload? {
        guard let odeon = userInfo["odeon"] as? [String: Any] ?? (userInfo["odeon"] as? String).flatMap(decodeObject) else { return nil }
        return PushPayload(
            version: odeon["v"] as? Int,
            notificationId: odeon["notificationId"] as? String,
            eventId: odeon["eventId"] as? String,
            link: (odeon["link"] as? [String: Any]).flatMap(AppLink.parse(link:)),
            test: odeon["test"] as? Bool ?? false
        )
    }

    private static func decodeObject(_ s: String) -> [String: Any]? {
        (try? JSONSerialization.jsonObject(with: Data(s.utf8))) as? [String: Any]
    }
}
