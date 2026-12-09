import OpenodeonCore
import XCTest
@testable import OpenodeonScan

/// openodeon Scan's flows through `ScanModel` over the real engine and a fake server: pairing and
/// its errors, the first sync, an online answer, a timeout decided on the device with the scan's
/// nonce, the manual offline switch with undo, search on a `names` device, and a revoked device
/// sent back to pairing.
@MainActor
final class ScanFlowTests: XCTestCase {
    private func paired(_ profile: String = "gate", extra: [String: Any] = [:],
                        other: @escaping @Sendable (ScanRequest) -> ScanResponse? = { _ in nil }) async throws
        -> (ScanModel, FakeTransport, MemoryTokens, TestClock, Fixture.Vector) {
        let v = try Fixture.pass()
        let transport = FakeTransport()
        transport.server(v, profile: profile, extra: extra, other: other)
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

    func testPairingErrors() async throws {
        let v = try Fixture.pass()
        let transport = FakeTransport()
        let model = try await makeModel(transport: transport, clock: TestClock(v.nowMs))
        await model.pair("https://example.com/not-a-code")
        XCTAssertEqual(model.pairingProblem, .notACode)
        XCTAssertTrue(transport.calls.isEmpty)

        await model.pair(Fixture.pairingText)
        XCTAssertEqual(model.pairingProblem, .unreachable)

        transport.answer { _ in ScanResponse(status: 401, body: #"{"error":{"code":"pairing_invalid","message":"x"}}"#) }
        await model.pair(Fixture.pairingText)
        XCTAssertEqual(model.pairingProblem, .invalid)

        transport.answer { _ in ScanResponse(status: 503, body: #"{"error":{"code":"organization_suspended","message":"x"}}"#) }
        await model.pair(Fixture.pairingText)
        XCTAssertEqual(model.pairingProblem, .suspended)
        XCTAssertEqual(model.phase, .starting)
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

    func testAnInviteLinkThatLaunchesTheAppPairsOnceStarted() async throws {
        let v = try Fixture.pass()
        let transport = FakeTransport()
        transport.server(v, profile: "gate")
        let model = try await makeModel(transport: transport, clock: TestClock(v.nowMs))
        await model.open(link: Self.link)
        XCTAssertEqual(model.phase, .starting)
        XCTAssertTrue(transport.calls.isEmpty)

        await model.start()
        XCTAssertEqual(model.phase, .ready)
        XCTAssertEqual(transport.calls[0].request.url, "\(Fixture.api)/checkin/pair")
    }

    func testAnInviteLinkWhilePairedKeepsThePairing() async throws {
        let (model, transport, tokens, _, _) = try await paired()
        let before = transport.calls.count
        await model.open(link: Self.link)
        XCTAssertTrue(model.linkWhilePaired)
        XCTAssertEqual(model.phase, .ready)
        XCTAssertEqual(transport.calls.count, before, "no request")
        XCTAssertEqual(tokens.read(), Fixture.deviceToken)
        XCTAssertEqual(model.device?.name, "Door 1")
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
        XCTAssertEqual(model.counts?.admitted, 1)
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

        // Held under the camera: ignored, the result stays.
        let shown = model.result?.id
        clock.advance(1_000)
        model.dismissResult()
        await model.scan(v.secret)
        XCTAssertNil(model.result)
        _ = shown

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

    func testSearchOnANamesDevice() async throws {
        let (model, _, _, _, v) = try await paired("names", extra: Fixture.names(try Fixture.pass()))
        _ = v
        model.listId = Fixture.list
        await model.search("lovelace")
        XCTAssertEqual(model.searchResults.map(\.ticketId), [Fixture.ticketId])
        XCTAssertFalse(model.searchFromServer, "the server did not answer")
        await model.search("a")
        XCTAssertTrue(model.searchResults.isEmpty)
    }

    func testARevokedDeviceGoesBackToPairing() async throws {
        let (model, transport, tokens, _, v) = try await paired()
        transport.answer { _ in ScanResponse(status: 401, body: #"{"error":{"code":"device_revoked","message":"x"}}"#) }
        await model.sync()
        XCTAssertEqual(model.phase, .pairing)
        XCTAssertEqual(model.unpaired, .revoked)
        XCTAssertNil(tokens.read())
        XCTAssertTrue(model.lists.isEmpty)
        _ = v
    }

    func testAScanAnsweredRevokedGoesBackToPairing() async throws {
        let (model, _, tokens, _, v) = try await paired { r in
            r.url.contains("/checkin/device/scans")
                ? ScanResponse(status: 401, body: #"{"error":{"code":"device_revoked","message":"x"}}"#) : nil
        }
        model.listId = Fixture.list
        await model.scan(v.secret)
        XCTAssertEqual(model.phase, .pairing)
        XCTAssertEqual(model.unpaired, .revoked)
        XCTAssertNil(tokens.read())
    }

    func testUnpairAndErase() async throws {
        let (model, _, tokens, _, _) = try await paired()
        await model.unpairAndErase()
        XCTAssertEqual(model.phase, .pairing)
        XCTAssertEqual(model.unpaired, .wiped)
        XCTAssertNil(tokens.read())
    }

    /// The server's automatic lists have no name: they read by what they admit.
    func testANamelessListReadsByWhatItAdmits() {
        let t = Strings(localeIdentifier: "en", region: "GB")
        func list(_ admits: CheckInAdmits, session: String? = nil, name: String? = nil) -> ScanList {
            ScanList(id: "l", name: name, automatic: true, admits: admits, sessionId: nil, sessionTitle: session, sessionStartsAtMs: nil,
                     sessionEndsAtMs: nil, placeName: nil, sessionCancelled: false, typeShortIds: nil, validFromMs: nil, validUntilMs: nil, fastMode: false)
        }
        XCTAssertEqual(ScanText.listTitle(list(.edition), t), "Whole edition")
        XCTAssertEqual(ScanText.listTitle(list(.day(day: "2027-07-10")), t), "Saturday 10 July")
        XCTAssertEqual(ScanText.listTitle(list(.session(sessionShortId: 7), session: "Opening night"), t), "Opening night")
        XCTAssertEqual(ScanText.listTitle(list(.edition, name: "Main gate"), t), "Main gate")
    }

    func testTones() {
        XCTAssertEqual(ShownResult.tone(.ok), .ok)
        XCTAssertEqual(ShownResult.tone(.alreadyUsed), .refused)
        XCTAssertEqual(ShownResult.tone(.wrongList), .refused)
        XCTAssertEqual(ShownResult.tone(.notYetValid), .refused)
        XCTAssertEqual(ShownResult.tone(.test), .attention)
        XCTAssertEqual(ShownResult.tone(.unknown), .refused)
    }
}
