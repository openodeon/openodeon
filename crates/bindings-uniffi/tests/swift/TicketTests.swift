// packages/schema/vectors/checkin.json and ticket-secrets.json through the Swift bindings, with
// the records openodeon Scan builds: a scanner must decide every scan as the server does.
import Foundation
import OpenodeonCore
import XCTest

private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../..")

private func vectors(_ name: String) throws -> [String: Any] {
    let data = try Data(contentsOf: repo.appendingPathComponent("packages/schema/vectors/\(name)"))
    return try JSONSerialization.jsonObject(with: data) as! [String: Any]
}

private func ms(_ s: Any?) -> Int64 {
    let f = ISO8601DateFormatter()
    return Int64(f.date(from: s as! String)!.timeIntervalSince1970 * 1000)
}

private func keys(_ v: Any?) -> [TicketKey] {
    (v as! [[String: Any]]).map { TicketKey(kid: UInt8($0["kid"] as! Int), publicKey: $0["publicKey"] as! String) }
}

private let outcomes: [CheckInOutcome: String] = [
    .ok: "ok", .alreadyUsed: "already_used", .cancelled: "cancelled", .blocked: "blocked",
    .revoked: "revoked", .wrongList: "wrong_list", .notYetValid: "not_yet_valid",
    .expired: "expired", .test: "test", .unknown: "unknown",
]

/// A vector's case as the records a scanner builds.
private func input(_ group: [String: Any], _ c: [String: Any]) -> CheckInInput {
    let e = group["edition"] as! [String: Any]
    let l = c["list"] as! [String: Any]
    let a = l["admits"] as! [String: Any]
    let admits: CheckInAdmits = switch a["kind"] as! String {
    case "edition": .edition
    case "day": .day(day: a["day"] as! String)
    default: .session(sessionShortId: UInt32(a["sessionShortId"] as! Int))
    }
    let ticket = (c["ticket"] as? [String: Any]).map { t in
        TicketRecord(
            state: t["state"] as! String == "valid" ? .valid : t["state"] as! String == "cancelled" ? .cancelled : .blocked,
            typeShortId: UInt16(t["typeShortId"] as! Int),
            sessionShortId: (t["sessionShortId"] as? Int).map { UInt32($0) }
        )
    }
    return CheckInInput(
        secret: c["secret"] as! String,
        nowMs: ms(c["now"]),
        edition: CheckInEdition(
            id: e["id"] as! String,
            timeZone: e["timeZone"] as! String,
            dayStartsAt: e["dayStartsAt"] as! String,
            startsOn: e["startsOn"] as? String
        ),
        keys: keys(group["keys"]),
        list: CheckInList(
            admits: admits,
            typeShortIds: (l["typeShortIds"] as? [Int])?.map { UInt16($0) },
            validFromMs: l["validFrom"].map { ms($0) },
            validUntilMs: l["validUntil"].map { ms($0) }
        ),
        ticket: ticket,
        scans: ((c["scans"] as? [[String: Any]]) ?? []).map { PriorScan(atMs: ms($0["at"]), device: $0["device"] as! String) },
        revoked: (c["revoked"] as? [String]) ?? [],
        types: (group["types"] as! [[String: Any]]).map {
            CheckInTicketType(shortId: UInt16($0["shortId"] as! Int), kind: $0["kind"] as! String == "addon" ? .addon : .admission)
        }
    )
}

final class TicketTests: XCTestCase {
    func testCheckInVectors() throws {
        var n = 0
        for group in try vectors("checkin.json")["groups"] as! [[String: Any]] {
            for c in group["cases"] as! [[String: Any]] {
                let name = c["name"] as! String
                let x = c["expected"] as! [String: Any]
                let d = try decideCheckIn(input: input(group, c))
                XCTAssertEqual(outcomes[d.outcome], x["outcome"] as? String, name)
                XCTAssertEqual(d.seed, x["seed"] as? String, name)
                XCTAssertEqual(d.typeShortId.map { Int($0) }, x["typeShortId"] as? Int, name)
                if let f = x["firstScan"] as? [String: Any] {
                    XCTAssertEqual(d.firstScan, PriorScan(atMs: ms(f["at"]), device: f["device"] as! String), name)
                    XCTAssertEqual(Int(d.scanCount), x["scanCount"] as? Int, name)
                } else {
                    XCTAssertNil(d.firstScan, name)
                }
                n += 1
            }
        }
        XCTAssertGreaterThan(n, 70)
    }

    func testSecrets() throws {
        let doc = try vectors("ticket-secrets.json")
        let editionId = doc["editionId"] as! String
        for c in doc["encodings"] as! [[String: Any]] {
            let t = try parseTicketSecret(secret: c["secret"] as! String)
            let x = c["ticket"] as! [String: Any]
            XCTAssertEqual(t.seed, x["seed"] as? String)
            XCTAssertTrue(try verifyTicketSecret(secret: c["secret"] as! String, editionId: editionId, keys: keys(doc["keys"])))
        }
        for c in doc["malformed"] as! [[String: Any]] {
            XCTAssertThrowsError(try parseTicketSecret(secret: c["secret"] as! String)) { error in
                guard case CoreError.InvalidInput = error else { return XCTFail("unexpected \(error)") }
            }
        }
        for c in doc["verifications"] as! [[String: Any]] {
            let got = try verifyTicketSecret(secret: c["secret"] as! String, editionId: c["editionId"] as! String, keys: keys(c["keys"]))
            XCTAssertEqual(got, c["expected"] as? Bool, c["name"] as! String)
        }
    }
}
