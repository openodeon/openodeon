import OpenodeonCore
import XCTest
@testable import Openodeon

/// The visitor filters as a block runs them (`VisitorFilters.apply`), against
/// packages/schema/vectors/filters.json.
@MainActor
final class VisitorFilterTests: XCTestCase {
    private func vectors() throws -> [String: Any] {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../packages/schema/vectors/filters.json")
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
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
}
