import Foundation
import Security

/// The install's ticket calls (CONTRACT.md, My tickets), under its device identity, and the
/// public availability of the moment. A token travels in a body only, and nothing here logs one.
extension DeviceClient {
    /// A claim's answer: the install's tickets as JSON (for `replaceTickets`) and the ids the
    /// link opened (none while the order is not paid).
    struct Claimed: Sendable {
        var answer: Data
        var claimed: [String]
    }

    /// `POST /v1/devices/{id}/orders` or `/tickets` `{ token }`.
    func claim(_ identity: DeviceIdentity, order: Bool, token: String, locale: String) async throws -> Claimed {
        let data = try await send("POST", "devices/\(identity.id)/\(order ? "orders" : "tickets")", query: ["locale": locale],
                                  body: ["token": token], secret: identity.secret)
        struct Body: Decodable { var claimed: [String]? }
        return Claimed(answer: data, claimed: (try? JSONDecoder().decode(Body.self, from: data))?.claimed ?? [])
    }

    /// `POST /v1/devices/{id}/claims` `{ code }`: where the checkout opened with `code` stands
    /// (`waiting`, `claimed` with the install's tickets, `ended`), and the answer as JSON for
    /// `replaceTickets`. The code travels in a body only.
    func claimCode(_ identity: DeviceIdentity, code: String, locale: String) async throws -> (state: String, answer: Data, claimed: [String]) {
        let data = try await send("POST", "devices/\(identity.id)/claims", query: ["locale": locale],
                                  body: ["code": code], secret: identity.secret)
        struct Body: Decodable { var state: String; var claimed: [String]? }
        let body = try JSONDecoder().decode(Body.self, from: data)
        return (body.state, data, body.claimed ?? [])
    }

    /// `GET /v1/devices/{id}/tickets`: the whole set, as JSON.
    func tickets(_ identity: DeviceIdentity, locale: String) async throws -> Data {
        try await send("GET", "devices/\(identity.id)/tickets", query: ["locale": locale], secret: identity.secret)
    }

    /// `DELETE /v1/devices/{id}/tickets/{ticketId}`: off this install; a pass goes with its bookings.
    func removeTicket(_ identity: DeviceIdentity, ticketId: String) async throws {
        _ = try await send("DELETE", "devices/\(identity.id)/tickets/\(ticketId)", secret: identity.secret)
    }

    func passSessions(_ identity: DeviceIdentity, passId: String, locale: String) async throws -> PassSessions {
        let data = try await send("GET", "devices/\(identity.id)/tickets/\(passId)/sessions", query: ["locale": locale], secret: identity.secret)
        return try JSONDecoder().decode(PassSessions.self, from: data)
    }

    /// `POST …/tickets/{passId}/bookings` `{ sessionId }`: the install's tickets with the booking.
    func book(_ identity: DeviceIdentity, passId: String, sessionId: String, locale: String) async throws -> Data {
        try await send("POST", "devices/\(identity.id)/tickets/\(passId)/bookings", query: ["locale": locale],
                       body: ["sessionId": sessionId], secret: identity.secret)
    }

    /// `DELETE …/tickets/{passId}/bookings/{bookingId}`: the install's tickets after it.
    func cancelBooking(_ identity: DeviceIdentity, passId: String, bookingId: String, locale: String) async throws -> Data {
        try await send("DELETE", "devices/\(identity.id)/tickets/\(passId)/bookings/\(bookingId)", query: ["locale": locale],
                       secret: identity.secret)
    }

    /// `GET /v1/devices/{id}/email`: whether the install can verify an address, and the one it did.
    func email(_ identity: DeviceIdentity) async throws -> DeviceEmail {
        try JSONDecoder().decode(DeviceEmail.self, from: try await send("GET", "devices/\(identity.id)/email", secret: identity.secret))
    }

    /// `POST /v1/devices/{id}/email` `{ email, locale }`: mails a 6-digit code to the address.
    func sendEmailCode(_ identity: DeviceIdentity, email: String, locale: String) async throws {
        _ = try await send("POST", "devices/\(identity.id)/email", body: ["email": email, "locale": locale], secret: identity.secret)
    }

    /// `POST /v1/devices/{id}/email/verify` `{ email, code }`: links the address; the install's
    /// tickets as JSON, those it brings among them.
    func verifyEmail(_ identity: DeviceIdentity, email: String, code: String, locale: String) async throws -> Data {
        try await send("POST", "devices/\(identity.id)/email/verify", query: ["locale": locale],
                       body: ["email": email, "code": code], secret: identity.secret)
    }

    /// `DELETE /v1/devices/{id}/email`: the address leaves the install, with what it brought.
    func removeEmail(_ identity: DeviceIdentity) async throws {
        _ = try await send("DELETE", "devices/\(identity.id)/email", secret: identity.secret)
    }

    /// `GET /v1/events/{id}/checkout?locale=[&testKey=]`, public: the sessions' prices.
    func checkout(eventId: String, locale: String, testKey: String?) async throws -> CheckoutCatalog {
        var query = ["locale": locale]
        if let testKey { query["testKey"] = testKey }
        return try JSONDecoder().decode(CheckoutCatalog.self, from: try await send("GET", "events/\(eventId)/checkout", query: query))
    }

