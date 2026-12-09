// openodeon Scan's engine through the Swift bindings, end to end with canned server answers in
// the shapes apps/server/test/v1/checkin.test.ts receives: pairing, a sync round, an online
// scan, a timeout decided on the device with the same nonce, the upload, undo, the local-first
// switch, search, counts and the wipe on a revoked device. Secrets come from
// packages/schema/vectors/checkin.json.
import Foundation
import OpenodeonCore
import XCTest

private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../..")

private let event = "01977c2e-0000-7000-8000-000000000001"
private let deviceId = "01977c2e-0000-7000-8000-0000000000d1"
private let list = "01977c2e-0000-7000-8000-00000000011a"
private let ticketId = "01977c2e-0000-7000-8000-00000000f001"

private struct Vector {
    let group: [String: Any]
    let secret: String
    let seed: String
    let nowMs: Int64
}

/// The vectors' first group and its "pass on the edition's list" case: a valid edition pass.
private func pass() throws -> Vector {
    let data = try Data(contentsOf: repo.appendingPathComponent("packages/schema/vectors/checkin.json"))
    let doc = try JSONSerialization.jsonObject(with: data) as! [String: Any]
    let group = (doc["groups"] as! [[String: Any]])[0]
    let c = (group["cases"] as! [[String: Any]]).first { $0["name"] as? String == "pass on the edition's list" }!
    let expected = c["expected"] as! [String: Any]
    let at = ISO8601DateFormatter().date(from: c["now"] as! String)!
    return Vector(
        group: group, secret: c["secret"] as! String, seed: expected["seed"] as! String,
        nowMs: Int64(at.timeIntervalSince1970 * 1000)
    )
}

private func json(_ v: Any) -> String {
    String(data: try! JSONSerialization.data(withJSONObject: v), encoding: .utf8)!
}

private func device(_ profile: String) -> [String: Any] {
    ["id": deviceId, "eventId": event, "editionId": "01977c2e-5b1a-7d3e-9a4f-3c2b1a0e9d8c",
     "name": "Door 1", "gate": "North", "profile": profile, "listIds": [] as [String],
     "expiresAt": "2027-08-01T00:00:00Z"]
}

/// A `CheckInSync` answer for the vector's edition, with `extra` merged in.
private func sync(_ v: Vector, profile: String, reset: Bool, cursor: String, more: Bool = false, extra: [String: Any] = [:]) -> ScanResponse {
    let e = v.group["edition"] as! [String: Any]
    var s: [String: Any] = [
        "reset": reset, "cursor": cursor, "more": more,
        "device": device(profile),
        "edition": ["id": e["id"]!, "eventId": event, "timeZone": e["timeZone"]!, "dayStartsAt": e["dayStartsAt"]!,
                    "startsOn": e["startsOn"]!, "endsOn": "2027-07-11", "endsAt": "2027-07-12T04:00:00Z"],
        "keys": v.group["keys"]!,
        "types": (v.group["types"] as! [[String: Any]]).map {
            ["id": "01977c2e-0000-7000-8000-00000000000\($0["shortId"]!)", "shortId": $0["shortId"]!, "kind": $0["kind"]!,
             "scope": "edition", "name": "Festival pass", "checkInText": "Check wristband"]
        },
        "sessions": [] as [Any],
        "lists": [["id": list, "name": "Main gate", "automatic": false, "admits": ["kind": "edition"], "fastMode": false]],
        "revoked": [] as [String], "unrevoked": [] as [String],
        "scannedTickets": [] as [Any], "scans": [] as [Any],
    ]
    for (k, x) in extra { s[k] = x }
    return ScanResponse(status: 200, body: json(s))
}

private func body(_ r: ScanRequest) -> [String: Any] {
    try! JSONSerialization.jsonObject(with: r.body!.data(using: .utf8)!) as! [String: Any]
}

