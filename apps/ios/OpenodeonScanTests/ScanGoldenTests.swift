import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import OpenodeonScan

/// Golden images of openodeon Scan: a refusal over the camera (a ticket already used) and the
/// scanner of a `names` device. Where the camera would be the images show black. Pinned simulator
/// as OpenodeonSnapshotTests.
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

    func testARefusalOverTheCamera() {
        let shown = ShownResult(result: ScanResult(
            outcome: .alreadyUsed, decidedBy: .server, nonce: "n0", recorded: false, queued: false,
            ticketId: Fixture.ticketId, seed: vector.seed, typeShortId: 1, typeName: "Festival pass",
            checkInText: nil, sessionId: nil, sessionTitle: nil, holderName: nil, orderCode: nil,
            firstScan: PriorScan(atMs: vector.nowMs - 125_000, device: "Door 2 (North)"), scanCount: 1
        ))
        assertGolden("result-already-used") { ResultOverlay(shown: shown, timeZone: TimeZone(identifier: "Europe/Paris")!) {} }
    }

    func testTheScanner() async throws {
        let v = vector!
        let transport = FakeTransport()
        transport.server(v, profile: "names", extra: Fixture.names(v))
        let model = try await makeModel(transport: transport, clock: TestClock(v.nowMs))
        await model.pair(Fixture.pairingText)
        XCTAssertEqual(model.phase, .ready)

        model.listId = Fixture.list
        model.refreshCounts()
        await model.countsTask?.value
        assertGolden("scanner") { NavigationStack { ScannerView(model: model, listId: Fixture.list) } }
    }

    private func assertGolden<V: View>(_ name: String, file: StaticString = #filePath, line: UInt = #line, @ViewBuilder _ view: () -> V) {
        let stage = view()
            .environment(\.strings, Strings(localeIdentifier: "en"))
            .environment(\.scanCameraEnabled, false)
            .environment(\.scanDebugInput, false)
            .environment(\.dynamicTypeSize, .large)
            .environment(\.colorScheme, .light)
        let traits = UITraitCollection(traitsFrom: [
            UITraitCollection(displayScale: 1),
            UITraitCollection(userInterfaceStyle: .light),
        ])
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: stage, as: .image(precision: 0.99, perceptualPrecision: 0.98,
                                                 layout: .fixed(width: 393, height: 852), traits: traits),
                           named: name, file: file, testName: "scan", line: line)
        }
    }
}
