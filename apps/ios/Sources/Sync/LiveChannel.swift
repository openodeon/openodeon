import Foundation
import OpenodeonCore

/// The live channel's I/O (`/v1/live`, Server-Sent Events, CONTRACT.md): hints that a feed, the
/// layout or everything changed. What to do with the stream is the core's (`LivePolicy`):
/// this class hands it every line, the stream's opening and end, and performs what it answers.
/// `connect` opens the stream after its wait with `Last-Event-ID`, `sync` reaches `onSync` after
/// its wait, and `stop` ends the channel and reaches `onStop` (`503 organization_suspended`). The stream is held while the app is in the foreground.
///
/// openodeon Go holds the draft's channel instead (`/v1/app/draft/live`): the same stream
/// with one more event, `draft`, and a preview's policy.
@MainActor
final class LiveChannel {
    let client: SyncClient
    /// openodeon Go's draft channel.
    let preview: Bool
    var onSync: @MainActor (SyncRequest) -> Void = { _ in }
    var onStop: @MainActor (AnswerUpdate) -> Void = { _ in }
    /// The last sync round did not succeed (`SyncScheduler.isBehind`).
    var behind: @MainActor () -> Bool = { false }
    /// A draw in [0, 1) for the policy's waits.
    var random: @MainActor () -> Double = { Double.random(in: 0..<1) }

    private var policy: LivePolicy?
    private var key: String?
    private var request: (@Sendable (String?) -> URLRequest)?
    /// Raised by `start` and `stop`: what an older connection reports is dropped.
    private var generation = 0
    private var task: Task<Void, Never>?

    init(client: SyncClient, preview: Bool = false) {
        self.client = client
        self.preview = preview
    }

    /// A connection is open or waits to open.
    var isHeld: Bool { key != nil && task != nil }

    /// Holds the stream named `key` (the edition; one key for Go's link), with `request` for the
    /// last event id seen. A new key is a new policy.
    func start(key: String, request: @escaping @Sendable (String?) -> URLRequest) {
        if self.key == key, task != nil { return }
        stop()
        if self.key != key || policy == nil { policy = LivePolicy(preview: preview) }
        self.key = key
        self.request = request
        handle(generation, .start)
    }

    func stop() {
        generation += 1
        task?.cancel()
        task = nil
        key = nil
    }

    /// The network came back: a reconnect that waits is brought forward.
    func networkAvailable() {
        guard key != nil else { return }
        handle(generation, .networkAvailable)
    }

    private func handle(_ gen: Int, _ input: LiveInput) {
        guard gen == generation, let policy else { return }
        for action in policy.handle(input: input, random: random()) {
            switch action {
            case .connect(let after):
                task?.cancel()
                guard let request else { return }
                let client = self.client, lastEventId = policy.lastEventId()
                task = Task { [weak self] in
                    try? await Task.sleep(for: .milliseconds(after))
                    guard !Task.isCancelled else { return }
                    await Self.stream(client: client, request: request(lastEventId)) { input in
                        guard let self else { return }
                        // The stream reports its opening; whether the last round succeeded is the model's.
                        if case .opened = input { self.handle(gen, .opened(behind: self.behind())) } else { self.handle(gen, input) }
                    }
                }
            case .sync(let request, let after):
                Task { [weak self] in
                    if after > 0 { try? await Task.sleep(for: .milliseconds(after)) }
                    guard let self, gen == self.generation else { return }
                    self.onSync(request)
                }
            case .stop(let answers):
                task?.cancel()
                task = nil
                onStop(answers)
            }
        }
    }

    /// One stream until it ends or fails, its events handed to `report` line by line.
    private nonisolated static func stream(client: SyncClient, request: URLRequest, report: @escaping @MainActor (LiveInput) -> Void) async {
        do {
            let (bytes, response) = try await client.session.bytes(for: request)
            let http = response as? HTTPURLResponse
            let status = http?.statusCode ?? 0
            guard status == 200 else {
                var body = Data()
                for try await byte in bytes.prefix(4096) { body.append(byte) }
                let code = SyncClient.errorCode(body)
                liveLog.notice("live refused: \(status) \(code ?? "-", privacy: .public)")
                let retryAfter = http?.value(forHTTPHeaderField: "Retry-After").flatMap { Int64($0.trimmingCharacters(in: .whitespaces)) }
                await report(.failed(failure: CallFailure(status: Int32(status), code: code), retryAfterS: retryAfter))
                return
            }
            liveLog.notice("live open")
            await report(.opened(behind: false))
            var line: [UInt8] = []
            do {
                for try await byte in bytes {
                    if byte == UInt8(ascii: "\n") {
                        if line.last == UInt8(ascii: "\r") { line.removeLast() }
                        await report(.line(line: String(decoding: line, as: UTF8.self)))
                        line.removeAll(keepingCapacity: true)
                    } else {
                        line.append(byte)
                    }
                }
                liveLog.notice("live closed")
            } catch {
                if Task.isCancelled { return }
                liveLog.notice("live lost: \(String(describing: error), privacy: .public)")
            }
            if Task.isCancelled { return }
            await report(.ended)
        } catch {
            if Task.isCancelled { return }
            liveLog.notice("live not opened: \(String(describing: error), privacy: .public)")
            await report(.failed(failure: CallFailure(status: nil, code: nil), retryAfterS: nil))
        }
    }
}
