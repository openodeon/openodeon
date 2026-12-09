// The core's free functions through the Swift bindings (macOS slice): one call, to see a
// `CoreError` cross the boundary. crates/core/tests/vectors.rs runs the shared vectors.
import OpenodeonCore
import XCTest

final class CoreTests: XCTestCase {
    func testAnErrorCrossesAsCoreError() {
        XCTAssertThrowsError(try resolveQuery(query: "{}", items: "[]", context: "{}")) { error in
            guard case CoreError.InvalidContext = error else {
                return XCTFail("unexpected \(error)")
            }
        }
    }
}
