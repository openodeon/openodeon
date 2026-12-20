import OpenodeonCore
import XCTest
@testable import Openodeon

/// When `NotificationAsk.sheet` asks for notifications.
final class NotificationAskTests: XCTestCase {
    private typealias Ask = NotificationAsk

    private func sheet(_ moment: Ask.Moment, _ permission: Ask.Permission = .canAsk, atLaunch: SnapshotAppNotificationsAtLaunch? = nil,
                       shown: Int = 0, lastDay: String? = nil) -> Ask.Sheet? {
        Ask.sheet(at: moment, permission: permission, atLaunch: atLaunch, record: Ask.Record(shown: shown, lastDay: lastDay),
                  today: "2026-07-03", useful: true)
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
}
