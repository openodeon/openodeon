import Foundation
import OpenodeonCore

/// Where the app reaches the server, read by every request: sync, the live channel,
/// devices, the link claim and the maps.
///
/// At launch it is the `-OdeonApiURL` launch argument (development), else the address this
/// install moved to for the event (`odeon.apiAddress.<event id>` in the user defaults), else the
/// bundle's `apiUrl`. It changes only through `Syncer.followPointer`: the snapshot pointer offers
/// the event's address (`apiUrl`), the core's `apiAddress` accepts it, and the offered address
/// answers the event's pointer itself. Nothing else (an app link, a push) moves it.
///
/// When the kept address does not answer at all (no DNS, no TLS, no connection: a domain that
/// stopped pointing at the install), a round may fall back to the address the app was built with
/// (`built`, `Syncer.checkPointer`): an override for the rest of that round, never kept. The next
/// round starts on the kept address again (`clearOverride`).
///
/// An event's address also names the event: the app's own requests carry it in `X-Odeon-Event`,
/// so an install the event left recognizes them, device calls included (`identify`).
final class ApiAddress: @unchecked Sendable {
    static let eventHeaderName = "X-Odeon-Event"

    /// How long an offered address that did not answer is not tried again.
    static let refusalTTL: TimeInterval = 3600

    private let lock = NSLock()
    private var kept: URL
    private var override: URL?
    private var refused: [String: Date] = [:]
    private let defaults: UserDefaults?
    private let key: String?
    /// The event whose requests these are; nil for openodeon Go, whose draft link names none.
    let event: String?
    /// The install's address the build froze, which a round may fall back to (the bundle's
    /// `installApiUrl`, else its `apiUrl`); nil for a fixed address.
    let built: URL?

    /// A fixed address that is never persisted (openodeon Go, tests).
    init(fixed url: URL, event: String? = nil) {
        kept = url
        defaults = nil
        key = nil
        self.event = event
        built = nil
    }

    /// The event's address, persisted under `odeon.apiAddress.<event>` when it moves.
    init(event: String, bundled: URL, install: URL? = nil, defaults: UserDefaults = .standard, launchArgument: String? = nil) {
        self.defaults = defaults
        self.event = event
        built = install ?? bundled
        key = Self.key(event: event)
        let stored = defaults.string(forKey: Self.key(event: event)).flatMap(Self.parse)
        kept = launchArgument.flatMap(Self.parse) ?? stored ?? bundled
    }

    /// Sets `X-Odeon-Event` on a request of the app's own clients.
    func identify(_ request: inout URLRequest) {
        if let event { request.setValue(event, forHTTPHeaderField: Self.eventHeaderName) }
    }

    static func key(event: String) -> String { "odeon.apiAddress.\(event)" }

    /// An absolute http(s) URL, or nil.
    static func parse(_ s: String) -> URL? {
        guard let url = URL(string: s), let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http",
              url.host() != nil else { return nil }
        return url
    }

    /// Where requests go now: the round's override, else the kept address.
    var url: URL { lock.withLock { override ?? kept } }

    /// The kept address as a string without a trailing slash: what offers and fallbacks are
    /// weighed against, whatever override the round is on.
    var base: String {
        var s = lock.withLock { kept }.absoluteString
        while s.hasSuffix("/") { s.removeLast() }
        return s
    }

    /// The round's override, if it fell back.
    var overridden: URL? { lock.withLock { override } }

    /// The rest of this round goes to `url`, which is not kept.
    func useOverride(_ url: URL) {
        lock.withLock { override = url }
    }

    /// A round starts on the kept address.
    func clearOverride() {
        lock.withLock { override = nil }
    }

    /// The address to probe for an `apiUrl` a pointer offered, or nil: the core refuses it (the
    /// same address, not https from https, not an API address), or it failed within the hour.
    func candidate(offered: String, now: Date = Date()) -> URL? {
        guard let next = apiAddress(current: base, offered: offered), let url = Self.parse(next) else { return nil }
        return lock.withLock {
            if let at = refused[next], now.timeIntervalSince(at) < Self.refusalTTL { return nil }
            return url
        }
    }

    /// The offered address did not answer the event's pointer.
    func refuse(_ url: URL, now: Date = Date()) {
        lock.withLock { refused[url.absoluteString] = now }
    }

    /// Moves to `url` and keeps it for the next launches.
    func move(to url: URL) {
        lock.withLock {
            kept = url
            override = nil
            refused[url.absoluteString] = nil
        }
        if let key { defaults?.set(url.absoluteString, forKey: key) }
    }
}
