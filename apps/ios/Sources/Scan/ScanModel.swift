import Foundation
import Observation
import OpenodeonCore

/// Why the pairing screen shows: the device was unpaired and everything it held erased.
enum UnpairNotice: Equatable, Sendable {
    case revoked, expired, unauthorized, localExpiry, wiped

    init(_ reason: ScanUnpairReason) {
        switch reason {
        case .revoked: self = .revoked
        case .expired: self = .expired
        case .unauthorized: self = .unauthorized
        case .localExpiry: self = .localExpiry
        }
    }
}

enum PairingProblem: Equatable, Sendable {
    /// The text is no pairing code.
    case notACode
    /// Used, unknown or lapsed (`PairingInvalid`).
    case invalid
    case suspended
    case unreachable
    case failed
}

enum SyncProblem: Equatable, Sendable {
    case unreachable, suspended, failed
}

/// A short message over the scanner.
enum ScanNotice: Equatable, Sendable {
    case undo(ScanUndoResult)
    case nothingToUndo
    /// Check-in by name needs the server.
    case needsConnection
    case failed
}

/// What a result sounds and feels like.
enum ScanTone: Equatable, Sendable {
    case ok, refused, attention, checkIn
}

/// A result on screen.
struct ShownResult: Identifiable, Equatable, Sendable {
    let id = UUID()
    let result: ScanResult

    /// The check to make before admitting (the type's `checkInText`), shown on an `ok` only.
    var checkInText: String? {
        guard result.outcome == .ok, let text = result.checkInText?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        return text
    }

    /// Stays until dismissed.
    var sticky: Bool { checkInText != nil }

    var tone: ScanTone {
        if checkInText != nil { return .checkIn }
        return Self.tone(result.outcome)
    }

    static func tone(_ outcome: CheckInOutcome) -> ScanTone {
        switch outcome {
        case .ok: .ok
        case .test: .attention
        case .alreadyUsed, .cancelled, .blocked, .revoked, .expired, .wrongList, .notYetValid, .unknown: .refused
        }
    }

    /// How long it stays when not sticky: an admission clears fast so the line keeps moving.
    var duration: Duration { tone == .ok ? .milliseconds(1500) : .milliseconds(3000) }
}

/// What the app does with a result besides drawing it: sound, haptic, VoiceOver.
@MainActor
protocol ScanSignals: AnyObject {
    func signal(_ shown: ShownResult, announcement: String)
}

/// openodeon Scan's state and flows over the engine (CONTRACT.md, "openodeon Scan"): pairing, sync
/// rounds, scans online first with the 800 ms timeout or on the device, the probe while
/// local-first, counts, undo, search, expiry and unpairing. Every engine call runs on `ScanCore`,
/// off the main thread; every HTTP call through `transport`.
@MainActor
@Observable
final class ScanModel {
    enum Phase: Equatable {
        case starting
        case pairing
        case ready
    }

    private(set) var phase: Phase = .starting
    /// Why pairing shows, after an unpairing.
    private(set) var unpaired: UnpairNotice?
    private(set) var pairingProblem: PairingProblem?
    private(set) var pairingBusy = false
    /// An invite link was opened on a paired device; the ready screens say so.
    var linkWhilePaired = false

    private(set) var status: ScanStatus?
    private(set) var edition: ScanEdition?
    private(set) var lists: [ScanList] = []
    private(set) var syncing = false
    private(set) var syncProblem: SyncProblem?

    /// The list being scanned. Another one starts without counts.
    var listId: String? {
        didSet { if listId != oldValue { dropCounts() } }
    }
    private(set) var result: ShownResult?
    private(set) var counts: ScanCounts?
    private(set) var undoable: [ScanOwnScan] = []
    private(set) var notice: ScanNotice?
    private(set) var searchResults: [ScanTicketMatch] = []
    /// The last search was answered by the server, not only the device.
    private(set) var searchFromServer = false
    private(set) var searching = false

    var device: ScanDevice? { status?.device }
    var list: ScanList? { lists.first { $0.id == listId } }
    var manualOffline: Bool { status?.connectivity == .offline }
    var online: Bool { status?.connectivity == .online }
    var localFirst: Bool {
        if case .localFirst = status?.connectivity { return true }
        return false
    }

    let strings: Strings
    weak var signals: ScanSignals?

    private let core: ScanCore
    private let transport: ScanTransport
    private let tokens: TokenStore
    private let now: @Sendable () -> Int64
    private let platform: String
    private let appVersion: String
    private var token: String?
    private var scanning = false
    private var probing: Task<Void, Never>?
    private var clearing: Task<Void, Never>?
    private var noticeClearing: Task<Void, Never>?
    /// The refresh of the counts under way, and whether it is asked for again meanwhile.
    private(set) var countsTask: Task<Void, Never>?
    private var countsAgain = false
    /// An invite link opened before the phase settled.
    private var pendingLink: URL?

