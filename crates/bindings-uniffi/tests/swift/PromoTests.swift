// packages/schema/vectors/promos.json through the Swift bindings, with the records an app
// builds: the draw is deterministic from its seed, so both apps must show what the website shows.
import Foundation
import OpenodeonCore
import XCTest

private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../..")

private func listSlot(_ s: String) -> PromoListSlot {
    switch s {
    case "lineup": .lineup
    case "schedule": .schedule
    case "places": .places
    case "search": .search
    default: .favorites
    }
}

private func detailSlot(_ s: String) -> PromoDetailSlot {
    switch s {
    case "participant": .participant
    case "session": .session
    case "activity": .activity
    default: .place
    }
}

/// A vector's request as the record an app builds.
private func request(_ v: [String: Any]) -> PromoRequest {
    let slot = v["slot"] as! String
    switch slot {
    case "block":
        return .block(promoIds: v["promoIds"] as? [String])
    case "more":
        return .screen(slot: .more)
    case "lineup", "schedule", "places", "search", "favorites":
        if let rows = v["rows"] as? Int {
            return .rows(slot: listSlot(slot), rows: UInt32(rows))
        }
        return .groups(slot: listSlot(slot), groupRows: (v["groups"] as! [Int]).map { UInt32($0) })
    default:
        return .detail(slot: detailSlot(slot), targetId: v["targetId"] as! String)
    }
}

private func milliseconds(_ instant: String) -> Int64 {
    let f = ISO8601DateFormatter()
    f.formatOptions = instant.contains(".") ? [.withInternetDateTime, .withFractionalSeconds] : [.withInternetDateTime]
    return Int64((f.date(from: instant)!.timeIntervalSince1970 * 1000).rounded())
}

final class PromoTests: XCTestCase {
    func testTheDrawsHoldTheVectors() throws {
        let data = try Data(contentsOf: repo.appendingPathComponent("packages/schema/vectors/promos.json"))
        let doc = try JSONSerialization.jsonObject(with: data) as! [String: Any]
        let draws = doc["draws"] as! [[String: Any]]
        for c in draws {
            let items = String(decoding: try JSONSerialization.data(withJSONObject: c["items"]!), as: UTF8.self)
            let slots = (c["slots"] as! [[String: Any]]).map(request)
            let got = try drawPromos(
                items: items, slots: slots, nowMs: milliseconds(c["now"] as! String),
                seed: (c["seed"] as! NSNumber).uint32Value)
            let expected = c["expected"] as! [String: Any]
            let shown = got.slots.map { $0.map { ["before": Int($0.before), "promoId": $0.promoId] as NSDictionary } }
            let want = (expected["slots"] as! [[[String: Any]]]).map { $0.map { $0 as NSDictionary } }
            XCTAssertEqual(shown, want, c["name"] as! String)
            XCTAssertEqual(got.nextChangeMs, (expected["nextChange"] as? String).map(milliseconds), c["name"] as! String)
        }
        XCTAssertGreaterThan(draws.count, 40)
    }

    func testItemsThatAreNotAnArrayThrow() {
        XCTAssertThrowsError(try drawPromos(items: "{}", slots: [], nowMs: 0, seed: 0)) { error in
            guard case CoreError.InvalidJson = error else {
                return XCTFail("unexpected \(error)")
            }
        }
    }
}
