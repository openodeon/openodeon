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

    // MARK: Favorites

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
}

final class Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var _now = Date(timeIntervalSince1970: 1_800_000_000)
    var now: Date {
        get { lock.withLock { _now } }
        set { lock.withLock { _now = newValue } }
    }
}
