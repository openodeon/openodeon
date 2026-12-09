import Foundation

/// The APNs environment this binary's tokens belong to, as the server sends to it.
enum ApnsEnvironment: String, Codable, Sendable {
    case production
    case sandbox

    /// From the `aps-environment` entitlement of the embedded provisioning profile: `development`
    /// is the sandbox (a development-signed build). A build without a profile is either the
    /// simulator, whose tokens are sandbox ones, or an App Store build, whose profile Apple strips
    /// and which is always production. Ad hoc and TestFlight builds carry a distribution profile
    /// that says `production`.
    static let current: ApnsEnvironment = {
        let profile = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision").flatMap { try? Data(contentsOf: $0) }
        return resolve(profile: profile, isSimulator: isSimulator)
    }()

    private static var isSimulator: Bool {
        #if targetEnvironment(simulator)
        true
        #else
        false
        #endif
    }

    static func resolve(profile: Data?, isSimulator: Bool) -> ApnsEnvironment {
        if let profile, let value = apsEnvironment(inProfile: profile) {
            return value == "development" ? .sandbox : .production
        }
        return isSimulator ? .sandbox : .production
    }

    /// The `Entitlements` → `aps-environment` of a `.mobileprovision`: a CMS envelope around an
    /// XML property list, read without verifying the signature (the system already did).
    static func apsEnvironment(inProfile data: Data) -> String? {
        guard let start = data.range(of: Data("<?xml".utf8)),
              let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex) else { return nil }
        let plist = data.subdata(in: start.lowerBound..<end.upperBound)
        guard let root = try? PropertyListSerialization.propertyList(from: plist, format: nil) as? [String: Any],
              let entitlements = root["Entitlements"] as? [String: Any] else { return nil }
        return entitlements["aps-environment"] as? String
    }
}
