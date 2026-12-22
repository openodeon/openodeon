import OpenodeonCore
import XCTest
@testable import OpenodeonScan

/// openodeon Scan's flows through `ScanModel` over the real engine and a fake server: pairing by
/// text and by an invite link, the first sync, an online answer, a timeout decided on the device
/// with the scan's nonce, the manual offline switch with undo, and a revoked device sent back to
/// pairing.
@MainActor
final class ScanFlowTests: XCTestCase {
    private func paired(other: @escaping @Sendable (ScanRequest) -> ScanResponse? = { _ in nil }) async throws
        -> (ScanModel, FakeTransport, MemoryTokens, TestClock, Fixture.Vector) {
        let v = try Fixture.pass()
        let transport = FakeTransport()
        transport.server(v, profile: "gate", other: other)
        let tokens = MemoryTokens()
        let clock = TestClock(v.nowMs)
        let model = try await makeModel(transport: transport, tokens: tokens, clock: clock)
        await model.pair(Fixture.pairingText)
        return (model, transport, tokens, clock, v)
    }

    func testPairsStoresTheTokenAndSyncs() async throws {
        let (model, transport, tokens, _, _) = try await paired()
        XCTAssertEqual(model.phase, .ready)
        XCTAssertNil(model.pairingProblem)
        XCTAssertEqual(tokens.read(), Fixture.deviceToken)
        XCTAssertEqual(model.device?.name, "Door 1")
        XCTAssertEqual(model.lists.map(\.id), [Fixture.list, Fixture.sessionList])
        XCTAssertEqual(model.lists.last?.sessionTitle, "Opening night")
        XCTAssertNotNil(model.status?.lastSyncAtMs)
        let pair = transport.calls[0]
        XCTAssertEqual(pair.request.url, "\(Fixture.api)/checkin/pair")
        XCTAssertNil(pair.token)
        XCTAssertEqual(Fixture.body(pair.request)["platform"] as? String, "ios test")
        // Every later call carries the device token.
        XCTAssertTrue(transport.calls.dropFirst().allSatisfy { $0.token == Fixture.deviceToken })
    }

    private static let link = URL(string: "openodeon-scan://pair?link=https%3A%2F%2Fapi.test%2Fscan%2Fpair%2Fodeon_cp_abc")!

    func testAnInviteLinkPairs() async throws {
        let v = try Fixture.pass()
        let transport = FakeTransport()
        transport.server(v, profile: "gate")
        let tokens = MemoryTokens()
        let model = try await makeModel(transport: transport, tokens: tokens, clock: TestClock(v.nowMs))
        await model.start()
        XCTAssertEqual(model.phase, .pairing)
        XCTAssertTrue(transport.calls.isEmpty)

        await model.open(link: Self.link)
        XCTAssertEqual(model.phase, .ready)
        XCTAssertNil(model.pairingProblem)
        XCTAssertFalse(model.linkWhilePaired)
        XCTAssertEqual(tokens.read(), Fixture.deviceToken)
        let pair = transport.calls[0].request
        XCTAssertEqual(pair.url, "\(Fixture.api)/checkin/pair")
        XCTAssertEqual(Fixture.body(pair)["token"] as? String, "odeon_cp_abc")
    }

    func testAnotherAddressIsIgnored() async throws {
        let v = try Fixture.pass()
        let transport = FakeTransport()
        transport.server(v, profile: "gate")
        let model = try await makeModel(transport: transport, clock: TestClock(v.nowMs))
        await model.start()
        let query = "?link=https%3A%2F%2Fapi.test%2Fscan%2Fpair%2Fodeon_cp_abc"
        for address in ["openodeon-go://pair\(query)", "openodeon-scan://open\(query)", "https://api.test/scan/pair/odeon_cp_abc"] {
            await model.open(link: URL(string: address)!)
        }
        XCTAssertEqual(model.phase, .pairing)
        XCTAssertNil(model.pairingProblem)
        XCTAssertTrue(transport.calls.isEmpty)

        let (ready, served, _, _, _) = try await paired()
        let before = served.calls.count
        await ready.open(link: URL(string: "openodeon-go://pair\(query)")!)
        XCTAssertFalse(ready.linkWhilePaired)
        XCTAssertEqual(served.calls.count, before)
    }

