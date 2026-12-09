import Foundation
import SnapshotTesting

/// How every golden test records: `withSnapshotTesting(record: Golden.record) { assertSnapshot(…) }`.
enum Golden {
    /// A plain run compares and writes only the references that are missing. With `ODEON_RECORD=1`
    /// (`TEST_RUNNER_ODEON_RECORD=1` to xcodebuild) a snapshot that fails its comparison is written
    /// again as well. A snapshot within the precision of its reference is never rewritten, so after
    /// a recording `git status` lists the images that changed and nothing else. The test that
    /// wrote one still fails; run again to compare against it. The reference of a snapshot that is
    /// no longer taken stays on disk until it is deleted by hand.
    static var record: SnapshotTestingConfiguration.Record {
        ProcessInfo.processInfo.environment["ODEON_RECORD"] == "1" ? .failed : .missing
    }
}