private func paired(_ profile: String, _ v: Vector) throws -> ScanEngine {
    let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    let engine = try ScanEngine.open(path: dir.appendingPathComponent("checkin.sqlite").path)
    let code = try parseScanPairingCode(text: #"{"openodeonScan":1,"api":"https://api.test/v1","token":"odeon_cp_abc"}"#)
    let request = scanPairRequest(code: code, platform: "ios 18.2", appVersion: "1.0")
    XCTAssertEqual(request.url, "https://api.test/v1/checkin/pair")
    XCTAssertFalse(request.authorized)
    let pairing = try engine.applyPairing(
        code: code,
        response: ScanResponse(status: 201, body: json(["token": "odeon_cd_xyz", "device": device(profile)])),
        nowMs: v.nowMs
    )
    XCTAssertEqual(pairing.token, "odeon_cd_xyz")
    XCTAssertEqual(pairing.device.profile, profile == "names" ? .names : .gate)
    return engine
}

/// Run a sync round against canned answers: uploads first, then pages.
private func round(_ engine: ScanEngine, now: Int64, uploads: [ScanResponse] = [], pages: [ScanResponse]) throws -> [String] {
    var steps: [String] = []
    var uploads = uploads, pages = pages
    engine.beginSync()
    loop: while true {
        switch try engine.nextSyncStep(nowMs: now) {
        case let .upload(request, _):
            XCTAssertTrue(request.authorized)
            steps.append("upload")
            _ = try engine.applyUpload(response: uploads.removeFirst())
        case let .download(request):
            XCTAssertTrue(request.url.hasPrefix("https://api.test/v1/checkin/device/sync"))
            steps.append("download")
            _ = try engine.applySync(response: pages.removeFirst(), nowMs: now)
        case .done:
            break loop
        }
    }
    return steps
}

final class ScanTests: XCTestCase {
    func testPairSyncScanOnlineThenOffline() throws {
        let v = try pass()
        let engine = try paired("gate", v)
        XCTAssertEqual(try round(engine, now: v.nowMs, pages: [
            sync(v, profile: "gate", reset: true, cursor: "c1", more: true),
            sync(v, profile: "gate", reset: false, cursor: "c2"),
        ]), ["download", "download"])
        XCTAssertEqual(try engine.lists().map(\.name), ["Main gate"])
        XCTAssertEqual(try engine.status(nowMs: v.nowMs).lastSyncAtMs, v.nowMs)

        // Online first: the server answers ok and records it.
        guard case let .ask(pending, request) = try engine.beginScan(secret: v.secret, listId: list, nowMs: v.nowMs) else {
            return XCTFail("online first")
        }
        XCTAssertEqual(request.timeoutMs, 800)
        XCTAssertEqual(body(request)["nonce"] as? String, pending.nonce)
        let ok = try engine.finishScan(pending: pending, response: ScanResponse(status: 200, body: json([
            "outcome": "ok", "nonce": pending.nonce, "recorded": true, "scanId": "01977c2e-0000-7000-8000-0000000c0001",
            "seed": v.seed, "ticket": ["id": ticketId, "typeShortId": 1, "typeName": "Festival pass"],
        ])), nowMs: v.nowMs + 100)
        XCTAssertEqual(ok.outcome, .ok)
        XCTAssertEqual(ok.decidedBy, .server)
        XCTAssertFalse(ok.queued)
        XCTAssertEqual(ok.checkInText, "Check wristband")

        // Held under the camera: ignored.
        XCTAssertEqual(try engine.beginScan(secret: v.secret, listId: list, nowMs: v.nowMs + 1_000), .ignored)

        // A timeout: decided here with the same nonce, already used on this list.
        guard case let .ask(again, _) = try engine.beginScan(secret: v.secret, listId: list, nowMs: v.nowMs + 5_000) else {
            return XCTFail("online first")
        }
        let used = try engine.finishScanUnanswered(pending: again, nowMs: v.nowMs + 5_800)
        XCTAssertEqual(used.outcome, .alreadyUsed)
        XCTAssertEqual(used.nonce, again.nonce)
        XCTAssertEqual(used.decidedBy, .device(reason: .noAnswer))
        XCTAssertEqual(used.firstScan?.device, "Door 1 (North)")
        XCTAssertFalse(used.recorded)

        // A device that synced the earlier scan of another device finds it offline too.
        engine.setOffline(offline: true)
        XCTAssertEqual(try engine.status(nowMs: v.nowMs).connectivity, .offline)
    }

    func testOfflineAdmissionUploadsAndUndoes() throws {
        let v = try pass()
        let engine = try paired("gate", v)
        _ = try round(engine, now: v.nowMs, pages: [sync(v, profile: "gate", reset: true, cursor: "c1")])
        engine.setOffline(offline: true)
        guard case let .decided(r) = try engine.beginScan(secret: v.secret, listId: list, nowMs: v.nowMs) else {
            return XCTFail("offline")
        }
        XCTAssertEqual(r.outcome, .ok)
        XCTAssertEqual(r.decidedBy, .device(reason: .offline))
        XCTAssertTrue(r.queued)
        XCTAssertEqual(try engine.undoable(nowMs: v.nowMs).map(\.nonce), [r.nonce])
        XCTAssertEqual(try engine.beginUndo(nonce: r.nonce, nowMs: v.nowMs + 60_000), .done(result: .queued))

        guard case let .upload(request, items) = try engine.nextSyncStep(nowMs: v.nowMs) else {
            return XCTFail("upload before download")
        }
        XCTAssertEqual(items, 2)
        let sent = body(request)["items"] as! [[String: Any]]
        XCTAssertEqual(sent.map { $0["kind"] as! String }, ["scan", "undo"])
        XCTAssertEqual(sent[0]["secret"] as? String, v.secret)
        let applied = try engine.applyUpload(response: ScanResponse(status: 200, body: json(["results": [
            ["kind": "scan", "nonce": r.nonce, "result": "recorded", "scanId": "01977c2e-0000-7000-8000-0000000c0002"],
            ["kind": "undo", "nonce": r.nonce, "result": "undone"],
        ]])))
        XCTAssertEqual(applied.recorded, 1)
        XCTAssertEqual(applied.undone, 1)
        XCTAssertEqual(applied.remaining, 0)
    }

    func testThreeTimeoutsSwitchToLocalFirst() throws {
        let v = try pass()
        let engine = try paired("gate", v)
        _ = try round(engine, now: v.nowMs, pages: [sync(v, profile: "gate", reset: true, cursor: "c1")])
        for i in 0 ..< 3 {
            let t = v.nowMs + Int64(i) * 5_000
            guard case let .ask(p, _) = try engine.beginScan(secret: v.secret, listId: list, nowMs: t) else {
                return XCTFail("online until the third miss")
            }
            _ = try engine.finishScanUnanswered(pending: p, nowMs: t + 800)
        }
        guard case let .localFirst(until) = try engine.status(nowMs: v.nowMs + 12_000).connectivity else {
            return XCTFail("local-first")
        }
        XCTAssertEqual(until, v.nowMs + 10_800 + 30_000)
        XCTAssertEqual(scanProbeIntervalMs(), 5_000)
        let probe = try engine.probeRequest()
        XCTAssertEqual(probe.url, "https://api.test/v1/checkin/device")
        try engine.applyProbe(response: ScanResponse(status: 200, body: json(device("gate"))), nowMs: v.nowMs + 13_000)
        XCTAssertEqual(try engine.status(nowMs: v.nowMs + 13_000).connectivity, .online)
    }

    func testNamesSearchAndCounts() throws {
        let v = try pass()
        let engine = try paired("names", v)
        _ = try round(engine, now: v.nowMs, pages: [sync(v, profile: "names", reset: true, cursor: "c1", extra: [
            "tickets": [["id": ticketId, "seed": v.seed, "state": "valid", "typeShortId": 1,
                         "holderName": "Ada Lovelace", "orderCode": "K7QX"]],
        ])])
        let hits = try engine.search(listId: list, query: "lovelace", limit: 10)
        XCTAssertEqual(hits.map(\.ticketId), [ticketId])
        XCTAssertEqual(hits.first?.state, .valid)
        engine.setOffline(offline: true)
        guard case let .decided(r) = try engine.beginScan(secret: v.secret, listId: list, nowMs: v.nowMs) else {
            return XCTFail("offline")
        }
        XCTAssertEqual(r.holderName, "Ada Lovelace")
        XCTAssertEqual(r.orderCode, "K7QX")
        let counts = try engine.counts(listId: list)
        XCTAssertEqual(counts.admitted, 1)
        XCTAssertEqual(counts.expected, 1)
    }

    func testARevokedDeviceIsWiped() throws {
        let v = try pass()
        let engine = try paired("gate", v)
        engine.beginSync()
        guard case .download = try engine.nextSyncStep(nowMs: v.nowMs) else { return XCTFail() }
        XCTAssertThrowsError(try engine.applySync(
            response: ScanResponse(status: 401, body: #"{"error":{"code":"device_revoked","message":"x"}}"#),
            nowMs: v.nowMs
        )) { error in
            XCTAssertEqual(error as? ScanError, .Unpaired(reason: .revoked))
        }
        XCTAssertNil(try engine.device())
        XCTAssertThrowsError(try engine.beginScan(secret: v.secret, listId: list, nowMs: v.nowMs)) { error in
            XCTAssertEqual(error as? ScanError, .NotPaired)
        }
    }

    func testClaimedTicketsInTheContentStore() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let store = try Store.open(path: dir.appendingPathComponent("store.sqlite").path)
        let session = "01977c2e-0000-7000-8000-0000000005e1"
        XCTAssertEqual(try store.replaceTickets(answer: json(["tickets": [
            ["id": "t1", "sessionId": session, "state": "valid", "name": "Concert", "secret": "ABC",
             "orderCode": "K7QX", "capability": "view", "personalized": false],
            ["id": "t2", "state": "valid", "name": "Pass", "capability": "manage"],
        ]])), 2)
        XCTAssertEqual(try store.sessionTickets(sessionId: session).map(\.id), ["t1"])
        XCTAssertTrue(try store.upsertTicket(ticket: json(["id": "t2", "state": "cancelled"])))
        XCTAssertEqual(try store.tickets().map(\.state), ["valid", "cancelled"])
        try store.clearTickets()
        XCTAssertTrue(try store.tickets().isEmpty)
    }
}