    func testTheServerAnswersAScan() async throws {
        let seed = try Fixture.pass().seed
        let (model, transport, _, _, v) = try await paired { r in
            guard r.url.contains("/checkin/device/scans") else { return nil }
            let nonce = Fixture.body(r)["nonce"] as! String
            return ScanResponse(status: 200, body: Fixture.json([
                "outcome": "ok", "nonce": nonce, "recorded": true, "scanId": "01977c2e-0000-7000-8000-0000000c0001",
                "seed": seed, "ticket": ["id": Fixture.ticketId, "typeShortId": 1, "typeName": "Festival pass"],
            ]))
        }
        model.listId = Fixture.list
        await model.scan(v.secret)
        let shown = try XCTUnwrap(model.result)
        XCTAssertEqual(shown.result.outcome, .ok)
        XCTAssertEqual(shown.result.decidedBy, .server)
        XCTAssertFalse(shown.result.queued)
        XCTAssertEqual(shown.tone, .checkIn)
        XCTAssertTrue(shown.sticky)
        let asked = try XCTUnwrap(transport.calls.last { $0.request.url.contains("/checkin/device/scans") }).request
        XCTAssertEqual(asked.timeoutMs, 800)
        XCTAssertEqual(Fixture.body(asked)["nonce"] as? String, shown.result.nonce)

        // While a result asks for a check, a new code is not taken.
        await model.scan("NOT A TICKET")
        XCTAssertEqual(model.result?.id, shown.id)
        model.dismissResult()
        XCTAssertNil(model.result)
    }

    func testATimeoutIsDecidedOnTheDeviceWithTheSameNonce() async throws {
        let (model, transport, _, _, v) = try await paired()
        model.listId = Fixture.list
        await model.scan(v.secret)
        let asked = try XCTUnwrap(transport.calls.last { $0.request.url.contains("/checkin/device/scans") })
        let r = try XCTUnwrap(model.result).result
        XCTAssertEqual(r.outcome, .ok)
        XCTAssertEqual(r.decidedBy, .device(reason: .noAnswer))
        XCTAssertEqual(r.nonce, Fixture.body(asked.request)["nonce"] as? String)
        XCTAssertTrue(r.queued)
        XCTAssertEqual(model.status?.queued, 1)
        XCTAssertEqual(model.undoable.map(\.nonce), [r.nonce])
        // Counts fall back to the device's own.
        await model.countsTask?.value
        XCTAssertEqual(model.counts?.admitted, 1)
    }

    /// The server's answer to a scan of any ticket.
    private nonisolated static func admitted(_ r: ScanRequest) -> ScanResponse {
        ScanResponse(status: 200, body: Fixture.json([
            "outcome": "ok", "nonce": Fixture.body(r)["nonce"]!, "recorded": true, "scanId": UUID().uuidString.lowercased(),
        ]))
    }

    private static func counts(_ admitted: Int) -> ScanResponse {
        ScanResponse(status: 200, body: Fixture.json(["listId": Fixture.list, "admitted": admitted, "expected": 500, "types": [] as [Any]]))
    }

