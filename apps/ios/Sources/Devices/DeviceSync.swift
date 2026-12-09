import Foundation
import OpenodeonCore

/// The install's registration and favorites on the event's server. One `refresh` at a
/// time, each a single attempt; `DeviceRegistration` retries.
///
/// - The id and secret are in the Keychain and belong to this install: the store's device id
///   names the registration it was written for. An identity the store does not know is adopted
///   when the store was rebuilt: its favorites are written again under it. Otherwise it
///   was left by an earlier install of the app (the Keychain outlives it): it is dropped and the
///   app registers anew.
/// - Whether the person deleted their data is kept beside the identity, so a rebuilt store does
///   not register the install again.
/// - Favorites are written with the store's device id. Before the first registration that is a
///   local id; the server takes only entries naming the install, so on registering every entry
///   written under another id is written again under the install's, one millisecond later, and
///   stays pending until the server holds it.
actor DeviceSync {
    struct Outcome: Sendable, Equatable {
        var registered = false
        var patched = false
        var sent = 0
        /// A merged answer changed an item's favorite state.
        var favoritesChanged = false
    }

    static let batch = 500
    /// A heartbeat `PATCH` at most this often, so the server knows the install is alive.
    static let heartbeat: TimeInterval = 24 * 3600

    let client: DeviceClient
    let store: ContentStore
    let identities: IdentityStore
    private let solve: @Sendable (String, Int) async -> String?
    private let now: @Sendable () -> Date
    private var tail: Task<Void, Never>?

    init(client: DeviceClient, store: ContentStore, identities: IdentityStore,
         solve: @escaping @Sendable (String, Int) async -> String? = { await ProofOfWork.solveDetached(challenge: $0, bits: $1) },
         now: @escaping @Sendable () -> Date = { Date() }) {
        self.client = client
        self.store = store
        self.identities = identities
        self.solve = solve
        self.now = now
    }

    /// Registers when there is no valid identity, sends what changed in `state` (or a daily
    /// heartbeat), then uploads pending favorites. A `401` registers again, once.
    func refresh(eventId: String?, state: DeviceState) async throws -> Outcome {
        try await serial { try await self.run(eventId: eventId, state: state) }
    }

    /// `DELETE /v1/devices/{id}`, then forgets the identity, what was sent and what was pending.
    /// Local favorites stay; a later registration writes them again under its id.
    func deleteRemote() async throws {
        try await serial {
            if let identity = try await self.validIdentity() {
                do {
                    try await self.client.delete(identity)
                } catch DeviceError.unauthorized {
                    // Already gone on the server.
                }
            }
            self.identities.setDeleted(true)
            try await self.forget()
            try await self.store.run { s in
                while true {
                    let pending = try s.pendingFavorites(limit: UInt32(Self.batch))
                    if pending == "[]" { break }
                    try s.ackFavorites(sent: pending)
                }
            }
        }
    }

    /// Whether the person deleted their data and has not asked to sync again.
    func isDeleted() async -> Bool {
        identities.isDeleted()
    }

    /// The person asked to sync again after deleting their data.
    func resume() async throws {
        try await serial { self.identities.setDeleted(false) }
    }

    /// Sends the pending usage counters, one drained body at a time: each is
    /// acknowledged when the server answers 204, and on any other outcome it is dropped and its
    /// counts stay pending for the next send. Only for a registered install that did not delete
    /// its data; never registers. Returns how many bodies the server took.
    @discardableResult
    func sendStats() async -> Int {
        (try? await serial { try await self.drainStats() }) ?? 0
    }

    /// The registered install's id, if any.
    func registeredId() async -> String? {
        try? await validIdentity()?.id
    }

    /// The install's identity for a call of its own (claiming tickets): the registered one, else a
    /// registration made now, whether or not notifications are allowed. `replacing`: the identity
    /// the server answered `401` for, dropped and registered again, unless another run has already
    /// replaced it. `DeviceError.deleted` while the person has deleted their data.
    func identity(eventId: String?, state: DeviceState, replacing failed: DeviceIdentity? = nil) async throws -> DeviceIdentity {
        try await serial {
            guard await !self.isDeleted() else { throw DeviceError.deleted }
            if let current = try await self.validIdentity() {
                guard let failed, current.id == failed.id else { return current }
                try await self.forget()
            }
            return try await self.register(eventId: eventId, state: state)
        }
    }

    // MARK: Steps

    private func run(eventId: String?, state: DeviceState) async throws -> Outcome {
        guard await !isDeleted() else { throw DeviceError.deleted }
        var out = Outcome()
        let identity: DeviceIdentity
        if let valid = try await validIdentity() {
            identity = valid
        } else {
            identity = try await register(eventId: eventId, state: state)
            out.registered = true
        }
        do {
            try await step(identity, state: state, out: &out)
        } catch DeviceError.unauthorized {
            try await forget()
            let fresh = try await register(eventId: eventId, state: state)
            out.registered = true
            try await step(fresh, state: state, out: &out)
        }
        return out
    }

    private func step(_ identity: DeviceIdentity, state: DeviceState, out: inout Outcome) async throws {
        if try await patchIfDue(identity, state: state) { out.patched = true }
        let (sent, changed) = try await drain(identity)
        out.sent += sent
        out.favoritesChanged = out.favoritesChanged || changed
    }

    private func register(eventId: String?, state: DeviceState) async throws -> DeviceIdentity {
        guard let eventId else { throw DeviceError.noEvent }
        let challenge = try await client.challenge(eventId: eventId)
        let started = Date()
        guard let pow = await solve(challenge.challenge, challenge.bits) else { throw CancellationError() }
        deviceLog.notice("proof of work: \(challenge.bits) bits in \(Int(Date().timeIntervalSince(started) * 1000)) ms")
        let identity = try await client.register(eventId: eventId, pow: pow, state: state)
        identities.save(identity)
        let sentState = try JSONEncoder().encode(state)
        let stamp = String(now().timeIntervalSince1970)
        let restamped = try await store.run { s -> Int in
            try s.setDeviceId(id: identity.id)
            try s.setSetting(key: SettingKey.deviceSent, value: String(decoding: sentState, as: UTF8.self))
            try s.setSetting(key: SettingKey.devicePatchedAt, value: stamp)
            return try Self.restamp(s, deviceId: identity.id)
        }
        deviceLog.notice("registered \(identity.id, privacy: .private); \(restamped) favorites to send under it")
        return identity
    }

    /// Writes every entry not carrying `deviceId` again under it, one millisecond later, pending.
    /// No entry is added or removed. Returns how many.
    nonisolated static func restamp(_ store: Store, deviceId: String) throws -> Int {
        let all = try JSONDecoder().decode([FavoriteEntry].self, from: Data(try store.favorites().utf8))
        var count = 0
        for f in all where f.deviceId != deviceId {
            // `set_favorite` stores max(now, previous + 1): with 0 that is previous + 1.
            try store.setFavorite(itemId: f.itemId, favorite: f.favorite, nowMs: 0)
            count += 1
        }
        return count
    }

    private func patchIfDue(_ identity: DeviceIdentity, state: DeviceState) async throws -> Bool {
        let (sentJSON, patchedAt) = try await store.run { s in
            (try s.setting(key: SettingKey.deviceSent), try s.setting(key: SettingKey.devicePatchedAt))
        }
        let sent = sentJSON.flatMap { try? JSONDecoder().decode(DeviceState.self, from: Data($0.utf8)) }
        let last = patchedAt.flatMap(Double.init).map(Date.init(timeIntervalSince1970:)) ?? .distantPast
        var patch = state.patch(since: sent)
        let stale = now().timeIntervalSince(last) >= Self.heartbeat || now() < last
        guard !patch.isEmpty || stale else { return false }
        if patch.isEmpty { patch["appVersion"] = state.appVersion }
        try await client.update(identity, patch)
        let json = String(decoding: try JSONEncoder().encode(state), as: UTF8.self)
        let stamp = String(now().timeIntervalSince1970)
        try await store.run { s in
            try s.setSetting(key: SettingKey.deviceSent, value: json)
            try s.setSetting(key: SettingKey.devicePatchedAt, value: stamp)
        }
        return true
    }

    /// Uploads pending favorites in batches of at most 500, merges each answer into the store and
    /// acknowledges what was sent. An entry the server refuses for its content (`400`, `422`) is
    /// acknowledged so it never blocks the queue; one naming another device is written again under
    /// the install's id first.
    private func drain(_ identity: DeviceIdentity) async throws -> (sent: Int, changed: Bool) {
        var sent = 0, changed = false, restamped = false
        for _ in 0..<40 {
            let pending = try await store.run { try $0.pendingFavorites(limit: UInt32(Self.batch)) }
            let entries = try JSONDecoder().decode([FavoriteEntry].self, from: Data(pending.utf8))
            if entries.isEmpty { break }
            if entries.contains(where: { $0.deviceId != identity.id }) {
                guard !restamped else { try await ack(entries.filter { $0.deviceId != identity.id }); continue }
                restamped = true
                _ = try await store.run { try Self.restamp($0, deviceId: identity.id) }
                continue
            }
            do {
                let merged = try await client.mergeFavorites(identity, entries)
                let mergedJSON = String(decoding: try JSONEncoder().encode(merged), as: UTF8.self)
                let didChange = try await store.run { s -> Bool in
                    let c = try s.mergeFavorites(remote: mergedJSON)
                    try s.ackFavorites(sent: pending)
                    return c
                }
                changed = changed || didChange
                sent += entries.count
            } catch DeviceError.http(let status, let code, let index) where status == 400 || status == 422 {
                deviceLog.error("favorites refused: \(status) \(code ?? "-", privacy: .public) at \(index ?? -1)")
                if code == "device_mismatch", !restamped {
                    restamped = true
                    _ = try await store.run { try Self.restamp($0, deviceId: identity.id) }
                } else if let index, entries.indices.contains(index) {
                    try await ack([entries[index]])
                } else {
                    try await ack(entries)
                }
                continue
            }
            if entries.count < Self.batch { break }
        }
        return (sent, changed)
    }

    /// At most 20 bodies of 200 counts a send, well under the install's rate limit.
    private func drainStats() async throws -> Int {
        guard await !isDeleted(), let identity = try await validIdentity() else { return 0 }
        var sent = 0
        for _ in 0..<20 {
            let nowMs = StatCounter.ms(now())
            guard let body = try await store.run({ try $0.drainStats(nowMs: nowMs) }) else { break }
            do {
                try await client.postStats(identity, body: body)
            } catch {
                deviceLog.notice("stats not sent (\(String(describing: error), privacy: .public)); kept for later")
                break
            }
            try await store.run { try $0.ackStats(sent: body) }
            sent += 1
        }
        return sent
    }

    private func ack(_ entries: [FavoriteEntry]) async throws {
        let json = String(decoding: try JSONEncoder().encode(entries), as: UTF8.self)
        try await store.run { try $0.ackFavorites(sent: json) }
    }

    // MARK: Identity

    /// The Keychain's identity when the store was written for it, or adopted by a rebuilt store;
    /// otherwise it is dropped.
    private func validIdentity() async throws -> DeviceIdentity? {
        guard let identity = identities.load() else { return nil }
        let (storeId, rebuilt) = try await store.run { s in (try s.deviceId(), s.recovery() != nil) }
        if storeId == identity.id { return identity }
        guard rebuilt else {
            deviceLog.notice("dropping a registration this install's store does not know")
            identities.clear()
            return nil
        }
        let restamped = try await store.run { s -> Int in
            try s.setDeviceId(id: identity.id)
            return try Self.restamp(s, deviceId: identity.id)
        }
        deviceLog.notice("the rebuilt store adopted this install's registration; \(restamped) favorites to send under it")
        return identity
    }

    /// Forgets the registration: the Keychain item and what was sent. The store keeps its device id
    /// until the next registration writes the favorites again under the new one.
    private func forget() async throws {
        identities.clear()
        try await store.run { s in
            try s.setSetting(key: SettingKey.deviceSent, value: nil)
            try s.setSetting(key: SettingKey.devicePatchedAt, value: nil)
        }
    }

    private func serial<T: Sendable>(_ body: @escaping @Sendable () async throws -> T) async throws -> T {
        let previous = tail
        let task = Task<T, Error> {
            await previous?.value
            return try await body()
        }
        tail = Task { _ = try? await task.value }
        return try await task.value
    }
}
