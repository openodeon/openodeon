import OpenodeonCore
import XCTest
@testable import Openodeon

/// The visitor filters' rules, the Rust core's, as the app calls them and as a block runs them
/// (`VisitorFilters.apply`), against packages/schema/vectors/filters.json; and where a block keeps
/// its picks.
@MainActor
final class VisitorFilterTests: XCTestCase {
    private func vectors() throws -> [String: Any] {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../packages/schema/vectors/filters.json")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
    }

    func testTheLayoutVectorsHold() throws {
        let cases = try XCTUnwrap(try vectors()["layout"] as? [[String: Any]])
        for c in cases {
            let options = c["options"] as! [Int]
            let expected: FilterLayout? = switch c["expected"] as? String {
            case "chips": .chips
            case "bar": .bar
            default: nil
            }
            XCTAssertEqual(filterLayout(optionCounts: options.map(UInt32.init)), expected, "\(options)")
        }
        XCTAssertGreaterThanOrEqual(cases.count, 9)
    }

    func testThePickVectorsHold() throws {
        let cases = try XCTUnwrap(try vectors()["picks"] as? [[String: Any]])
        for c in cases {
            let written = c["written"] as? String
            let options = c["options"] as! [String]
            let kept = parseFilterPick(written: written, options: options)
            XCTAssertEqual(kept, c["kept"] as! [String], "\(written ?? "null")")
            XCTAssertEqual(writeFilterPick(values: kept, options: options), c["rewritten"] as! String, "\(written ?? "null")")
        }
        XCTAssertGreaterThanOrEqual(cases.count, 6)
    }

    func testTheListVectorsHold() throws {
        let cases = try XCTUnwrap(try vectors()["lists"] as? [[String: Any]])
        for c in cases {
            let name = c["name"] as! String
            let options = c["options"] as! [String: [String]]
            let items = (c["items"] as! [[String: Any]]).map { ($0["id"] as! String, $0["values"] as! [String: [String]]) }
            let picks = (c["picks"] as! [String: [String]]).mapValues(Set.init)
            let expected = c["expected"] as! [String: Any]
            // Through what a block runs, its filters in the order the vector lists them.
            let filters = options.keys.sorted().map { key in
                VisitorFilter(id: key, name: key, options: options[key]!.map { FilterOption(value: $0, label: $0) })
            }
            let outcome = VisitorFilters.apply(items, filters: filters, state: FilterState(picks: picks), values: \.1, title: nil)
            XCTAssertEqual(outcome.kept.map(\.0), expected["kept"] as! [String], name)
            XCTAssertEqual(outcome.counts, expected["counts"] as! [String: [String: Int]], name)
            XCTAssertEqual(outcome.narrowed, !picks.values.allSatisfy(\.isEmpty), name)
        }
        XCTAssertGreaterThanOrEqual(cases.count, 4)
    }

    func testTheLabelVectorsHold() throws {
        let cases = try XCTUnwrap(try vectors()["labels"] as? [[String: Any]])
        for c in cases {
            XCTAssertEqual(tagKindLabel(kind: c["kind"] as! String), c["expected"] as! String)
        }
        XCTAssertGreaterThanOrEqual(cases.count, 3)
    }

    func testABlockOffersOnlyFiltersOfTwoOptionsAndSearchesWithoutCaseOrAccents() {
        let items = [("a", "Les Étoiles", "x"), ("b", "Aurore", "y"), ("c", "Étienne", "y")]
        let filters = [
            VisitorFilter(id: "one", name: "One", options: [FilterOption(value: "x", label: "X")]),
            VisitorFilter(id: "two", name: "Two", options: [FilterOption(value: "x", label: "X"), FilterOption(value: "y", label: "Y")]),
        ]
        func run(_ state: FilterState) -> FilterOutcome<(String, String, String)> {
            VisitorFilters.apply(items, filters: filters, state: state, values: { ["one": [$0.2], "two": [$0.2]] }, title: { $0.1 })
        }
        let none = run(.none)
        XCTAssertEqual(none.filters.map(\.id), ["two"], "a filter of one option is not offered")
        XCTAssertEqual(none.layout, .chips)
        XCTAssertFalse(none.narrowed)
        // A pick of a filter not offered is no pick.
        XCTAssertEqual(run(FilterState(picks: ["one": ["x"]])).kept.count, 3)
        let searched = run(FilterState(query: "  ETI "))
        XCTAssertEqual(searched.kept.map(\.0), ["c"])
        XCTAssertTrue(searched.narrowed)
        XCTAssertEqual(searched.counts["two"], ["x": 0, "y": 1], "counts follow the search")
        let both = run(FilterState(picks: ["two": ["y"]], query: "e"))
        XCTAssertEqual(both.kept.map(\.0), ["b", "c"], "the search and the picks together")
        XCTAssertEqual(run(FilterState(picks: ["two": ["x", "y"]])).kept.count, 3, "one of the picks")
    }

    func testAPickTogglesAndTheStoreKeepsEachBlocksPicks() {
        var state = FilterState()
        state.toggle("a", in: "genre")
        state.toggle("b", in: "genre")
        XCTAssertEqual(state.picks["genre"], ["a", "b"])
        state.toggle("a", in: "genre")
        state.toggle("b", in: "genre")
        XCTAssertNil(state.picks["genre"], "no pick left: the filter has none")

        let store = VisitorFilterStore()
        store["films"] = FilterState(picks: ["type": ["film"]], query: "noir")
        XCTAssertEqual(store["films"].query, "noir")
        XCTAssertEqual(store["lineup"], .none, "another block's picks are its own")
    }
}