    private func waitForCountsCalls(_ n: Int, _ transport: FakeTransport) async throws {
        for _ in 0..<200 where transport.countsCalls.count < n { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(transport.countsCalls.count, n)
    }

    func testTheNextScanDoesNotWaitForTheCounts() async throws {
        let (model, transport, _, clock, _) = try await paired { r in
            r.url.contains("/checkin/device/scans") ? Self.admitted(r) : nil
        }
        model.listId = Fixture.list
        transport.holdCounts()
        await model.scan("FIRST")
        let first = try XCTUnwrap(model.result)
        try await waitForCountsCalls(1, transport)
        XCTAssertEqual(transport.countsCalls.first?.timeoutMs, 3_000)

        // The same card still under the camera is no new scan.
        clock.advance(1_000)
        await model.scan("FIRST")
        XCTAssertEqual(model.result?.id, first.id)

        // Other cards are, with the counts still unanswered: they share one more request.
        await model.scan("SECOND")
        await model.scan("THIRD")
        XCTAssertNotEqual(model.result?.id, first.id)
        XCTAssertEqual(transport.calls.filter { $0.request.url.contains("/checkin/device/scans") }.count, 3)
        XCTAssertEqual(transport.countsCalls.count, 1)

        transport.answerCounts(Self.counts(1))
        try await waitForCountsCalls(2, transport)
        transport.answerCounts(Self.counts(3))
        await model.countsTask?.value
        XCTAssertEqual(model.counts?.admitted, 3)
        XCTAssertEqual(transport.countsCalls.count, 2)
    }

    func testALateCountsAnswerIsNotShownOnAnotherList() async throws {
        let (model, transport, tokens, _, _) = try await paired()
        transport.holdCounts()
        model.listId = Fixture.list
        model.refreshCounts()
        let left = model.countsTask
        try await waitForCountsCalls(1, transport)
        model.listId = Fixture.sessionList
        transport.answerCounts(Self.counts(9))
        await left?.value
        XCTAssertNil(model.counts)

        // Unpaired meanwhile: a late refusal erases nothing and says nothing.
        model.refreshCounts()
        let unpaired = model.countsTask
        try await waitForCountsCalls(2, transport)
        await model.unpairAndErase()
        await model.pair(Fixture.pairingText)
        transport.answerCounts(ScanResponse(status: 401, body: #"{"error":{"code":"device_revoked","message":"x"}}"#))
        await unpaired?.value
        XCTAssertEqual(model.phase, .ready)
        XCTAssertEqual(tokens.read(), Fixture.deviceToken)
        XCTAssertNil(model.counts)
    }

    func testOfflineScansQueueAndUndo() async throws {
        let (model, transport, _, clock, v) = try await paired()
        model.listId = Fixture.list
        await model.setOffline(true)
        XCTAssertTrue(model.manualOffline)
        let before = transport.calls.count
        await model.scan(v.secret)
        XCTAssertEqual(transport.calls.count, before, "offline: no call")
        let r = try XCTUnwrap(model.result).result
        XCTAssertEqual(r.decidedBy, .device(reason: .offline))
        XCTAssertTrue(r.queued)

        // Held under the camera: ignored.
        clock.advance(1_000)
        model.dismissResult()
        await model.scan(v.secret)
        XCTAssertNil(model.result)

        clock.advance(60_000)
        await model.undoLast()
        XCTAssertEqual(model.notice, .undo(.queued))
        XCTAssertTrue(model.undoable.isEmpty)
        XCTAssertEqual(model.status?.queued, 2)

        // Back online: the scan and its undo go up in one upload, in order.
        transport.server(v, profile: "gate") { r in
            guard r.url.hasSuffix("/checkin/device/uploads") else { return nil }
            let items = Fixture.body(r)["items"] as! [[String: Any]]
            return ScanResponse(status: 200, body: Fixture.json(["results": items.map { i in
                ["kind": i["kind"]!, "nonce": i["nonce"]!, "result": i["kind"] as! String == "scan" ? "recorded" : "undone"]
            }]))
        }
        await model.setOffline(false)
        let upload = try XCTUnwrap(transport.calls.last { $0.request.url.hasSuffix("/checkin/device/uploads") })
        XCTAssertEqual((Fixture.body(upload.request)["items"] as! [[String: Any]]).map { $0["kind"] as! String }, ["scan", "undo"])
        XCTAssertEqual(model.status?.queued, 0)
        XCTAssertNil(model.syncProblem)
    }

    func testARevokedDeviceGoesBackToPairing() async throws {
        let (model, transport, tokens, _, _) = try await paired()
        transport.answer { _ in ScanResponse(status: 401, body: #"{"error":{"code":"device_revoked","message":"x"}}"#) }
        await model.sync()
        XCTAssertEqual(model.phase, .pairing)
        XCTAssertEqual(model.unpaired, .revoked)
        XCTAssertNil(tokens.read())
        XCTAssertTrue(model.lists.isEmpty)
    }
}