    /// `GET /v1/events/{id}/availability`, public.
    func availability(eventId: String) async throws -> EventAvailability {
        try JSONDecoder().decode(EventAvailability.self, from: try await send("GET", "events/\(eventId)/availability"))
    }
}

/// Links to orders and tickets the install has not claimed yet: kept in the Keychain (this device
/// only, never in a backup or the defaults), so a link opened offline is claimed once the server
/// answers, after a relaunch too. Each is dropped once the server answered it. Beside them, the
/// claim codes of the checkouts the app opened (`CheckoutClaim`), until their order is claimed,
/// ends, or they are an hour old.
protocol PendingClaimStore: Sendable {
    func load() -> [PendingClaim]
    func save(_ claims: [PendingClaim])
    func loadCheckouts() -> [CheckoutClaim]
    func saveCheckouts(_ checkouts: [CheckoutClaim])
}

struct PendingClaim: Codable, Sendable, Equatable {
    var order: Bool
    var token: String
}

/// A checkout the app opened with a claim code (`#claim=`), which the app claims its paid order
/// with by itself (`POST /v1/devices/{id}/claims`). The code is a secret: it is never logged.
struct CheckoutClaim: Codable, Sendable, Equatable {
    var code: String
    var openedAt: Date

    /// How long a code is asked about, from the checkout's opening.
    static let lifetime: TimeInterval = 60 * 60
    /// The most codes kept: the newest.
    static let kept = 5

    /// A new code: 32 random bytes, base64url without padding (43 characters).
    static func newCode() -> String {
        var bytes = [UInt8](repeating: 0, count: 32)
        let status = SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes)
        precondition(status == errSecSuccess, "no random bytes")
        return Data(bytes).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// `url` with the code in its fragment, which never reaches a server: the checkout's script
    /// takes it out of the address and sends it with the order. With the install's verified
    /// address, `email` and `name` beside it, which the checkout fills its form with.
    static func address(_ url: URL, code: String, email: String? = nil, name: String? = nil) -> URL {
        guard var c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        var parts = ["claim=\(code)"]
        if let email, !email.isEmpty { parts.append("email=\(fragmentValue(email))") }
        if let name, !name.isEmpty { parts.append("name=\(fragmentValue(name))") }
        c.percentEncodedFragment = parts.joined(separator: "&")
        return c.url ?? url
    }

    /// A value of the fragment: everything but letters, digits and `-._~` percent-encoded, so `+`,
    /// `&`, `=` and spaces read back as themselves (`URLSearchParams`).
    static func fragmentValue(_ text: String) -> String {
        text.addingPercentEncoding(withAllowedCharacters: .fragmentValue) ?? ""
    }
}

struct KeychainPendingClaims: PendingClaimStore {
    let keychain: Keychain
    let account: String

    init(service: String = (Bundle.main.bundleIdentifier ?? "com.openodeon.app") + ".tickets", eventId: String) {
        keychain = Keychain(service: service)
        account = "\(eventId)|claims"
    }

    func load() -> [PendingClaim] {
        keychain.read(account).flatMap { try? JSONDecoder().decode([PendingClaim].self, from: $0) } ?? []
    }

    func save(_ claims: [PendingClaim]) {
        if claims.isEmpty {
            keychain.delete(account)
        } else if let data = try? JSONEncoder().encode(claims) {
            keychain.write(data, account)
        }
    }

    /// The checkouts' codes, under `{eventId}|checkouts`.
    private var checkouts: String { account.replacingOccurrences(of: "|claims", with: "|checkouts") }

    func loadCheckouts() -> [CheckoutClaim] {
        keychain.read(checkouts).flatMap { try? JSONDecoder().decode([CheckoutClaim].self, from: $0) } ?? []
    }

    func saveCheckouts(_ list: [CheckoutClaim]) {
        if list.isEmpty {
            keychain.delete(checkouts)
        } else if let data = try? JSONEncoder().encode(list) {
            keychain.write(data, checkouts)
        }
    }
}

private extension CharacterSet {
    /// Letters, digits and `-._~`.
    static let fragmentValue = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
}

/// `GET /v1/devices/{id}/email` (`DeviceEmail`): whether the install sends mail (the app hides
/// "Find my tickets by email" when not), the address it verified and the buyer's name of its
/// latest order, which the checkout fills in.
struct DeviceEmail: Codable, Sendable, Equatable {
    var available: Bool
    var email: String?
    var name: String?

    init(available: Bool, email: String? = nil, name: String? = nil) {
        self.available = available
        self.email = email
        self.name = name
    }

    init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        available = (try? c.decode(Bool.self, forKey: .available)) ?? true
        email = try? c.decodeIfPresent(String.self, forKey: .email)
        name = try? c.decodeIfPresent(String.self, forKey: .name)
    }

    private enum CodingKeys: String, CodingKey { case available, email, name }
}
