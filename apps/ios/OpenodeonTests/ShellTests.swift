import OpenodeonCore
import XCTest
@testable import Openodeon

final class GateTests: XCTestCase {
    func testKillSwitches() {
        let k = KillSwitches(["block:lineup@1", "block:form@1", "nonsense"])
        XCTAssertEqual(k.blocks, ["lineup@1", "form@1"])
    }
}

final class ThemeTests: XCTestCase {
    /// packages/schema/vectors/foregrounds.json through the app's derivation: the app picks the
    /// foregrounds the schema, the website and Android pick.
    func testTheForegroundVectorsHold() throws {
        struct Vectors: Decodable {
            struct Case: Decodable {
                var name: String
                var palette: [String: String]
                var expected: [String: String]
            }
            var cases: [Case]
        }
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../packages/schema/vectors/foregrounds.json")
        let vectors = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: file))
        XCTAssertFalse(vectors.cases.isEmpty)
        for c in vectors.cases {
            let p = c.palette
            let fg = ThemeEngine.HexPalette(ThemeColors(
                background: p["background"], surface: p["surface"], surfaceRaised: p["surfaceRaised"], border: p["border"],
                text: p["text"], muted: p["muted"], primary: p["primary"], onPrimary: p["onPrimary"],
                accent: p["accent"], onAccent: p["onAccent"]
            )).foregrounds
            let got = ["primaryText": fg.primaryText, "primaryIcon": fg.primaryIcon, "accentText": fg.accentText, "accentIcon": fg.accentIcon]
            XCTAssertEqual(got.mapValues { $0.lowercased() }, c.expected.mapValues { $0.lowercased() }, c.name)
        }
    }
}

@MainActor
final class RegistryTests: XCTestCase {
    func testEveryAppBlockTypeHasAView() {
        XCTAssertEqual(BlockRegistry.app.types, Set(ClientInfo.rendered))
        XCTAssertEqual(BlockRegistry.app.types.union(ClientInfo.notRendered), Set(Capabilities.blockTypes))
        XCTAssertEqual(ClientInfo(version: "1", build: 1).capsHash, ClientInfo.renderedHash)
        // Every app type is drawn: the hash is the generated one, which every server knows
        // without a record.
        XCTAssertTrue(ClientInfo.notRendered.isEmpty)
        XCTAssertEqual(ClientInfo.renderedHash, Capabilities.capsHash)
    }

    func testUnknownAndUndecodableBlocksAreLeftOut() throws {
        let json = """
        {"id":"s","title":"S","blocks":[
          {"id":"a","type":"lineup@9","props":{}},
          {"id":"b","type":"schedule@1","props":{"query":42}},
          {"id":"c","type":"richText@1","variant":"glossy","props":{"body":"Hi"}},
          {"id":"d","type":"button@1","props":{"link":{"kind":"url","url":"https://x.test"}}},
          "not a block"
        ]}
        """
        let screen = try JSONDecoder().decode(Screen.self, from: Data(json.utf8))
        XCTAssertEqual(screen.blocks.map(\.id), ["c", "d"])
        for block in screen.blocks { XCTAssertNotNil(BlockRegistry.app.render(block), "an unknown variant renders the default") }
    }
}

@MainActor
final class ScheduleTests: XCTestCase {
    private let event = EventInfo(SnapshotEvent(id: "e", perpetual: false, timeZone: "Europe/Paris", defaultLocale: "en", enabledLocales: ["en"], dayStartsAt: "06:00"))
    private let now = EventTime.parse("2026-11-28T21:00:00Z")!

    private func session(_ id: String, _ start: String?, end: String? = nil) -> SessionUpsert {
        SessionUpsert(id: id, startsAt: start, endsAt: end, position: 0, status: .published, schemaVersion: 1, title: id, updatedAt: "2026-01-01T00:00:00Z")
    }

    func testASessionIsOverOnlyOnceItHasEndedOnTheCurrentDay() {
        let block = ScheduleBlock(id: "b", props: ScheduleProps(query: DataQuery(source: .sessions), groupBy: .day))
        var content = ResolvedContent.empty
        content.blocks["b"] = .sessions([session("fri", "2026-11-27T20:00:00Z"), session("sat", "2026-11-28T20:00:00Z")])
        let d = ScheduleData(block: block, fillsScreen: true, filters: ScheduleFilters(), content: content, event: event, now: now, favorites: [])
        XCTAssertTrue(EventTime.isOver(session("a", "2026-11-28T19:00:00Z", end: "2026-11-28T20:00:00Z"), at: now))
        XCTAssertFalse(EventTime.isOver(session("b", "2026-11-28T20:30:00Z"), at: now))
        // Dimming needs the session to be on the day shown as today.
        XCTAssertFalse(d.isOver(session("fri", "2026-11-27T20:00:00Z", end: "2026-11-27T21:00:00Z")))
    }

    /// packages/schema/vectors/timetable.json: the layout the app draws has the lanes, the ruler and
    /// the opening instant of the Rust core's rule, which the website and Android follow.
    func testTheSharedTimetableVectorsHold() throws {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../packages/schema/vectors/timetable.json")
        let doc = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let cases = try XCTUnwrap(doc["cases"] as? [[String: Any]])
        for c in cases {
            let name = c["name"] as! String
            let sessions = (c["sessions"] as! [[String: Any]]).map { v in
                var s = session(v["id"] as! String, v["startsAt"] as? String, end: v["endsAt"] as? String)
                s.placeId = v["placeId"] as? String
                return s
            }
            let places = c["places"] as! [String]
            let now = (c["now"] as? String).flatMap(EventTime.parse)
            let zone = try XCTUnwrap(TimeZone(identifier: c["timeZone"] as! String))
            let expected = c["expected"] as! [String: Any]
            let lanes = (expected["lanes"] as! [Any]).map { $0 as? String ?? "" }
            let layout = TimetableLayout(sessions: sessions, places: [:], placeOrder: places, noPlace: "", favorites: nil, now: now, timeZone: zone,
                                         metrics: .init(leading: 30, trailing: 30, ruler: 28, header: 30, row: 62))
            XCTAssertEqual(layout.lanes.map(\.id), lanes, name)
            XCTAssertEqual(layout.axisStart, EventTime.parse(expected["axisStart"] as? String), name)
            XCTAssertEqual(layout.axisEnd, EventTime.parse(expected["axisEnd"] as? String), name)
            XCTAssertEqual(layout.opensAt, EventTime.parse(expected["opensAt"] as? String), name)
            // A card's row, from where it is drawn under its lane's name.
            let rows = expected["rows"] as! [String: Int]
            for card in layout.cards {
                let lane = layout.lanes.last { $0.y <= card.frame.minY }!
                XCTAssertEqual(Int(((card.frame.minY - lane.y - 30 - 4) / 62).rounded()), rows[card.id], "\(name): \(card.id)")
            }
        }
        XCTAssertGreaterThanOrEqual(cases.count, 7)
    }
}
