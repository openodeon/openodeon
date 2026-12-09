import Foundation
import Network
import Observation
import OpenodeonCore

/// Runs `DeviceSync` when something calls for it (launch, foreground, a token or permission change,
/// a favorite toggled) and retries a failed run with backoff, sooner when the network comes back.
/// Nothing here blocks the interface: every run is a background task and a failure only waits.
@MainActor
@Observable
final class DeviceRegistration {
    enum Status: Equatable {
        case idle
        case working
        case registered
        /// The last run failed; another follows after the backoff.
        case waiting
        /// The person deleted their data on the server and has not asked to sync again.
        case deleted
    }

    private(set) var status: Status = .idle

    @ObservationIgnored let sync: DeviceSync
    /// The event's id and the state to send, at the time a run starts.
    @ObservationIgnored var inputs: @MainActor () -> (eventId: String?, state: DeviceState)?
    /// A merged answer changed favorites.
    @ObservationIgnored var onFavoritesChanged: @MainActor () -> Void = {}
    @ObservationIgnored private let sleep: @Sendable (Duration) async throws -> Void
    @ObservationIgnored private var running = false
    @ObservationIgnored private var again = false
    @ObservationIgnored private var failures = 0
    @ObservationIgnored private var retryTask: Task<Void, Never>?
    @ObservationIgnored private var debounceTask: Task<Void, Never>?
    @ObservationIgnored private var monitor: NWPathMonitor?
    /// The network's state as the monitor last saw it; unknown before `start` counts as online.
    @ObservationIgnored private var online = true

    init(sync: DeviceSync,
         inputs: @escaping @MainActor () -> (eventId: String?, state: DeviceState)? = { nil },
         sleep: @escaping @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }) {
        self.sync = sync
        self.inputs = inputs
        self.sleep = sleep
    }

    /// Reads whether the person deleted their data, starts watching the network and runs.
    func start() async {
        if await sync.isDeleted() { status = .deleted }
        kick()
        guard monitor == nil else { return }
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            let satisfied = path.status == .satisfied
            Task { @MainActor in
                self?.online = satisfied
                if satisfied { self?.networkCameBack() }
            }
        }
        monitor.start(queue: DispatchQueue(label: "com.openodeon.app.path"))
        self.monitor = monitor
    }

    /// A run now, or right after the one in progress.
    func kick() {
        guard status != .deleted else { return }
        if running { again = true; return }
        retryTask?.cancel()
        retryTask = nil
        running = true
        Task { await runLoop() }
    }

    /// A favorite was toggled: one run a moment after the last of a burst of toggles.
    func favoritesChanged(debounce: Duration = .seconds(2)) {
        debounceTask?.cancel()
        debounceTask = Task { [weak self, sleep] in
            try? await sleep(debounce)
            guard !Task.isCancelled else { return }
            self?.kick()
        }
    }

    /// Runs until no new request arrived during the last run.
    func runLoop() async {
        repeat {
            again = false
            await runOnce()
        } while again && status != .deleted
        running = false
    }

    private func runOnce() async {
        guard let inputs = inputs() else { return }
        status = .working
        do {
            let out = try await sync.refresh(eventId: inputs.eventId, state: inputs.state)
            failures = 0
            status = .registered
            if out.favoritesChanged { onFavoritesChanged() }
        } catch DeviceError.deleted {
            status = .deleted
        } catch {
            failures += 1
            status = .waiting
            guard let delay = Self.backoff(failures: failures, error: error) else {
                // An answer, not an outage (CONTRACT.md): the next request runs again.
                deviceLog.notice("device run failed (\(String(describing: error), privacy: .public)); not retried")
                return
            }
            deviceLog.notice("device run failed (\(String(describing: error), privacy: .public)); next in \(Int(delay)) s")
            retryTask?.cancel()
            retryTask = Task { [weak self, sleep] in
                try? await sleep(.seconds(delay))
                guard !Task.isCancelled else { return }
                self?.kick()
            }
        }
    }

    /// The core's wait after `failures` failed runs: 30 s doubling to 30 minutes, ±20 %,
    /// never shorter than `Retry-After`; none for `503 organization_suspended` and while the event's
    /// id is unknown (the next snapshot or launch brings one), when only the next request runs.
    nonisolated static func backoff(failures: Int, error: any Error, random: Double = Double.random(in: 0..<1)) -> Double? {
        let failure: OpenodeonCore.DeviceFailure = switch error {
        case DeviceError.noEvent: .noEvent
        case DeviceError.rateLimited(let s): .call(failure: CallFailure(status: 429, code: "rate_limited"), retryAfterS: Int64(s))
        case DeviceError.unauthorized: .call(failure: CallFailure(status: 401, code: "device_unauthorized"), retryAfterS: nil)
        case DeviceError.http(let status, let code, _): .call(failure: CallFailure(status: Int32(status), code: code), retryAfterS: nil)
        default: .call(failure: CallFailure(status: nil, code: nil), retryAfterS: nil)
        }
        return deviceRetryMs(failures: Int32(clamping: failures), failure: failure, random: random).map { Double($0) / 1000 }
    }

    /// Sends the pending usage counters when the install is registered and online.
    func sendStats() async {
        guard status != .deleted, online else { return }
        await sync.sendStats()
    }

    private func networkCameBack() {
        guard status == .waiting else { return }
        kick()
    }

    /// Deletes the install on the server and stays unregistered until `resume`.
    func deleteRemote() async throws {
        retryTask?.cancel()
        debounceTask?.cancel()
        try await sync.deleteRemote()
        status = .deleted
    }

    /// The person asked to sync with the server again.
    func resume() async throws {
        try await sync.resume()
        status = .idle
        kick()
    }
}
