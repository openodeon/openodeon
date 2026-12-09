// packages/schema/vectors/collections.json through the Swift bindings: a film's fields as an
// activity screen shows them, credits and a multi-value choice included.
import Foundation
import OpenodeonCore
import XCTest

private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../..")

private func json(_ v: Any?) throws -> String {
    guard let v, !(v is NSNull) else { return "null" }
    return String(decoding: try JSONSerialization.data(withJSONObject: v, options: [.fragmentsAllowed]), as: UTF8.self)
}

final class CollectionTests: XCTestCase {
    private func vectors() throws -> [String: Any] {
        let data = try Data(contentsOf: repo.appendingPathComponent("packages/schema/vectors/collections.json"))
        return try JSONSerialization.jsonObject(with: data) as! [String: Any]
    }

    func testActivityFieldsHoldTheVectors() throws {
        let cases = try vectors()["activityFields"] as! [[String: Any]]
        XCTAssertFalse(cases.isEmpty)
        for c in cases {
            let got = try presentActivityFields(jsonSchema: json(c["schema"]), data: json(c["data"]))
            XCTAssertEqual(got.map(\.name), (c["expected"] as! [[String: Any]]).map { $0["name"] as! String }, c["name"] as! String)
        }

        // The film of the first case: its year, its genres and its credits, typed.
        let film = cases[0]
        let fields = try presentActivityFields(jsonSchema: json(film["schema"]), data: json(film["data"]))
        let byName = Dictionary(uniqueKeysWithValues: fields.map { ($0.name, $0.value) })
        XCTAssertEqual(byName["year"], .single(value: .integer(value: 1962)))
        XCTAssertEqual(byName["genres"], .multiple(items: [.enumValue(value: "drama")]))
        XCTAssertEqual(byName["credits"], .credits(credits: [
            Credit(role: "Director", names: ["Agnès Varda"]),
            Credit(role: "Cast", names: ["Corinne Marchand", "Antoine Bourseiller"]),
        ]))
        XCTAssertEqual(
            byName["festival"],
            .single(value: .ref(target: "activity", id: "ac710000-0000-4000-8000-000000000001")))
    }

    func testAnActivityWithoutATypeHasNoFields() throws {
        XCTAssertEqual(try presentActivityFields(jsonSchema: "null", data: #"{"year":1962}"#), [])
        XCTAssertThrowsError(try presentActivityFields(jsonSchema: "null", data: "{")) { error in
            guard case CoreError.InvalidJson = error else {
                return XCTFail("unexpected \(error)")
            }
        }
    }

    func testCustomItemsHoldTheVectors() throws {
        let cases = try vectors()["present"] as! [[String: Any]]
        for c in cases {
            let got = try presentCollectionItem(jsonSchema: json(c["schema"]), item: json(c["item"]))
            let expected = c["expected"] as! [String: Any]
            XCTAssertEqual(got.title, expected["title"] as! String, c["name"] as! String)
            XCTAssertEqual(got.fields.map(\.name), (expected["fields"] as! [[String: Any]]).map { $0["name"] as! String }, c["name"] as! String)
        }
    }
}
