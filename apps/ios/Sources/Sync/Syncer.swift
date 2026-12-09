import Foundation
import OpenodeonCore

/// What a failed call reports to the core: its status and error code, none for no answer.
func callFailure(_ error: any Error) -> CallFailure {
    switch error {
    case SyncError.http(let status, let code): CallFailure(status: Int32(status), code: code)
    case SyncError.retryAfter: CallFailure(status: 503, code: nil)
    default: CallFailure(status: nil, code: nil)
    }
}

/// One locale's sync I/O against the server (CONTRACT.md): the snapshot pointer, the
/// snapshot when its name changed, then feeds from the store's cursors. Which feeds, how far each
/// is paged and what a round amounts to are the core's (`neededFeeds`, `planFeeds`, `feedStep`,
/// `SyncScheduler`).
/// Every step is written to the store as it succeeds, so a failure later keeps what came before.
struct Syncer: Sendable {
    let client: SyncClient
    let store: ContentStore
    let event: String

    /// The core's bounds of a round: feeds at once, page size, pages per feed.
    static let limits = syncLimits()

    struct PointerOutcome: Sendable {
        var pointer: SnapshotPointer
        /// A new snapshot was stored.
        var snapshotChanged: Bool
        /// It is of another edition: the store cleared the locale's feeds.
        var editionChanged: Bool
    }

    func checkPointer(locale: String) async throws -> PointerOutcome {
        client.address.clearOverride()
        let pointer = try await pointer(locale: locale)
        // The server answers this build in another protocol: nothing it serves is read, and
        // the gate goes by the pointer's `proto` (`AppModel.gate`).
        guard pointer.proto == client.client.proto else { throw SyncError.otherProtocol(pointer.proto) }
        await followPointer(pointer, locale: locale)
        let stored = try store.store.snapshotName(locale: locale)
        guard stored != pointer.name else {
            return PointerOutcome(pointer: pointer, snapshotChanged: false, editionChanged: false)
        }
        let data = try await client.snapshot(name: pointer.name)
        // Throws `Rejected` (keeping the last good one) when the bytes are not the named snapshot.
        let editionChanged = try store.store.putSnapshot(locale: locale, name: pointer.name, data: data)
        syncLog.notice("snapshot \(pointer.name.prefix(12), privacy: .public) stored for \(locale, privacy: .public)")
        return PointerOutcome(pointer: pointer, snapshotChanged: true, editionChanged: editionChanged)
    }

    /// The pointer at the kept address, asked again once when no answer came. When the second try
    /// gets no answer either, or a call gets a `4xx` without an error code (another web host
    /// answers at the address), the core's `fallbackAddress` may name the install's address the
    /// app was built with; its pointer then makes it the override for the rest of the round. Any
    /// other HTTP answer (the server's `404`, a `503`, a `308`) is the kept address's and has no
    /// fallback.
    private func pointer(locale: String) async throws -> SnapshotPointer {
        do {
            return try await client.pointer(event: event, locale: locale)
        } catch where Self.noAnswer(error) {
            do {
                return try await client.pointer(event: event, locale: locale)
            } catch {
                return try await fallBack(after: error, locale: locale)
            }
        } catch let answer as SyncError {
            guard case .http(let status, code: .none) = answer, (400..<500).contains(status) else { throw answer }
            return try await fallBack(after: answer, locale: locale)
        }
    }

    /// The pointer from the address the core falls back to after `error`, which then is the
    /// round's; throws `error` when the core names none or it does not answer either.
    private func fallBack(after error: any Error, locale: String) async throws -> SnapshotPointer {
        guard let built = client.address.built,
              let next = fallbackAddress(current: client.address.base, built: built.absoluteString, failure: callFailure(error)),
              let url = ApiAddress.parse(next),
              let pointer = try? await client.at(url).pointer(event: event, locale: locale) else { throw error }
        client.address.useOverride(url)
        syncLog.notice("api address \(client.address.base, privacy: .public) did not answer; this round uses \(next, privacy: .public)")
        return pointer
    }

    /// No HTTP answer came: DNS, TLS, the connection or a timeout. Not a cancellation.
    static func noAnswer(_ error: any Error) -> Bool {
        guard let e = error as? URLError else { return false }
        return e.code != .cancelled
    }

