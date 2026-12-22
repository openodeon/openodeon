import Foundation
import OpenodeonCore
@testable import OpenodeonScan

/// Canned server answers in the shapes apps/server/test/v1/checkin.test.ts receives, over the
/// vectors' first edition (packages/schema/vectors/checkin.json): a valid edition pass and its
/// secret.
enum Fixture {
    static let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../..")
    static let event = "01977c2e-0000-7000-8000-000000000001"
    static let deviceId = "01977c2e-0000-7000-8000-0000000000d1"
    static let list = "01977c2e-0000-7000-8000-00000000011a"
    static let sessionList = "01977c2e-0000-7000-8000-00000000011b"
    static let ticketId = "01977c2e-0000-7000-8000-00000000f001"
    static let api = "https://api.test/v1"
    static let pairingText = #"{"openodeonScan":1,"api":"https://api.test/v1","token":"odeon_cp_abc"}"#
    static let deviceToken = "odeon_cd_xyz"

    struct Vector {
        let group: [String: Any]
        let secret: String
        let seed: String
        let nowMs: Int64
    }

    static func pass() throws -> Vector {
        let data = try Data(contentsOf: repo.appending(path: "packages/schema/vectors/checkin.json"))
        let doc = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        let group = (doc["groups"] as! [[String: Any]])[0]
        let c = (group["cases"] as! [[String: Any]]).first { $0["name"] as? String == "pass on the edition's list" }!
        let expected = c["expected"] as! [String: Any]
        let at = ISO8601DateFormatter().date(from: c["now"] as! String)!
        return Vector(group: group, secret: c["secret"] as! String, seed: expected["seed"] as! String,
                      nowMs: Int64(at.timeIntervalSince1970 * 1000))
    }

    static func json(_ v: Any) -> String {
        String(data: try! JSONSerialization.data(withJSONObject: v), encoding: .utf8)!
    }

    static func body(_ r: ScanRequest) -> [String: Any] {
        guard let b = r.body else { return [:] }
        return (try? JSONSerialization.jsonObject(with: Data(b.utf8)) as? [String: Any]) ?? [:]
    }

    static func device(_ profile: String) -> [String: Any] {
        ["id": deviceId, "eventId": event, "editionId": "01977c2e-5b1a-7d3e-9a4f-3c2b1a0e9d8c",
         "name": "Door 1", "gate": "North", "profile": profile, "listIds": [] as [String],
         "expiresAt": "2027-08-01T00:00:00Z"]
    }

    static func pairAnswer(_ profile: String) -> ScanResponse {
        ScanResponse(status: 201, body: json(["token": deviceToken, "device": device(profile)]))
    }

    /// A `CheckInSync` answer: the edition's list and a session's list, with `extra` merged in.
    static func sync(_ v: Vector, profile: String, extra: [String: Any] = [:]) -> ScanResponse {
        let e = v.group["edition"] as! [String: Any]
        let starts = Int64(v.nowMs / 1000) + 3600
        let iso = { (s: Int64) in ISO8601DateFormatter().string(from: Date(timeIntervalSince1970: Double(s))) }
        var s: [String: Any] = [
            "reset": true, "cursor": "c1", "more": false,
            "device": device(profile),
            "edition": ["id": e["id"]!, "eventId": event, "timeZone": e["timeZone"]!, "dayStartsAt": e["dayStartsAt"]!,
                        "startsOn": e["startsOn"]!, "endsOn": "2027-07-11", "endsAt": "2027-07-12T04:00:00Z"],
            "keys": v.group["keys"]!,
            "types": (v.group["types"] as! [[String: Any]]).map {
                ["id": "01977c2e-0000-7000-8000-00000000000\($0["shortId"]!)", "shortId": $0["shortId"]!, "kind": $0["kind"]!,
                 "scope": "edition", "name": "Festival pass", "checkInText": "Check the wristband colour"]
            },
            "sessions": [["id": "01977c2e-0000-7000-8000-0000000005e1", "shortId": 7, "title": "Opening night",
                          "startsAt": iso(starts), "endsAt": iso(starts + 7200), "placeName": "Main stage", "cancelled": false]],
            "lists": [
                ["id": list, "name": "Main gate", "automatic": false, "admits": ["kind": "edition"], "fastMode": false],
                ["id": sessionList, "automatic": true, "admits": ["kind": "session", "sessionShortId": 7],
                 "sessionId": "01977c2e-0000-7000-8000-0000000005e1",
                 "validFrom": iso(starts - 3600), "validUntil": iso(starts + 10800), "fastMode": true],
            ],
            "revoked": [] as [String], "unrevoked": [] as [String],
            "scannedTickets": [] as [Any], "scans": [] as [Any],
        ]
        for (k, x) in extra { s[k] = x }
        return ScanResponse(status: 200, body: json(s))
    }

