import CryptoKit
import OpenodeonCore
import XCTest
@testable import Openodeon

final class DeviceTests: XCTestCase {
    private let eventId = "e7e70000-0000-4000-8000-000000000001"
    private var server: FakeDeviceServer!
    private var identities: MemoryIdentities!

    override func setUp() {
        super.setUp()
        server = FakeDeviceServer()
        server.install()
        identities = MemoryIdentities()
    }

    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    private func state(locale: String = "en", token: String? = nil) -> DeviceState {
        DeviceState(appVersion: "0.1.0", build: 10, locale: locale, timeZone: "Europe/Paris", pushToken: token,
                    apnsEnvironment: .sandbox, notificationsEnabled: token != nil)
    }

    private func sync(_ store: ContentStore, clock: Clock = Clock()) -> DeviceSync {
        DeviceSync(client: DeviceClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session()),
                   store: store, identities: identities, now: { clock.now })
    }

    private func entries(_ store: ContentStore) throws -> [FavoriteEntry] {
        try JSONDecoder().decode([FavoriteEntry].self, from: Data(try store.store.favorites().utf8))
    }

    private func pending(_ store: ContentStore) throws -> [FavoriteEntry] {
        try JSONDecoder().decode([FavoriteEntry].self, from: Data(try store.store.pendingFavorites(limit: 10_000).utf8))
    }

    /// A build number over the server's most (a TestFlight build numbered by the clock) would have
    /// the whole registration refused, and with it every ticket claim: it is left out.
    func testABuildNumberTheServerRefusesIsLeftOut() {
        var s = state()
        XCTAssertEqual(s.registration["build"] as? Int, 10)
        s.build = 2_612_121_426
        XCTAssertNil(s.registration["build"])
        XCTAssertEqual(s.registration["appVersion"] as? String, "0.1.0")
        XCTAssertNil(s.patch(since: state())["build"])
        s.build = 2_147_483_647
        XCTAssertEqual(s.patch(since: state())["build"] as? Int, 2_147_483_647)
    }

    /// A store with a local device id and favorites written under it, as before any registration.
    private func storeWithLocalFavorites() throws -> (ContentStore, String) {
        let store = try Fixtures.store()
        let local = try store.ensureDeviceId()
        try store.store.setFavorite(itemId: "session:a", favorite: true, nowMs: 1_000)
        try store.store.setFavorite(itemId: "participant:b", favorite: true, nowMs: 2_000)
        try store.store.setFavorite(itemId: "session:c", favorite: true, nowMs: 3_000)
        try store.store.setFavorite(itemId: "session:c", favorite: false, nowMs: 4_000)
        return (store, local)
    }

    // MARK: Proof of work

    func testProofOfWorkMeetsTheBits() throws {
        for bits in [0, 4, 12, 16] {
            let pow = try XCTUnwrap(ProofOfWork.solve(challenge: "abc.1.n.\(bits).sig", bits: bits))
            XCTAssertTrue(pow.hasPrefix("abc.1.n.\(bits).sig:"))
            XCTAssertTrue(ProofOfWork.hasLeadingZeroBits(SHA256.hash(data: Data(pow.utf8)), bits), pow)
        }
        XCTAssertTrue(ProofOfWork.hasLeadingZeroBits([0x00, 0x0F], 12))
        XCTAssertFalse(ProofOfWork.hasLeadingZeroBits([0x00, 0x1F], 12))
        XCTAssertFalse(ProofOfWork.hasLeadingZeroBits([0x80], 1))
    }

    /// The server's default difficulty, timed in the log; it runs detached at utility priority.
    func testProofOfWorkAtSixteenBitsIsQuick() async throws {
        let started = Date()
        let pow = await ProofOfWork.solveDetached(challenge: "festival.1700000000000.nonce.16.signature", bits: 16)
        let ms = Int(Date().timeIntervalSince(started) * 1000)
        print("proof of work, 16 bits: \(ms) ms")
        XCTAssertNotNil(pow)
        XCTAssertLessThan(ms, 5_000)
    }

    // MARK: Registration and the device id switch

    func testRegisteringWritesFavoritesAgainUnderTheInstallId() async throws {
        let (store, local) = try storeWithLocalFavorites()
        let before = try entries(store)
        XCTAssertTrue(before.allSatisfy { $0.deviceId == local })

        let out = try await sync(store).refresh(eventId: eventId, state: state())
        XCTAssertTrue(out.registered)
        XCTAssertEqual(out.sent, 3)

        let id = try XCTUnwrap(identities.load()?.id)
        XCTAssertNotEqual(id, local)
        XCTAssertEqual(try store.store.deviceId(), id, "the install id is the store's device id")
        let after = try entries(store)
        XCTAssertEqual(after.map(\.itemId), before.map(\.itemId), "no entry added or lost")
        XCTAssertEqual(after.map(\.favorite), before.map(\.favorite))
        XCTAssertEqual(after.map(\.updatedAt), before.map { $0.updatedAt + 1 }, "written again one millisecond later")
        XCTAssertTrue(after.allSatisfy { $0.deviceId == id })
        XCTAssertEqual(try pending(store), [], "the server holds them all")
        XCTAssertEqual(server.devices[id]?.favorites, after, "the server holds exactly the local set")
        XCTAssertEqual(try store.store.favoriteIds(), ["participant:b", "session:a"])

        let body = try XCTUnwrap(server.devices[id]?.body)
        XCTAssertEqual(server.devices[id]?.event, eventId, "the event is the query's")
        XCTAssertEqual(body["platform"] as? String, "ios")
        XCTAssertEqual(body["locale"] as? String, "en")
        XCTAssertEqual(body["timeZone"] as? String, "Europe/Paris")
        XCTAssertEqual(body["build"] as? Int, 10)
        XCTAssertEqual(body["apnsEnvironment"] as? String, "sandbox")
        XCTAssertNil(body["pushToken"])
    }

    func testAToggleDuringRegistrationIsSentToo() async throws {
        let (store, _) = try storeWithLocalFavorites()
        let devices = sync(store)
        _ = try await devices.refresh(eventId: eventId, state: state())
        try store.store.setFavorite(itemId: "place:p", favorite: true, nowMs: 10_000)
        let out = try await devices.refresh(eventId: eventId, state: state())
        XCTAssertFalse(out.registered)
        XCTAssertEqual(out.sent, 1)
        let id = try XCTUnwrap(identities.load()?.id)
        XCTAssertEqual(server.devices[id]?.favorites.count, 4)
    }

    func testUnauthorizedRegistersAgainAndPostsEveryFavoriteAgain() async throws {
        let (store, _) = try storeWithLocalFavorites()
        let devices = sync(store)
        _ = try await devices.refresh(eventId: eventId, state: state())
        let first = try XCTUnwrap(identities.load()?.id)
        server.forget(first)
        try store.store.setFavorite(itemId: "article:n", favorite: true, nowMs: 20_000)

        let out = try await devices.refresh(eventId: eventId, state: state())
        XCTAssertTrue(out.registered)
        let second = try XCTUnwrap(identities.load()?.id)
        XCTAssertNotEqual(second, first)
        XCTAssertEqual(try store.store.deviceId(), second)
        XCTAssertEqual(server.devices[second]?.favorites.map(\.itemId), ["article:n", "participant:b", "session:a", "session:c"])
        XCTAssertTrue(server.devices[second]!.favorites.allSatisfy { $0.deviceId == second })
        XCTAssertEqual(try pending(store), [])
    }

    func testAnIdentityLeftByAnEarlierInstallIsDropped() async throws {
        let (store, _) = try storeWithLocalFavorites()
        identities.save(DeviceIdentity(id: "0ld00000-0000-4000-8000-000000000000", secret: "left-over"))
        let out = try await sync(store).refresh(eventId: eventId, state: state())
        XCTAssertTrue(out.registered)
        XCTAssertNotEqual(identities.load()?.id, "0ld00000-0000-4000-8000-000000000000")
        XCTAssertFalse(server.calls.contains { $0.contains("0ld0") }, "the stale identity is never used")
    }

    /// A store opened over a file that is not a store, so it is rebuilt empty.
    private func rebuiltStore() throws -> ContentStore {
        let dir = FileManager.default.temporaryDirectory.appending(path: "odeon-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data(repeating: 0x5a, count: 4096).write(to: dir.appending(path: "e7e00000-0000-4000-8000-000000000001.sqlite"))
        let store = try ContentStore.open(event: "e7e00000-0000-4000-8000-000000000001", in: dir)
        XCTAssertNotNil(store.store.recovery())
        _ = try store.ensureDeviceId()
        return store
    }

    func testARebuiltStoreAdoptsTheRegistration() async throws {
        let (store, _) = try storeWithLocalFavorites()
        _ = try await sync(store).refresh(eventId: eventId, state: state())
        let id = try XCTUnwrap(identities.load()?.id)

        let rebuilt = try rebuiltStore()
        try rebuilt.store.setFavorite(itemId: "session:new", favorite: true, nowMs: 30_000)
        let out = try await sync(rebuilt).refresh(eventId: eventId, state: state())
        XCTAssertFalse(out.registered)
        XCTAssertEqual(identities.load()?.id, id)
        XCTAssertEqual(try rebuilt.store.deviceId(), id, "the rebuilt store writes under the install id")
        XCTAssertEqual(server.devices.count, 1, "no second registration")
        XCTAssertTrue(server.devices[id]!.favorites.contains { $0.itemId == "session:new" && $0.deviceId == id })
        XCTAssertEqual(try pending(rebuilt), [])
    }

    func testDeletedDataStaysDeletedAcrossARebuiltStore() async throws {
        let (store, _) = try storeWithLocalFavorites()
        let devices = sync(store)
        _ = try await devices.refresh(eventId: eventId, state: state())
        try await devices.deleteRemote()
        let calls = server.calls.count

        let rebuilt = sync(try rebuiltStore())
        let isDeleted = await rebuilt.isDeleted()
        XCTAssertTrue(isDeleted)
        do {
            _ = try await rebuilt.refresh(eventId: eventId, state: state())
            XCTFail("paused")
        } catch DeviceError.deleted {}
        XCTAssertEqual(server.calls.count, calls, "the install is not registered again")
    }

    func testWithoutAnEventIdNothingIsSent() async throws {
        let (store, _) = try storeWithLocalFavorites()
        do {
            _ = try await sync(store).refresh(eventId: nil, state: state())
            XCTFail("expected noEvent")
        } catch DeviceError.noEvent {}
        XCTAssertEqual(server.calls, [])
        XCTAssertEqual(try pending(store).count, 3)
    }

    // MARK: PATCH

    func testPatchSendsWhatChangedAndADailyHeartbeat() async throws {
        let store = try Fixtures.store()
        _ = try store.ensureDeviceId()
        let clock = Clock()
        let devices = sync(store, clock: clock)
        _ = try await devices.refresh(eventId: eventId, state: state())
        var out = try await devices.refresh(eventId: eventId, state: state())
        XCTAssertFalse(out.patched, "nothing changed")
        XCTAssertEqual(server.patches.count, 0)

        out = try await devices.refresh(eventId: eventId, state: state(locale: "fr", token: "abcd"))
        XCTAssertTrue(out.patched)
        XCTAssertEqual(server.patches.last?.keys.sorted(), ["locale", "notificationsEnabled", "pushToken"])
        XCTAssertEqual(server.patches.last?["pushToken"] as? String, "abcd")

        out = try await devices.refresh(eventId: eventId, state: state(locale: "fr"))
        XCTAssertTrue(server.patches.last?["pushToken"] is NSNull, "a token that is gone is removed")

        clock.now = clock.now.addingTimeInterval(25 * 3600)
        out = try await devices.refresh(eventId: eventId, state: state(locale: "fr"))
        XCTAssertTrue(out.patched, "the daily heartbeat")
        XCTAssertEqual(server.patches.last?.keys.sorted(), ["appVersion"])
        XCTAssertEqual(server.patches.count, 3)
    }

    // MARK: Favorites

    func testFavoritesGoInBatchesOfFiveHundred() async throws {
        let store = try Fixtures.store()
        _ = try store.ensureDeviceId()
        for i in 0..<1_200 { try store.store.setFavorite(itemId: "session:s\(i)", favorite: true, nowMs: Int64(i + 1)) }
        let out = try await sync(store).refresh(eventId: eventId, state: state())
        XCTAssertEqual(out.sent, 1_200)
        XCTAssertEqual(server.calls.filter { $0.hasSuffix("/favorites") }.count, 3)
        XCTAssertEqual(try pending(store), [])
    }

    func testOfflineTogglesWaitAndGoLater() async throws {
        let (store, _) = try storeWithLocalFavorites()
        StubProtocol.handler = nil
        let devices = sync(store)
        do {
            _ = try await devices.refresh(eventId: eventId, state: state())
            XCTFail("offline")
        } catch {}
        XCTAssertEqual(try pending(store).count, 3, "still queued")
        server.install()
        let out = try await devices.refresh(eventId: eventId, state: state())
        XCTAssertEqual(out.sent, 3)
        XCTAssertEqual(try pending(store), [])
    }

    func testANewerServerEntryWinsTheMerge() async throws {
        let store = try Fixtures.store()
        _ = try store.ensureDeviceId()
        let devices = sync(store)
        _ = try await devices.refresh(eventId: eventId, state: state())
        let id = try XCTUnwrap(identities.load()?.id)
        // The server's entry is newer (written by this install, say before a restore).
        server.setFavorites(id, [FavoriteEntry(itemId: "session:x", favorite: false, updatedAt: 9_000, deviceId: id)])
        try store.store.setFavorite(itemId: "session:x", favorite: true, nowMs: 5_000)
        try store.store.setFavorite(itemId: "session:y", favorite: true, nowMs: 5_000)

        let out = try await devices.refresh(eventId: eventId, state: state())
        XCTAssertTrue(out.favoritesChanged)
        XCTAssertEqual(try store.store.favoriteIds(), ["session:y"], "the newer un-favorite won")
        XCTAssertEqual(try pending(store), [], "nothing stays queued after a lost conflict")
        XCTAssertEqual(server.devices[id]?.favorites.map(\.itemId), ["session:x", "session:y"])
    }

    func testARefusedEntryDoesNotWedgeTheQueue() async throws {
        let store = try Fixtures.store()
        _ = try store.ensureDeviceId()
        let devices = sync(store)
        _ = try await devices.refresh(eventId: eventId, state: state())
        server.refused = ["session:bad"]
        try store.store.setFavorite(itemId: "session:ok1", favorite: true, nowMs: 1)
        try store.store.setFavorite(itemId: "session:bad", favorite: true, nowMs: 2)
        try store.store.setFavorite(itemId: "session:ok2", favorite: true, nowMs: 3)
        _ = try await devices.refresh(eventId: eventId, state: state())
        XCTAssertEqual(try pending(store), [])
        let id = try XCTUnwrap(identities.load()?.id)
        XCTAssertEqual(server.devices[id]?.favorites.map(\.itemId), ["session:ok1", "session:ok2"])
        XCTAssertEqual(try store.store.favoriteIds(), ["session:bad", "session:ok1", "session:ok2"], "kept on the phone")
    }

    func testAnEntryOfAnotherDeviceIsWrittenAgainNotRefusedForever() async throws {
        let store = try Fixtures.store()
        _ = try store.ensureDeviceId()
        let devices = sync(store)
        _ = try await devices.refresh(eventId: eventId, state: state())
        // The store's device id moved under the sync's feet (a second store handle, a restore).
        try store.store.setDeviceId(id: "someone-else")
        try store.store.setFavorite(itemId: "session:z", favorite: true, nowMs: 1)
        try store.store.setDeviceId(id: try XCTUnwrap(identities.load()?.id))
        let out = try await devices.refresh(eventId: eventId, state: state())
        XCTAssertEqual(out.sent, 1)
        XCTAssertEqual(try pending(store), [])
    }

    func testAClockFarBehindStillUploads() async throws {
        let store = try Fixtures.store()
        _ = try store.ensureDeviceId()
        try store.store.setFavorite(itemId: "session:late", favorite: true, nowMs: 4_000_000_000_000)
        // The clock jumps back to 1970: the item's clock still moves forward.
        try store.store.setFavorite(itemId: "session:late", favorite: false, nowMs: 0)
        let out = try await sync(store).refresh(eventId: eventId, state: state())
        XCTAssertEqual(out.sent, 1)
        XCTAssertEqual(try pending(store), [])
        XCTAssertEqual(try store.store.favoriteIds(), [])
    }

    // MARK: Delete

    func testDeletingKeepsLocalFavoritesAndStopsSyncingUntilResumed() async throws {
        let (store, _) = try storeWithLocalFavorites()
        let devices = sync(store)
        _ = try await devices.refresh(eventId: eventId, state: state())
        let id = try XCTUnwrap(identities.load()?.id)
        try store.store.setFavorite(itemId: "session:unsent", favorite: true, nowMs: 50_000)

        try await devices.deleteRemote()
        XCTAssertNil(server.devices[id])
        XCTAssertNil(identities.load())
        XCTAssertEqual(try pending(store), [], "nothing left queued for a deleted install")
        XCTAssertEqual(try store.store.favoriteIds(), ["participant:b", "session:a", "session:unsent"])
        let isDeleted = await devices.isDeleted()
        XCTAssertTrue(isDeleted)
        do {
            _ = try await devices.refresh(eventId: eventId, state: state())
            XCTFail("paused")
        } catch DeviceError.deleted {}

        try await devices.resume()
        let out = try await devices.refresh(eventId: eventId, state: state())
        XCTAssertTrue(out.registered)
        let next = try XCTUnwrap(identities.load()?.id)
        XCTAssertEqual(server.devices[next]?.favorites.filter(\.favorite).map(\.itemId), ["participant:b", "session:a", "session:unsent"])
    }

    // MARK: Retry

    /// The core's backoff (vectors in sync.json) with the app's errors mapped onto it.
    func testBackoffIsTheCoresWithTheAppsErrors() {
        XCTAssertEqual(DeviceRegistration.backoff(failures: 1, error: URLError(.notConnectedToInternet), random: 0.5), 30)
        XCTAssertEqual(DeviceRegistration.backoff(failures: 4, error: URLError(.timedOut), random: 0.5), 240)
        XCTAssertEqual(DeviceRegistration.backoff(failures: 1, error: DeviceError.rateLimited(600), random: 0), 600)
        XCTAssertNil(DeviceRegistration.backoff(failures: 1, error: DeviceError.http(503, code: "organization_suspended", index: nil), random: 0.5))
        XCTAssertNil(DeviceRegistration.backoff(failures: 2, error: DeviceError.noEvent, random: 0.5))
    }

    // MARK: APNs environment

    func testTheApnsEnvironmentComesFromTheProfile() {
        func profile(_ env: String) -> Data {
            Data("garbage<?xml version=\"1.0\"?><plist version=\"1.0\"><dict><key>Entitlements</key><dict><key>aps-environment</key><string>\(env)</string></dict></dict></plist>more".utf8)
        }
        XCTAssertEqual(ApnsEnvironment.resolve(profile: profile("development"), isSimulator: false), .sandbox)
        XCTAssertEqual(ApnsEnvironment.resolve(profile: profile("production"), isSimulator: false), .production)
        XCTAssertEqual(ApnsEnvironment.resolve(profile: nil, isSimulator: false), .production, "App Store builds carry no profile")
        XCTAssertEqual(ApnsEnvironment.resolve(profile: nil, isSimulator: true), .sandbox)
        XCTAssertEqual(ApnsEnvironment.resolve(profile: Data("no plist".utf8), isSimulator: true), .sandbox)
    }
}

final class Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var _now = Date(timeIntervalSince1970: 1_800_000_000)
    var now: Date {
        get { lock.withLock { _now } }
        set { lock.withLock { _now = newValue } }
    }
}
