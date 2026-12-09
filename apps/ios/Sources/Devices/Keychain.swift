import Foundation
import Security

/// Generic-password Keychain items of this app, readable after the first unlock and never moved to
/// another device by a backup.
struct Keychain: Sendable {
    let service: String

    func read(_ account: String) -> Data? {
        var query = base(account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess else { return nil }
        return out as? Data
    }

    @discardableResult
    func write(_ data: Data, _ account: String) -> Bool {
        let attrs: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let status = SecItemUpdate(base(account) as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            return SecItemAdd(base(account).merging(attrs) { $1 } as CFDictionary, nil) == errSecSuccess
        }
        return status == errSecSuccess
    }

    func delete(_ account: String) {
        SecItemDelete(base(account) as CFDictionary)
    }

    private func base(_ account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }
}

/// The install's registration on the event's server: its id and the secret every later
/// call sends. The secret is shown once by the server.
struct DeviceIdentity: Codable, Sendable, Equatable {
    var id: String
    var secret: String
}

/// Where the identity is kept, with whether the person deleted their data: the Keychain in the
/// app, memory in tests. Both outlive the store, so a rebuilt store keeps them.
protocol IdentityStore: Sendable {
    func load() -> DeviceIdentity?
    func save(_ identity: DeviceIdentity)
    func clear()
    /// The person deleted their data and has not asked to sync again.
    func isDeleted() -> Bool
    func setDeleted(_ deleted: Bool)
}

/// One Keychain item per event, named by the event's id: the API's address is not part of it, so
/// an install keeps its identity when the server moves to another host.
struct KeychainIdentityStore: IdentityStore {
    let keychain: Keychain
    let account: String

    init(service: String = (Bundle.main.bundleIdentifier ?? "com.openodeon.app") + ".device", eventId: String) {
        keychain = Keychain(service: service)
        account = eventId
    }

    func load() -> DeviceIdentity? {
        keychain.read(account).flatMap { try? JSONDecoder().decode(DeviceIdentity.self, from: $0) }
    }

    func save(_ identity: DeviceIdentity) {
        if let data = try? JSONEncoder().encode(identity) { keychain.write(data, account) }
    }

    func clear() {
        keychain.delete(account)
    }

    func isDeleted() -> Bool {
        keychain.read(deletedAccount) != nil
    }

    func setDeleted(_ deleted: Bool) {
        if deleted { keychain.write(Data("1".utf8), deletedAccount) } else { keychain.delete(deletedAccount) }
    }

    private var deletedAccount: String { "\(account)|deleted" }
}