    /// Moves the app to the address the pointer offers: when the core accepts the offer
    /// and the offered address answers the event's pointer itself, it becomes the address of every
    /// later request and of the next launches. An address that does not answer is not tried again
    /// for an hour. Says whether the app moved.
    @discardableResult
    func followPointer(_ pointer: SnapshotPointer, locale: String) async -> Bool {
        guard let offered = pointer.apiUrl, let candidate = client.address.candidate(offered: offered),
              // On the fallback the built address answers; it is not kept for that.
              candidate != client.address.overridden else { return false }
        do {
            _ = try await client.at(candidate).pointer(event: event, locale: locale)
        } catch {
            client.address.refuse(candidate)
            syncLog.notice("api address \(candidate.absoluteString, privacy: .public) did not answer: \(String(describing: error), privacy: .public)")
            return false
        }
        client.address.move(to: candidate)
        syncLog.notice("api address moved to \(candidate.absoluteString, privacy: .public)")
        return true
    }

    /// Brings `feeds` of the snapshot's edition up to date (`syncFeeds(_:locale:)`).
    func syncFeeds(_ feeds: [String], locale: String, edition: String) async -> [FeedReport] {
        await syncFeeds(feeds.map { EditionFeed(edition: edition, feed: $0, name: $0) }, locale: locale)
    }

    /// Brings `feeds` up to date, `concurrentFeeds` at a time in their order, and reports how each
    /// ended under the name the store holds it by; one feed's failure is its own. A feed stopped
    /// on another edition stops those not started yet.
    ///
    /// Each names the edition it is asked of and the name it is held under: its own for the
    /// snapshot's edition, `<feed>@<edition>` for another edition the snapshot lists
    /// (`planEditionFeeds`).
    func syncFeeds(_ feeds: [EditionFeed], locale: String) async -> [FeedReport] {
        await withTaskGroup(of: FeedReport.self) { group in
            var reports: [FeedReport] = []
            var pending = feeds[...]
            var moved = false
            func next() {
                guard !moved, let read = pending.popFirst() else { return }
                let feed = read.name
                group.addTask {
                    do {
                        return FeedReport(feed: feed, outcome: try await syncFeed(read, locale: locale))
                    } catch {
                        syncLog.notice("\(feed, privacy: .public) stopped: \(String(describing: error), privacy: .public)")
                        // The scheduler checks the pointer next, whose `proto` the gate reads.
                        if case StoreError.Protocol = error { return FeedReport(feed: feed, outcome: .otherProtocol) }
                        return FeedReport(feed: feed, outcome: .failed(failure: callFailure(error)))
                    }
                }
            }
            for _ in 0..<Self.limits.concurrentFeeds { next() }
            for await report in group {
                if report.outcome == .editionMoved {
                    moved = true
                    syncLog.notice("\(report.feed, privacy: .public) stopped: the stored snapshot is of another edition")
                }
                reports.append(report)
                next()
            }
            return reports
        }
    }

    /// The feed loop of a feed of the snapshot's edition (`syncFeed(_:locale:)`).
    func syncFeed(_ feed: String, locale: String, edition: String) async throws -> FeedOutcome {
        try await syncFeed(EditionFeed(edition: edition, feed: feed, name: feed), locale: locale)
    }

    /// The feed loop, paced by the core's `feedStep`: `since` from the store under the held name,
    /// fetch the feed with it and its edition, apply with both. Before each fetch the edition is
    /// checked against the stored snapshot: still the one it is of, or for a feed held as
    /// `<feed>@<edition>` still one it lists. An ignored page is asked for again from the new
    /// `since`.
    func syncFeed(_ read: EditionFeed, locale: String) async throws -> FeedOutcome {
        let feed = read.feed, edition = read.edition
        let listed = read.name != read.feed
        var changed = false
        var progress = FeedProgress(pages: 0, ignored: 0)
        var last: PageApplied?
        let limit = Int(Self.limits.pageLimit)
        while true {
            try Task.checkCancellation()
            let current = listed
                ? try store.store.editions(locale: locale).contains { $0.id == edition }
                : try store.store.edition(locale: locale) == edition
            let next = feedStep(progress: progress, last: last, editionCurrent: current)
            progress = next.progress
            switch next.step {
            case .fetch: break
            case .done, .pause: return changed ? .changed : .unchanged
            case .editionMoved: return .editionMoved
            }
            let since = try store.store.since(locale: locale, collection: read.name)
            let page = try await client.feedPage(feed, edition: edition, locale: locale, since: since, limit: limit)
            let applied = try store.store.applyFeed(locale: locale, edition: edition, since: since, page: page)
            changed = changed || applied.changed
            last = PageApplied(done: applied.done, ignored: applied.ignored)
        }
    }
}
