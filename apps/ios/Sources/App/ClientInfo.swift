import CryptoKit
import Foundation

/// What this binary tells the server about itself: version, build, sync protocol, the block
/// types it renders and the openodeon release its shell was built from (`X-Odeon-Client`,
/// CONTRACT.md). It announces the generated `Capabilities` less the types it does not draw yet
/// (`notRendered`), and the server sends it those blocks' fallbacks.
struct ClientInfo: Sendable, Equatable {
    var version: String
    var build: Int
    var proto: Int = WireProtocol.current
    var blockTypes: [String] = Self.rendered
    var capsHash: String = Self.renderedHash
    /// The openodeon release of the shell (`OdeonShellVersion` in Info.plist, which a tenant build
    /// sets). Without it the app is openodeon's own, and its version is the shell's.
    var shell: String?

    /// App-surface types without a view yet: none.
    static let notRendered: Set<String> = []

    /// The generated `Capabilities` less `notRendered`, sorted.
    static let rendered: [String] = Capabilities.blockTypes.filter { !notRendered.contains($0) }

    /// Lowercase hex sha256 of `rendered` joined by "\n", as `Capabilities.capsHash` is computed.
    static let renderedHash: String = SHA256.hash(data: Data(rendered.joined(separator: "\n").utf8))
        .map { String(format: "%02x", $0) }.joined()

    static let headerName = "X-Odeon-Client"

    static var current: ClientInfo {
        let info = Bundle.main.infoDictionary ?? [:]
        return ClientInfo(
            version: info["CFBundleShortVersionString"] as? String ?? "0.0.0",
            build: Int(info["CFBundleVersion"] as? String ?? "") ?? 0,
            shell: info["OdeonShellVersion"] as? String
        )
    }

    /// `ios/0.1.0 (build 1; proto 1; caps <sha256>; shell 0.1.0)`
    var header: String {
        "ios/\(version) (build \(build); proto \(proto); caps \(capsHash); shell \(shell ?? version))"
    }

    /// The `caps` query parameter: block types, comma-separated. Sent only when the server asks for
    /// it (`400 caps_unknown`).
    var caps: String { blockTypes.joined(separator: ",") }
}