    init(core: ScanCore, transport: ScanTransport, tokens: TokenStore, strings: Strings,
         platform: String, appVersion: String,
         now: @escaping @Sendable () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) {
        self.core = core
        self.transport = transport
        self.tokens = tokens
        self.strings = strings
        self.platform = platform
        self.appVersion = appVersion
        self.now = now
    }

    // MARK: Launch, foreground, expiry

    /// On launch: the device's own expiry and the token, then a link that came meanwhile and a
    /// sync round.
    func start() async {
        await restore()
        if let link = pendingLink {
            pendingLink = nil
            await open(link: link)
        }
        if phase == .ready { await sync() }
    }

    private func restore() async {
        let now = now()
        do {
            if try await core.run({ try $0.checkExpiry(nowMs: now) }) {
                return unpair(.localExpiry)
            }
            let device = try await core.run { try $0.device() }
            token = tokens.read()
            guard device != nil, token != nil else {
                // A store without its token (or a token without its store, the Keychain outliving a
                // reinstall) cannot check in: start over.
                if device != nil { try? await core.run { try $0.wipe() } }
                tokens.delete()
                token = nil
                phase = .pairing
                return
            }
            let locale = strings.locale.language.languageCode?.identifier
            try await core.run { try $0.setLocale(locale: locale) }
            await refresh()
            phase = .ready
        } catch {
            handle(error)
            if phase == .starting { phase = .pairing }
        }
    }

    /// Back in the foreground: expiry first, then a sync round.
    func foreground() async {
        guard phase == .ready else { return }
        let now = now()
        do {
            if try await core.run({ try $0.checkExpiry(nowMs: now) }) { return unpair(.localExpiry) }
        } catch {
            handle(error)
            return
        }
        await sync()
    }

    // MARK: Pairing

    /// The app was opened with an address. Only an invite link's (`openodeon-scan://pair?link=…`)
    /// is taken: it pairs an unpaired device. A paired one keeps its pairing, since pairing erases
    /// the store and the scans waiting to upload with it, and says so (`linkWhilePaired`).
    func open(link: URL) async {
        guard link.scheme?.lowercased() == "openodeon-scan", link.host() == "pair" else { return }
        switch phase {
        case .starting: pendingLink = link
        case .pairing: await pair(link.absoluteString)
        case .ready: linkWhilePaired = true
        }
    }

