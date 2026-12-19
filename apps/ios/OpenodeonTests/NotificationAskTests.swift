import OpenodeonCore
import XCTest
@testable import Openodeon

/// The cases of `NotificationAsk.sheet`, the same as the Android app's `NotificationAskTest`.
final class NotificationAskTests: XCTestCase {
    private typealias Ask = NotificationAsk

    private func sheet(_ moment: Ask.Moment, _ permission: Ask.Permission = .canAsk, atLaunch: SnapshotAppNotificationsAtLaunch? = nil,
                       shown: Int = 0, lastDay: String? = nil, useful: Bool = true) -> Ask.Sheet? {
        Ask.sheet(at: moment, permission: permission, atLaunch: atLaunch, record: Ask.Record(shown: shown, lastDay: lastDay),
                  today: "2026-07-03", useful: useful)
    }

    func testAMomentAsksWhileTheSystemCan() {
        XCTAssertEqual(sheet(.favorite), .ask)
        XCTAssertEqual(sheet(.ticket), .ask)
        XCTAssertNil(sheet(.favorite, .granted))
        XCTAssertNil(sheet(.favorite, .blocked), "a refusal of the system's prompt is not argued with")
        XCTAssertNil(sheet(.favorite, useful: false), "nothing to notify about")
    }

    func testAMomentAsksOnceADayAndThreeTimesInAll() {
        XCTAssertNil(sheet(.favorite, shown: 1, lastDay: "2026-07-03"))
        XCTAssertEqual(sheet(.ticket, shown: 1, lastDay: "2026-07-02"), .ask)
        XCTAssertEqual(sheet(.favorite, shown: 2, lastDay: "2026-07-01"), .ask)
        XCTAssertNil(sheet(.favorite, shown: 3, lastDay: "2026-07-01"))
    }

    func testTheLaunchAsksOnlyByTheEventsChoice() {
        XCTAssertNil(sheet(.launch))
        XCTAssertEqual(sheet(.launch, atLaunch: .first), .ask)
        XCTAssertNil(sheet(.launch, atLaunch: .first, shown: 1, lastDay: "2026-07-01"), "asked before, at a launch or a moment")
        XCTAssertNil(sheet(.launch, .blocked, atLaunch: .first))
        XCTAssertNil(sheet(.launch, atLaunch: .unknown("weekly")))
    }

    func testEveryLaunchAsksUntilNotificationsAreOn() {
        XCTAssertEqual(sheet(.launch, atLaunch: .every, shown: 9, lastDay: "2026-07-03"), .ask)
        XCTAssertEqual(sheet(.launch, .blocked, atLaunch: .every), .settings)
        XCTAssertNil(sheet(.launch, .granted, atLaunch: .every))
        XCTAssertNil(sheet(.launch, atLaunch: .every, useful: false))
    }

    func testTheRecordIsKeptAsText() {
        let record = Ask.Record().showing(on: "2026-07-03")
        XCTAssertEqual(record.raw, "1|2026-07-03")
        XCTAssertEqual(Ask.Record(raw: record.raw), record)
        XCTAssertEqual(Ask.Record(raw: nil), Ask.Record())
        XCTAssertEqual(Ask.Record(raw: "garbage"), Ask.Record())
    }
}