    static func names(_ v: Vector) -> [String: Any] {
        ["tickets": [["id": ticketId, "seed": v.seed, "state": "valid", "typeShortId": 1,
                      "holderName": "Ada Lovelace", "orderCode": "K7QX"]]]
    }
}

/// A server that answers from a handler and records what it was asked. Nil: no answer.
final class FakeTransport: ScanTransport, @unchecked Sendable {
    struct Call {
        let request: ScanRequest
        let token: String?
    }

    private let lock = NSLock()
    private var _calls: [Call] = []
    private var _handler: @Sendable (ScanRequest) -> ScanResponse? = { _ in nil }
    private var _holdsCounts = false
    private var _held: [CheckedContinuation<ScanResponse?, Never>] = []

    var calls: [Call] { lock.withLock { _calls } }
    var countsCalls: [ScanRequest] { calls.map(\.request).filter { $0.url.hasSuffix("/counts") } }

    /// From now on a counts request waits for `answerCounts`, cancelled or not.
    func holdCounts() { lock.withLock { _holdsCounts = true } }

    /// Answers the counts request that has waited longest.
    func answerCounts(_ response: ScanResponse?) {
        let held = lock.withLock { _held.isEmpty ? nil : _held.removeFirst() }
        held?.resume(returning: response)
    }

    func answer(_ handler: @escaping @Sendable (ScanRequest) -> ScanResponse?) {
        lock.withLock { _handler = handler }
    }

    func send(_ request: ScanRequest, token: String?) async -> ScanResponse? {
        let handler = lock.withLock {
            _calls.append(Call(request: request, token: token))
            return _handler
        }
        if request.url.hasSuffix("/counts"), lock.withLock({ _holdsCounts }) {
            return await withCheckedContinuation { c in lock.withLock { _held.append(c) } }
        }
        return handler(request)
    }

    /// Pairing, then the given sync page for every download; other calls get no answer unless
    /// `other` answers them.
    func server(_ v: Fixture.Vector, profile: String, extra: [String: Any] = [:], other: @escaping @Sendable (ScanRequest) -> ScanResponse? = { _ in nil }) {
        let pair = Fixture.pairAnswer(profile), page = Fixture.sync(v, profile: profile, extra: extra)
        answer { r in
            if r.url.hasSuffix("/checkin/pair") { return pair }
            if r.url.contains("/checkin/device/sync") { return page }
            return other(r)
        }
    }
}

final class MemoryTokens: TokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var token: String?

    func read() -> String? { lock.withLock { token } }
    func write(_ token: String) throws { lock.withLock { self.token = token } }
    func delete() { lock.withLock { token = nil } }
}

final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var ms: Int64

    init(_ ms: Int64) { self.ms = ms }
    var now: Int64 { lock.withLock { ms } }
    func advance(_ by: Int64) { lock.withLock { ms += by } }
}

@MainActor
func makeModel(transport: FakeTransport, tokens: MemoryTokens = MemoryTokens(), clock: TestClock) async throws -> ScanModel {
    let dir = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let core = try await ScanCore.open(path: dir.appending(path: "checkin.sqlite").path)
    return ScanModel(core: core, transport: transport, tokens: tokens, strings: Strings(localeIdentifier: "en"),
                     platform: "ios test", appVersion: "0.1.0", now: { clock.now })
}