    /// Pair with the text of the admin's pairing QR code, or with an invite link.
    func pair(_ text: String) async {
        guard !pairingBusy else { return }
        pairingProblem = nil
        let code: ScanPairingCode
        do {
            // Typed rather than pasted, a keyboard's smart quotes stand for plain ones.
            let plain = text.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: "\u{201C}", with: "\"").replacingOccurrences(of: "\u{201D}", with: "\"")
            code = try parseScanPairingCode(text: plain)
        } catch {
            pairingProblem = .notACode
            return
        }
        pairingBusy = true
        defer { pairingBusy = false }
        let request = scanPairRequest(code: code, platform: platform, appVersion: appVersion)
        guard let response = await transport.send(request, token: nil) else {
            pairingProblem = .unreachable
            return
        }
        let now = now()
        do {
            let pairing = try await core.run { try $0.applyPairing(code: code, response: response, nowMs: now) }
            try tokens.write(pairing.token)
            token = pairing.token
            let locale = strings.locale.language.languageCode?.identifier
            try await core.run { try $0.setLocale(locale: locale) }
            unpaired = nil
            listId = nil
            await refresh()
            phase = .ready
            await sync()
        } catch ScanError.PairingInvalid {
            pairingProblem = .invalid
        } catch ScanError.Suspended {
            pairingProblem = .suspended
        } catch ScanError.Unreachable {
            pairingProblem = .unreachable
        } catch {
            pairingProblem = .failed
        }
    }

    /// "Unpair and erase": everything the device holds, and the token.
    func unpairAndErase() async {
        try? await core.run { try $0.wipe() }
        unpair(.wiped)
    }

    private func unpair(_ notice: UnpairNotice) {
        tokens.delete()
        token = nil
        probing?.cancel()
        probing = nil
        unpaired = notice
        status = nil
        edition = nil
        lists = []
        listId = nil
        result = nil
        dropCounts()
        undoable = []
        searchResults = []
        syncProblem = nil
        linkWhilePaired = false
        phase = .pairing
    }

    /// Unpaired on the server's word or the device's expiry: the engine already wiped the store.
    /// True when the error was handled that way.
    @discardableResult
    private func handle(_ error: Error) -> Bool {
        switch error as? ScanError {
        case let .Unpaired(reason):
            unpair(UnpairNotice(reason))
            return true
        case .NotPaired:
            if phase != .pairing { unpair(.unauthorized) }
            return true
        default:
            return false
        }
    }

    // MARK: Sync

    /// One sync round: uploads while anything is queued, then pages down to the last.
    func sync() async {
        guard phase == .ready, !syncing else { return }
        syncing = true
        defer { syncing = false }
        do {
            await core.run { $0.beginSync() }
            loop: while true {
                let now = now()
                switch try await core.run({ try $0.nextSyncStep(nowMs: now) }) {
                case let .upload(request, _):
                    guard let response = await send(request) else { throw ScanError.Unreachable(status: nil) }
                    _ = try await core.run { try $0.applyUpload(response: response) }
                case let .download(request):
                    guard let response = await send(request) else { throw ScanError.Unreachable(status: nil) }
                    let now = self.now()
                    _ = try await core.run { try $0.applySync(response: response, nowMs: now) }
                case .done:
                    break loop
                }
            }
            syncProblem = nil
        } catch {
            if handle(error) { return }
            switch error as? ScanError {
            case .Unreachable: syncProblem = .unreachable
            case .Suspended: syncProblem = .suspended
            default: syncProblem = .failed
            }
        }
        await refresh()
        refreshCounts()
    }

    /// Status, lists, edition and undoable scans, as the store holds them.
    func refresh() async {
        let now = now()
        do {
            let (status, lists, edition, undoable) = try await core.run { e in
                (try e.status(nowMs: now), try e.lists(), try e.edition(), try e.undoable(nowMs: now))
            }
            self.status = status
            self.lists = lists
            self.edition = edition
            self.undoable = undoable
            if let id = listId, !lists.contains(where: { $0.id == id }) { listId = nil }
        } catch {
            handle(error)
            return
        }
        watchLocalFirst()
    }

    // MARK: Connectivity

    /// The manual switch: decide every scan on the device. Off again: sync at once.
    func setOffline(_ offline: Bool) async {
        await core.run { $0.setOffline(offline: offline) }
        await refresh()
        if !offline { await sync() }
    }

    /// While local-first, probe every `scanProbeIntervalMs()`; an answer ends it and syncs.
    private func watchLocalFirst() {
        guard localFirst, probing == nil else { return }
        probing = Task { [weak self] in
            let interval = scanProbeIntervalMs()
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(interval))
                guard let self, !Task.isCancelled, self.phase == .ready else { break }
                await self.probe()
                if !self.localFirst { break }
            }
            guard let self else { return }
            self.probing = nil
            if self.online { await self.sync() }
        }
    }

    private func probe() async {
        do {
            let request = try await core.run { try $0.probeRequest() }
            let response = await send(request)
            let now = now()
            try await core.run { try $0.applyProbe(response: response, nowMs: now) }
            let status = try await core.run { try $0.status(nowMs: now) }
            self.status = status
        } catch {
            handle(error)
        }
    }

    // MARK: Scans

    /// A code read by the camera (or typed, in a debug build) on the list being scanned.
    func scan(_ code: String) async {
        guard phase == .ready, let listId, !scanning else { return }
        // A result that asks for a check stays until it is dismissed: nothing new over it.
        if result?.sticky == true { return }
        scanning = true
        defer { scanning = false }
        do {
            let now = now()
            let start = try await core.run { try $0.beginScan(secret: code, listId: listId, nowMs: now) }
            guard let result = try await finish(start) else { return }
            await show(result)
        } catch {
            if handle(error) { return }
            post(.failed)
        }
    }

    /// Check in a ticket found by search (online only: the device holds no secret for it).
    func checkIn(ticketId: String) async -> Bool {
        guard phase == .ready, let listId, !scanning else { return false }
        scanning = true
        defer { scanning = false }
        do {
            let now = now()
            let start = try await core.run { try $0.beginTicketCheckIn(ticketId: ticketId, listId: listId, nowMs: now) }
            guard let result = try await finish(start) else { return false }
            await show(result)
            return true
        } catch {
            if handle(error) { return false }
            if case .Unreachable = error as? ScanError {
                post(.needsConnection)
            } else {
                post(.failed)
            }
            await refresh()
            return false
        }
    }

    /// Ask the server, else decide on the device with the same nonce.
    private func finish(_ start: ScanStart) async throws -> ScanResult? {
        switch start {
        case .ignored:
            return nil
        case let .decided(result):
            return result
        case let .ask(pending, request):
            if let response = await send(request) {
                let now = now()
                return try await core.run { try $0.finishScan(pending: pending, response: response, nowMs: now) }
            }
            let now = now()
            return try await core.run { try $0.finishScanUnanswered(pending: pending, nowMs: now) }
        }
    }

    /// Shows a result and reads what the device holds after it. The next scan waits for this, so
    /// nothing here waits for the network.
    private func show(_ r: ScanResult) async {
        let shown = ShownResult(result: r)
        result = shown
        signals?.signal(shown, announcement: ScanText.announcement(shown, strings, timeZone: timeZone))
        clearing?.cancel()
        if !shown.sticky {
            clearing = Task { [weak self] in
                try? await Task.sleep(for: shown.duration)
                guard !Task.isCancelled, let self, self.result?.id == shown.id else { return }
                self.result = nil
            }
        }
        await refresh()
        if r.recorded { refreshCounts() }
        // A scan queued while the server answers (a fast-mode list): upload it now.
        if r.queued, online { Task { await self.sync() } }
    }

    func dismissResult() {
        clearing?.cancel()
        result = nil
    }

    // MARK: Undo

    /// Undo the device's latest scan that may still be undone.
    func undoLast() async {
        guard let last = undoable.first else { return post(.nothingToUndo) }
        await undo(nonce: last.nonce)
    }

    func undo(nonce: String) async {
        do {
            let now = now()
            let outcome: ScanUndoResult
            switch try await core.run({ try $0.beginUndo(nonce: nonce, nowMs: now) }) {
            case let .done(result):
                outcome = result
            case let .ask(request):
                if let response = await send(request) {
                    let now = self.now()
                    outcome = try await core.run { try $0.finishUndo(nonce: nonce, response: response, nowMs: now) }
                } else {
                    let now = self.now()
                    outcome = try await core.run { try $0.finishUndoUnanswered(nonce: nonce, nowMs: now) }
                }
            }
            if result?.result.nonce == nonce { dismissResult() }
            post(.undo(outcome))
            await refresh()
            refreshCounts()
            if outcome == .queued, online { Task { await self.sync() } }
        } catch {
            if handle(error) { return }
            post(.failed)
        }
    }

    // MARK: Counts

    /// Reads the counts of the list being scanned in the background: nothing waits for them. One
    /// request at a time; asked for again meanwhile, one more follows it, so the last answer holds
    /// every scan shown.
    func refreshCounts() {
        guard phase == .ready, let listId else { return }
        guard countsTask == nil else {
            countsAgain = true
            return
        }
        countsTask = Task { [weak self] in
            while !Task.isCancelled {
                self?.countsAgain = false
                await self?.readCounts(listId)
                // Cancelled: another list's task may have taken this one's place.
                guard !Task.isCancelled, let self else { return }
                if !self.countsAgain {
                    self.countsTask = nil
                    return
                }
            }
        }
    }

    /// Every device's counts from the server when it answers, else the device's own. An answer that
    /// comes after the list was left or the device unpaired (the task is cancelled) is dropped
    /// before the engine reads it.
    private func readCounts(_ listId: String) async {
        do {
            if online, let request = try? await core.run({ try $0.countsRequest(listId: listId) }) {
                let response = await send(request)
                guard !Task.isCancelled else { return }
                if let response, let counts = try? await core.run({ try $0.applyCounts(response: response) }) {
                    if !Task.isCancelled { self.counts = counts }
                    return
                }
            }
            let counts = try await core.run { try $0.counts(listId: listId) }
            if !Task.isCancelled { self.counts = counts }
        } catch {
            if !Task.isCancelled { handle(error) }
        }
    }

    private func dropCounts() {
        countsTask?.cancel()
        countsTask = nil
        countsAgain = false
        counts = nil
    }

    // MARK: Search

    /// By name or order code: what the device holds first, then the server's when online.
    func search(_ query: String) async {
        guard phase == .ready, let listId, device?.profile == .names else { return }
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard q.count >= 2 else {
            searchResults = []
            searchFromServer = false
            return
        }
        searching = true
        defer { searching = false }
        do {
            searchResults = try await core.run { try $0.search(listId: listId, query: q, limit: 50) }
            searchFromServer = false
            guard online else { return }
            let request = try await core.run { try $0.searchRequest(listId: listId, query: q) }
            guard let response = await send(request), !Task.isCancelled else { return }
            searchResults = try await core.run { try $0.applySearch(response: response) }
            searchFromServer = true
        } catch {
            handle(error)
        }
    }

    func clearSearch() {
        searchResults = []
        searchFromServer = false
    }

    // MARK: Helpers

    private func send(_ request: ScanRequest) async -> ScanResponse? {
        await transport.send(request, token: request.authorized ? token : nil)
    }

    private func post(_ notice: ScanNotice) {
        self.notice = notice
        noticeClearing?.cancel()
        noticeClearing = Task { [weak self] in
            try? await Task.sleep(for: .seconds(3))
            guard !Task.isCancelled else { return }
            self?.notice = nil
        }
    }
}
