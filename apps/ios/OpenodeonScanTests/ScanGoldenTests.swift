import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import OpenodeonScan

/// Golden images of openodeon Scan: the result over the camera for each kind of outcome (an
/// admission, one with a check to make, refusals, results to look at, one decided on the device),
/// at a large text size and in the dark, and the screens: pairing after a revocation, the lists,
/// the scanner, search on a `names` device and the device's page. Where the camera would be the
/// images show black. Pinned simulator as OpenodeonSnapshotTests.
@MainActor
final class ScanGoldenTests: XCTestCase {
    private var vector: Fixture.Vector!

    override func setUp() async throws {
        vector = try Fixture.pass()
        let at = Date(timeIntervalSince1970: Double(vector.nowMs) / 1000)
        ScanText.clock = { at }
    }

    override func tearDown() async throws {
        ScanText.clock = { Date() }
    }

    private func result(_ outcome: CheckInOutcome, checkInText: String? = nil, holder: String? = nil,
                        decidedBy: ScanDecidedBy = .server, queued: Bool = false, firstScan: PriorScan? = nil) -> ShownResult {
        ShownResult(result: ScanResult(
            outcome: outcome, decidedBy: decidedBy, nonce: "n0", recorded: outcome == .ok, queued: queued,
            ticketId: Fixture.ticketId, seed: vector.seed, typeShortId: 1, typeName: "Festival pass",
            checkInText: checkInText, sessionId: nil, sessionTitle: outcome == .wrongList ? "Opening night" : nil,
            holderName: holder, orderCode: holder == nil ? nil : "K7QX", firstScan: firstScan,
            scanCount: firstScan == nil ? 0 : 1, admitted: 12
        ))
    }

    private func overlay(_ shown: ShownResult) -> some View {
        ResultOverlay(shown: shown, timeZone: TimeZone(identifier: "Europe/Paris")!) {}
    }

    func testResults() {
        let first = PriorScan(atMs: vector.nowMs - 125_000, device: "Door 2 (North)")
        assertGolden("result-ok") { overlay(result(.ok)) }
        assertGolden("result-ok-check") { overlay(result(.ok, checkInText: "Check the student card", holder: "Ada Lovelace")) }
        assertGolden("result-already-used") { overlay(result(.alreadyUsed, firstScan: first)) }
        assertGolden("result-wrong-list") { overlay(result(.wrongList)) }
        assertGolden("result-not-yet-valid") { overlay(result(.notYetValid)) }
        assertGolden("result-test") { overlay(result(.test)) }
        assertGolden("result-revoked") { overlay(result(.revoked)) }
        assertGolden("result-unknown") { overlay(ShownResult(result: ScanResult(
            outcome: .unknown, decidedBy: .server, nonce: "n1", recorded: false, queued: false, ticketId: nil, seed: nil,
            typeShortId: nil, typeName: nil, checkInText: nil, sessionId: nil, sessionTitle: nil, holderName: nil,
            orderCode: nil, firstScan: nil, scanCount: 0, admitted: 12))) }
        assertGolden("result-offline-queued") { overlay(result(.ok, decidedBy: .device(reason: .offline), queued: true)) }
        assertGolden("result-already-used-large-text", typeSize: .accessibility2) { overlay(result(.alreadyUsed, holder: "Ada Lovelace", firstScan: first)) }
        assertGolden("result-ok-dark", dark: true) { overlay(result(.ok)) }
    }

    func testScreens() async throws {
        let v = vector!
        let transport = FakeTransport()
        transport.server(v, profile: "names", extra: Fixture.names(v))
        let model = try await makeModel(transport: transport, clock: TestClock(v.nowMs))
        await model.pair(Fixture.pairingText)
        XCTAssertEqual(model.phase, .ready)

        assertGolden("lists") { NavigationStack { ListsView(model: model) } }
        assertGolden("lists-dark", dark: true) { NavigationStack { ListsView(model: model) } }
        assertGolden("device") { NavigationStack { DeviceView(model: model) } }

        model.listId = Fixture.list
        await model.refreshCounts()
        assertGolden("scanner") { NavigationStack { ScannerView(model: model, listId: Fixture.list) } }
        assertGolden("scanner-large-text", typeSize: .accessibility1) { NavigationStack { ScannerView(model: model, listId: Fixture.list) } }

        await model.search("lovelace")
        assertGolden("search") {
            NavigationStack {
                List {
                    ForEach(model.searchResults, id: \.ticketId) { m in
                        MatchRow(match: m, timeZone: model.timeZone) {}
                    }
                }
            }
        }

        await model.setOffline(true)
        assertGolden("lists-offline") { NavigationStack { ListsView(model: model) } }

        transport.answer { _ in ScanResponse(status: 401, body: #"{"error":{"code":"device_revoked","message":"x"}}"#) }
        await model.setOffline(false)
        XCTAssertEqual(model.phase, .pairing)
        assertGolden("pairing-revoked") { PairingView(model: model) }
    }

    private func assertGolden<V: View>(_ name: String, typeSize: DynamicTypeSize = .large, dark: Bool = false,
                                       file: StaticString = #filePath, line: UInt = #line, @ViewBuilder _ view: () -> V) {
        let stage = view()
            .environment(\.strings, Strings(localeIdentifier: "en"))
            .environment(\.scanCameraEnabled, false)
            .environment(\.scanDebugInput, false)
            .environment(\.dynamicTypeSize, typeSize)
            .environment(\.colorScheme, dark ? .dark : .light)
        let traits = UITraitCollection(traitsFrom: [
            UITraitCollection(displayScale: 1),
            UITraitCollection(userInterfaceStyle: dark ? .dark : .light),
        ])
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: stage, as: .image(precision: 0.99, perceptualPrecision: 0.98,
                                                 layout: .fixed(width: 393, height: 852), traits: traits),
                           named: name, file: file, testName: "scan", line: line)
        }
    }
}
