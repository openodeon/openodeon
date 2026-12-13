import Foundation
import Observation
import OpenodeonCore

/// The install's claimed tickets (G3): kept in the offline store, so they and their QR codes show
/// without a connection; claimed from a buyer's link under the install's device identity; brought
/// up to date from `GET /v1/devices/{id}/tickets` (at launch, back in the foreground, on a pull,
/// after a claim), which also restores them into a rebuilt store; and a pass's bookings.
///
/// - The identity is the one favorites and notifications use (`DeviceSync`). An install that has
///   not registered yet (no network at first launch, a failed proof of work) registers when it
///   claims, whatever notifications are allowed. `401` registers again and claims the stored
///   tickets anew with the links their answers carry.
/// - The stored tickets belong to the identity they were claimed under (`ownerKey`). Under any
///   other one (registered again, or anew against another address) they are claimed again with
///   their own links before a call; until one of those claims is taken, an answer adds to the
///   stored tickets and removes none, so an identity that knows nothing never wipes them.
/// - A link is first kept in the Keychain (`PendingClaimStore`) and dropped once the server
///   answered it, so one opened offline is claimed later. A token is never logged.
/// - A checkout the app opens (`openCheckout`) carries the install's claim code (`CheckoutClaim`,
///   kept in the Keychain beside the links): one code at a time, the same for every opening until
///   an order is claimed with it, it ends or it is an hour old, so asking costs one call however
///   often the checkout is opened. The wallet asks `POST /v1/devices/{id}/claims` with it at once
///   when the checkout opens, which names the code as this install's on the server: the order the
///   checkout then holds is the install's, and once paid its tickets come with every `refresh`,
///   whatever became of the sheet, the app or the code. The asks after that only bring them
///   sooner, on `CheckoutSchedule`'s timetable: while the browser sheet is open, and in a burst
///   after it closes, back in the foreground and at launch. Once the order is paid the answer is `claimed`:
///   its tickets are kept as a link's claim keeps them, `onCheckoutPaid` empties what was chosen,
///   and `onCheckoutClaimed` closes the sheet a moment later (`AppModel.checkoutDwell`) and shows My
///   tickets, unless the order's tickets
///   were all stored already ("Save to the app" came first), when nothing more shows. `ended`
///   drops the code once the sheet is closed.
/// - An install may verify one email address (`EmailLink`), which brings it the orders made with
///   it (`byEmail` tickets). Those are never claimed again with their links under a new identity:
///   the new identity has no address, so they stay as they are (`emailLapsed`) until the address
///   is confirmed again, and only removing the address takes them off.
@MainActor
@Observable
final class TicketWallet {
    /// What the last claim, or a link, came to: My tickets says it.
    enum Notice: Equatable, Sendable {
        /// Saved: this many tickets the link opened.
        case claimed(Int)
        /// The order is saved but not paid yet: its tickets show once it is.
        case claimedUnpaid
        /// No answer: the link is kept and claimed once the server answers.
        case pending
        /// The server knows no order or ticket of this event for the link (revoked, another
        /// event's, erased).
        case refused
        /// The order's buyer data were erased: it cannot be claimed any more.
        case anonymized
        /// The link's token is not one.
        case badLink
        /// The person deleted their data on the server: nothing is claimed until they sync again.
        case syncOff
        /// The address was verified and brought this many tickets.
        case emailFound(Int)
        /// The address was verified and holds no ticket yet.
        case emailNone
    }

    /// The address this install verified, as the phone keeps it: the address, the buyer's name the
    /// checkout fills in, and the device id it was verified under.
    struct EmailLink: Codable, Equatable, Sendable {
        var email: String
        var name: String?
        var device: String
    }

    /// Why a step of verifying an address did not go through.
    enum EmailFailure: Error, Equatable, Sendable {
        /// `400`: not an address.
        case invalidAddress
        /// `409 mail_not_configured`: the install sends no mail; the feature hides.
        case unavailable
        /// `429`: try again after this many seconds.
        case rateLimited(Int)
        /// `502 mail_unavailable`: the mail could not be sent.
        case mailFailed
        /// `422 code_invalid`: whatever the reason, the code is not right.
        case codeInvalid
        case offline
        case syncOff
    }

    /// What a pass booking or a removal came to.
    enum Failure: Error, Equatable, Sendable {
        case offline
        /// The server's error code (`already_booked`, `booking_closed`, `no_uses_left`, …).
        case refused(String?)
        case syncOff
    }

    private(set) var tickets: [DeviceTicket] = []
    private(set) var pendingCount = 0
    private(set) var isRefreshing = false
    /// The last call got no answer: what shows is what this phone saved.
    private(set) var offline = false
    var notice: Notice?
    /// The address this install verified; nil when none.
    private(set) var emailLink: EmailLink?
    /// Whether the install can verify an address (`GET …/email`'s `available`), as last read and
    /// kept in the store; nil until the server said (`readEmailOffer`).
    private(set) var emailAvailable: Bool?
    /// The phone holds tickets an address brought that the install's identity does not have a
    /// verified address for now (it registered again, or its data were deleted): they stay, and
    /// My tickets asks to confirm the address again.
    private(set) var emailLapsed = false
    /// The address a code was last sent to, and when: the code's step shows again while it is good.
    private(set) var codeSent: (email: String, at: Date)?

    @ObservationIgnored let store: ContentStore
    @ObservationIgnored let devices: DeviceSync?
    @ObservationIgnored let pending: PendingClaimStore
    /// The event's id, the device state to register with and the locale of names, when a call starts.
    @ObservationIgnored var inputs: @MainActor () -> (eventId: String?, state: DeviceState, locale: String)? = { nil }
    /// The install registered again: its favorites and settings go to the server again.
    @ObservationIgnored var onRegistered: @MainActor () -> Void = {}
    /// The store's setting naming the device id the stored tickets were claimed under.
    nonisolated static let ownerKey = "odeon.tickets.owner"
    /// The store's settings of the verified address (`EmailLink` as JSON) and of `available`.
    nonisolated static let emailKey = "odeon.tickets.email"
    nonisolated static let emailAvailableKey = "odeon.tickets.email.available"
    /// How long a code is good for (`DEVICE_EMAIL_CODE_TTL_MS`).
    nonisolated static let codeLifetime: TimeInterval = 10 * 60
    /// The device id of the identity the last call ran under.
    @ObservationIgnored private var device: String?
    @ObservationIgnored private var passCache: [String: (at: Date, sessions: PassSessions)] = [:]
    @ObservationIgnored private var retrying = false
    @ObservationIgnored private let now: @Sendable () -> Date
    /// Waits before the next ask about a checkout; tests answer at once.
    @ObservationIgnored private let sleep: @Sendable (TimeInterval) async throws -> Void
    /// A checkout's order was claimed and showed new tickets: close the browser, show My tickets.
    @ObservationIgnored var onCheckoutClaimed: @MainActor () -> Void = {}
    /// A checkout's order is paid and this install holds its tickets, however they came (its code,
    /// or the order's link first): what was chosen for it is bought.
    @ObservationIgnored var onCheckoutPaid: @MainActor () -> Void = {}
    /// When the browser sheet showing a checkout opened; nil while none shows.
    @ObservationIgnored private(set) var checkoutOpenedAt: Date?
    @ObservationIgnored private var watching: Task<Void, Never>?

    init(store: ContentStore, devices: DeviceSync?, pending: PendingClaimStore, now: @escaping @Sendable () -> Date = { Date() },
         sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }) {
        self.store = store
        self.devices = devices
        self.pending = pending
        self.now = now
        self.sleep = sleep
    }

    /// Whether this install can claim and refresh at all (a server to talk to).
    var connected: Bool { devices != nil }

    // MARK: Reading

    /// The stored tickets, in the server's order.
    func load() async {
        let (rows, link, available) = (try? await store.run { s in
            (try s.tickets().map(\.data), try s.setting(key: Self.emailKey), try s.setting(key: Self.emailAvailableKey))
        }) ?? ([], nil, nil)
        let next = DeviceTicket.decode(rows)
        if next != tickets { tickets = next }
        pendingCount = pending.load().count
        let kept = link.flatMap { try? JSONDecoder().decode(EmailLink.self, from: Data($0.utf8)) }
        if kept != emailLink { emailLink = kept }
        emailAvailable = available.map { $0 == "1" }
        if device == nil { device = await devices?.registeredId() }
        let lapsed = Self.lapsed(next, link: kept, device: device)
        if lapsed != emailLapsed { emailLapsed = lapsed }
    }

    /// Whether `tickets` hold ones an address brought that `link` does not account for under
    /// `device`, the install's current identity.
    nonisolated static func lapsed(_ tickets: [DeviceTicket], link: EmailLink?, device: String?) -> Bool {
        tickets.contains(where: \.byEmail) && (link == nil || link?.device != device)
    }

    func ticket(_ id: String) -> DeviceTicket? { tickets.first { $0.id == id } }

    /// The tickets of one session, bookings included.
    func tickets(session id: String) -> [DeviceTicket] { tickets.filter { $0.sessionId == id } }

    /// A pass's bookings that are not cancelled.
    func bookings(of passId: String) -> [DeviceTicket] { tickets.filter { $0.bookedWith == passId && $0.isValid } }

    /// The passes this install books sessions with.
    var bookingPasses: [DeviceTicket] { tickets.filter(\.booksSessions) }

    // MARK: Claiming

    /// Claims an order's or a ticket's link: kept first, then sent. Returns what it came to, also
    /// left in `notice`.
    @discardableResult
    func claim(order: Bool, token: String) async -> Notice {
        var list = pending.load()
        let claim = PendingClaim(order: order, token: token)
        if !list.contains(claim) { list.append(claim) }
        pending.save(list)
        pendingCount = list.count
        let outcome = await send(claim)
        if outcome.done { drop(claim) }
        notice = outcome.notice
        return outcome.notice
    }

    /// Sends the kept links again: at launch, back in the foreground, when the network comes back.
    func retryPending() async {
        guard !retrying, connected else { return }
        retrying = true
        defer { retrying = false }
        for claim in pending.load() {
            let outcome = await send(claim)
            if outcome.done {
                drop(claim)
                notice = outcome.notice
            } else if outcome.notice == .pending {
                break
            }
        }
    }

    private func drop(_ claim: PendingClaim) {
        let list = pending.load().filter { $0 != claim }
        pending.save(list)
        pendingCount = list.count
    }

    private func send(_ claim: PendingClaim) async -> (done: Bool, notice: Notice) {
        do {
            let locale = inputs()?.locale ?? "en"
            let (out, owned) = try await call { client, identity in
                try await client.claim(identity, order: claim.order, token: claim.token, locale: locale)
            }
            offline = false
            await keep(out.answer, owned: owned)
            await load()
            return (true, out.claimed.isEmpty ? .claimedUnpaid : .claimed(out.claimed.count))
        } catch {
            switch Self.classify(error) {
            case .offline: return (false, .pending)
            case .syncOff: return (false, .syncOff)
            case .refused(let code) where code == "rate_limited" || code == "organization_suspended" || code == nil:
                return (false, .pending)
            case .refused("order_anonymized"): return (true, .anonymized)
            case .refused: return (true, .refused)
            }
        }
    }

    // MARK: Checkouts

    /// The checkout at `url` opens in the browser sheet: the claim code still waiting is used
    /// again, its hour starting anew, else a new one is made; it is asked about while the sheet
    /// shows, and the address to open carries it (`#claim=`).
    func openCheckout(_ url: URL) -> URL {
        let at = now()
        let code = liveCheckouts(at).last?.code ?? CheckoutClaim.newCode()
        pending.saveCheckouts([CheckoutClaim(code: code, openedAt: at)])
        checkoutOpenedAt = at
        watch()
        // The verified address and its buyer's name fill the checkout's form (`#…&email=&name=`).
        return CheckoutClaim.address(url, code: code, email: emailLink?.email, name: emailLink?.name)
    }

    /// The browser sheet closed: the codes are asked about in a burst.
    func checkoutClosed() {
        guard checkoutOpenedAt != nil else { return }
        checkoutOpenedAt = nil
        watch()
    }

    /// At launch and back in the foreground: the codes still waiting are asked about in a burst.
    func wakeCheckouts() {
        guard connected, !liveCheckouts(now()).isEmpty else { return }
        watch()
    }

    /// A checkout the app opened waits for its order: a link claimed meanwhile may be that order's.
    var awaitsCheckout: Bool { checkoutOpenedAt != nil || !liveCheckouts(now()).isEmpty }

    /// Whether codes are being asked about now.
    var isWatchingCheckouts: Bool { watching != nil }

    private func liveCheckouts(_ at: Date) -> [CheckoutClaim] {
        pending.loadCheckouts().filter { at.timeIntervalSince($0.openedAt) < CheckoutClaim.lifetime }
    }

    /// Starts asking anew, on the timetable of the moment: the sheet's while it shows, else a burst.
    private func watch() {
        watching?.cancel()
        guard connected else { watching = nil; return }
        let opened = checkoutOpenedAt
        watching = Task { [weak self] in
            var step = 0
            var wait: TimeInterval = 0
            while !Task.isCancelled, let self {
                let at = self.now()
                // The first ask of an opening goes at once: it names the code as this install's,
                // so the order the checkout holds is the install's from then on.
                let delay = opened.map { step == 0 ? 0 : CheckoutSchedule.whileOpen(sinceOpened: at.timeIntervalSince($0)) }
                    ?? CheckoutSchedule.burst(step: step)
                step += 1
                guard let delay else { break }
                do { try await self.sleep(max(delay, wait)) } catch { break }
                guard !Task.isCancelled else { return }
                guard let next = await self.askCheckouts() else { break }
                wait = next
            }
            if !Task.isCancelled { self?.watching = nil }
        }
    }

    /// Asks about each live code once. Nil when none is left to ask about; else the least wait
    /// before the next ask (a rate limit's `Retry-After`, at least 4 seconds), or 0.
    func askCheckouts() async -> TimeInterval? {
        let at = now()
        let live = liveCheckouts(at)
        if live.count != pending.loadCheckouts().count { pending.saveCheckouts(live) }
        guard !live.isEmpty else { return nil }
        let locale = inputs()?.locale ?? "en"
        for checkout in live {
            do {
                let (out, owned) = try await call { client, identity in
                    try await client.claimCode(identity, code: checkout.code, locale: locale)
                }
                offline = false
                switch out.state {
                case "claimed":
                    let before = Set(tickets.map(\.id))
                    await keep(out.answer, owned: owned)
                    dropCheckout(checkout.code)
                    await load()
                    onCheckoutPaid()
                    // New here, or brought by a refresh while the checkout's sheet still shows
                    // (the order is the install's from its hold): said, and the sheet closes.
                    if out.claimed.contains(where: { !before.contains($0) }) || (checkoutOpenedAt != nil && !out.claimed.isEmpty) {
                        notice = .claimed(out.claimed.count)
                        onCheckoutClaimed()
                    }
                case "ended":
                    if checkoutOpenedAt == nil { dropCheckout(checkout.code) }
                default:
                    break
                }
            } catch {
                switch Self.classify(error) {
                case .syncOff: return nil
                case .refused("rate_limited"):
                    if case DeviceError.rateLimited(let after) = error { return max(TimeInterval(after), 4) }
                    return 4
                case .refused(let code) where code == "invalid_body":
                    dropCheckout(checkout.code)
                default:
                    // No answer, or the server busy: asked again on the timetable.
                    break
                }
            }
        }
        return liveCheckouts(now()).isEmpty ? nil : 0
    }

    private func dropCheckout(_ code: String) {
        pending.saveCheckouts(pending.loadCheckouts().filter { $0.code != code })
    }

    // MARK: Refreshing

    /// Replaces the stored tickets with the server's, so one it stopped serving (a revoked link,
    /// a removal on another install) goes. Nothing to ask for an install that never registered
    /// and holds no ticket. A rebuilt store (`recovery()`) is filled again here.
    func refresh() async {
        await refresh(keepEmail: true)
    }

    /// `keepEmail`: tickets an address brought stay while the address lapsed (`emailLapsed`);
    /// false once the person removed it.
    private func refresh(keepEmail: Bool) async {
        guard let devices, !isRefreshing else { return }
        if tickets.isEmpty, pending.load().isEmpty, await devices.registeredId() == nil { return }
        isRefreshing = true
        defer { isRefreshing = false }
        let locale = inputs()?.locale ?? "en"
        do {
            // The address first: what it says decides whether tickets it brought stay (`keep`).
            if let read = try? await call({ client, identity in try await client.email(identity) }) {
                await apply(read.0)
            }
            let (answer, owned) = try await call { client, identity in try await client.tickets(identity, locale: locale) }
            offline = false
            await keep(answer, owned: owned, keepEmail: keepEmail)
            passCache = [:]
        } catch {
            // A call cancelled with its view is no sign of being offline.
            if case .offline = Self.classify(error), (error as? URLError)?.code != .cancelled, !(error is CancellationError) { offline = true }
            ticketLog.notice("tickets not refreshed (\(Self.describe(error), privacy: .public))")
        }
        await load()
    }

    /// Takes the ticket off this install (`DELETE`); a pass goes with its bookings.
    func remove(_ ticketId: String) async throws(Failure) {
        do {
            _ = try await call { client, identity in try await client.removeTicket(identity, ticketId: ticketId) }
        } catch {
            let failure = Self.classify(error)
            // Already gone on the server: gone here too. A ticket an address brought is refused
            // (`order_from_email`): it goes with the address.
            guard case .refused("claim_not_found") = failure else { throw failure }
        }
        await refresh()
    }

    // MARK: A verified address

    /// "Find my tickets by email" is offered: a server to verify with, known to send mail (never
    /// while unknown). In openodeon Go too, where the address brings the orders bought for real
    /// with it, never test orders. The same rule as Android's.
    var offersEmail: Bool { fixedOffer ?? (connected && emailAvailable == true) }

    /// Whether to offer finding tickets by email, read once while unknown, when My tickets shows
    /// (registering the install when it has no identity yet); the answer is kept, and every
    /// refresh reads it again.
    func readEmailOffer() async {
        guard connected, emailAvailable == nil else { return }
        if let read = try? await call({ client, identity in try await client.email(identity) }) { await apply(read.0) }
    }
    @ObservationIgnored private var fixedOffer: Bool?

    /// The address's state as given, for golden images.
    func fix(emailLink: EmailLink?, lapsed: Bool = false, offers: Bool = true) {
        self.emailLink = emailLink
        emailLapsed = lapsed
        fixedOffer = offers
    }

    /// Mails a 6-digit code to `email` (`POST …/email`).
    func sendEmailCode(_ email: String) async throws(EmailFailure) {
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let locale = inputs()?.locale ?? "en"
        do {
            _ = try await call { client, identity in try await client.sendEmailCode(identity, email: address, locale: locale) }
            offline = false
            codeSent = (address, now())
        } catch {
            throw await emailFailure(error)
        }
    }

    /// Whether a code sent to `email` is still good.
    func codeWaiting(for email: String) -> Bool {
        guard let codeSent else { return false }
        return codeSent.email.lowercased() == email.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            && now().timeIntervalSince(codeSent.at) < Self.codeLifetime
    }

    /// Links `email` with the code it got (`POST …/email/verify`): the tickets it brings are stored,
    /// and `notice` says how many. Returns that count.
    @discardableResult
    func verifyEmail(_ email: String, code: String) async throws(EmailFailure) -> Int {
        let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
        let locale = inputs()?.locale ?? "en"
        do {
            let (answer, owned) = try await call { client, identity in
                try await client.verifyEmail(identity, email: address, code: code, locale: locale)
            }
            offline = false
            if let device {
                await save(EmailLink(email: address.lowercased(), name: emailLink?.name, device: device))
            }
            codeSent = nil
            await keep(answer, owned: owned, keepEmail: false)
            passCache = [:]
            await load()
            let found = DeviceTicket.decode(Self.ticketObjects(answer)).filter { $0.byEmail && $0.bookedWith == nil }.count
            notice = found > 0 ? .emailFound(found) : .emailNone
            // The buyer's name of the address's latest order, for the checkout.
            if let read = try? await call({ client, identity in try await client.email(identity) }) { await apply(read.0) }
            return found
        } catch {
            throw await emailFailure(error)
        }
    }

    /// Removes the address (`DELETE …/email`): the tickets it brought leave this phone, those a link
    /// claimed stay.
    func removeEmail() async throws(EmailFailure) {
        do {
            _ = try await call { client, identity in try await client.removeEmail(identity) }
        } catch {
            throw await emailFailure(error)
        }
        await save(nil)
        codeSent = nil
        // What the address found is no longer on this phone.
        if case .emailFound = notice { notice = nil } else if notice == .emailNone { notice = nil }
        await refresh(keepEmail: false)
    }

    /// The person deleted their data: the address and a code waiting are forgotten here too. The
    /// tickets it brought stay, waiting for the address to be confirmed again.
    func forgetEmail() async {
        codeSent = nil
        await save(nil)
        await load()
    }

    /// What the server says of the install's address.
    private func apply(_ info: DeviceEmail) async {
        if emailAvailable != info.available {
            emailAvailable = info.available
            let value = info.available ? "1" : "0"
            _ = try? await store.run { try $0.setSetting(key: Self.emailAvailableKey, value: value) }
        }
        guard let device else { return }
        if let email = info.email {
            await save(EmailLink(email: email, name: info.name, device: device))
        } else if emailLink?.device == device {
            // Gone on the server under this identity (erased): what it brought waits for a new one.
            await save(nil)
        }
    }

    private func save(_ link: EmailLink?) async {
        if link != emailLink { emailLink = link }
        let text = link.flatMap { try? JSONEncoder().encode($0) }.map { String(decoding: $0, as: UTF8.self) }
        _ = try? await store.run { try $0.setSetting(key: Self.emailKey, value: text) }
        let lapsed = Self.lapsed(tickets, link: link, device: device)
        if lapsed != emailLapsed { emailLapsed = lapsed }
    }

    private func emailFailure(_ error: any Error) async -> EmailFailure {
        switch error {
        case DeviceError.rateLimited(let after): return .rateLimited(after)
        case DeviceError.deleted: return .syncOff
        case DeviceError.http(let status, let code, _):
            switch (status, code) {
            case (400, _): return .invalidAddress
            case (409, "mail_not_configured"):
                await apply(DeviceEmail(available: false, email: emailLink?.email, name: emailLink?.name))
                return .unavailable
            case (422, _): return .codeInvalid
            case (502, _): return .mailFailed
            default: return .offline
            }
        default:
            offline = true
            return .offline
        }
    }

    // MARK: Passes

    /// The sessions a pass books and whether it books each now, kept 20 seconds.
    func passSessions(_ passId: String, fresh: Bool = false) async throws(Failure) -> PassSessions {
        if !fresh, let cached = passCache[passId], now().timeIntervalSince(cached.at) < 20 { return cached.sessions }
        let locale = inputs()?.locale ?? "en"
        do {
            let (out, _) = try await call { client, identity in try await client.passSessions(identity, passId: passId, locale: locale) }
            offline = false
            passCache[passId] = (now(), out)
            return out
        } catch {
            let failure = Self.classify(error)
            if failure == .offline { offline = true }
            throw failure
        }
    }

    func book(passId: String, sessionId: String) async throws(Failure) {
        let locale = inputs()?.locale ?? "en"
        try await apply { client, identity in try await client.book(identity, passId: passId, sessionId: sessionId, locale: locale) }
    }

    func cancelBooking(passId: String, bookingId: String) async throws(Failure) {
        let locale = inputs()?.locale ?? "en"
        try await apply { client, identity in try await client.cancelBooking(identity, passId: passId, bookingId: bookingId, locale: locale) }
    }

    /// A call answering the install's tickets: they replace the stored ones.
    private func apply(_ body: @escaping @Sendable (DeviceClient, DeviceIdentity) async throws -> Data) async throws(Failure) {
        do {
            let (answer, owned) = try await call(body)
            offline = false
            passCache = [:]
            await keep(answer, owned: owned)
            await load()
        } catch {
            passCache = [:]
            throw Self.classify(error)
        }
    }

    // MARK: Identity

    /// Runs `body` under the install's identity, once the stored tickets are claimed under it
    /// (`adopt`). On `401` it registers again, claims the stored tickets anew with their own links,
    /// and runs `body` once more. `owned`: the stored tickets are this identity's, so an answer of
    /// the install's tickets replaces them.
    private func call<T: Sendable>(_ body: @escaping @Sendable (DeviceClient, DeviceIdentity) async throws -> T) async throws -> (T, owned: Bool) {
        guard let devices, let input = inputs() else { throw DeviceError.noEvent }
        let identity = try await devices.identity(eventId: input.eventId, state: input.state)
        device = identity.id
        let owned = await adopt(identity, locale: input.locale)
        do {
            return (try await body(devices.client, identity), owned)
        } catch DeviceError.unauthorized {
            let fresh = try await devices.identity(eventId: input.eventId, state: input.state, replacing: identity)
            if fresh.id != identity.id { onRegistered() }
            device = fresh.id
            let owned = await adopt(fresh, locale: input.locale)
            return (try await body(devices.client, fresh), owned)
        }
    }

    /// Whether the stored tickets are `identity`'s: none stored, claimed under it, or claimed again
    /// under it now with their own links (at least one claim taken). Records it as their owner.
    private func adopt(_ identity: DeviceIdentity, locale: String) async -> Bool {
        // Tickets an address brought do not count: they are not claimed again, and stay (`keep`).
        let (owner, count) = (try? await store.run { s in
            (try s.setting(key: Self.ownerKey), DeviceTicket.decode(try s.tickets().map(\.data)).filter { !$0.byEmail }.count)
        }) ?? (nil, 0)
        if owner == identity.id { return true }
        if count > 0, await reclaim(identity, locale: locale) == 0 { return false }
        _ = try? await store.run { try $0.setSetting(key: Self.ownerKey, value: identity.id) }
        return true
    }

    /// An answer of the install's tickets: it replaces the stored ones when they are the
    /// identity's, else each of its tickets is added and none removed.
    /// While the address lapsed (`keepEmail`), the stored tickets it brought stay beside the answer.
    private func keep(_ answer: Data, owned: Bool, keepEmail: Bool = true) async {
        let text = String(decoding: answer, as: UTF8.self)
        let link = emailLink, device = device
        if owned {
            _ = try? await store.run { s in
                let held = try s.tickets().map(\.data)
                let kept = keepEmail ? Self.lapsedTickets(held, answer: answer, link: link, device: device) : []
                if kept.isEmpty {
                    try s.replaceTickets(answer: text)
                } else {
                    try s.replaceTickets(answer: "[" + (Self.ticketObjects(answer) + kept).joined(separator: ",") + "]")
                }
            }
        } else {
            let items = Self.ticketObjects(answer)
            _ = try? await store.run { s in for item in items { _ = try s.upsertTicket(ticket: item) } }
        }
    }

    /// The stored tickets (JSON) an address brought that the answer leaves out, while the address
    /// does not stand under the identity `device` (`lapsed`): they are kept, not wiped.
    nonisolated static func lapsedTickets(_ held: [String], answer: Data, link: EmailLink?, device: String?) -> [String] {
        guard link == nil || link?.device != device else { return [] }
        let answered = Set(DeviceTicket.decode(ticketObjects(answer)).map(\.id))
        return held.filter { row in
            guard let t = try? JSONDecoder().decode(DeviceTicket.self, from: Data(row.utf8)) else { return false }
            return t.byEmail && !answered.contains(t.id)
        }
    }

    /// The tickets of an answer (a JSON array, or an object holding it as `tickets` or `items`),
    /// each as JSON text.
    nonisolated static func ticketObjects(_ answer: Data) -> [String] {
        let root = try? JSONSerialization.jsonObject(with: answer)
        let list = (root as? [Any]) ?? ((root as? [String: Any])?["tickets"] as? [Any]) ?? ((root as? [String: Any])?["items"] as? [Any]) ?? []
        return list.compactMap { item in
            guard item is [String: Any], let data = try? JSONSerialization.data(withJSONObject: item) else { return nil }
            return String(decoding: data, as: UTF8.self)
        }
    }

    /// The links the stored tickets carry (a ticket's own manage link, else its view link): each
    /// claimed under a new identity. A booking comes with its pass. How many claims were taken.
    private func reclaim(_ identity: DeviceIdentity, locale: String) async -> Int {
        guard let devices else { return 0 }
        let rows = (try? await store.run { s in try s.tickets().map(\.data) }) ?? []
        var taken = 0
        for row in rows {
            // A ticket an address brought is not claimed by its link: it stays the address's.
            guard let json = (try? JSONSerialization.jsonObject(with: Data(row.utf8))) as? [String: Any], json["bookedWith"] == nil,
                  json["byEmail"] as? Bool != true,
                  let token = (json["manageToken"] as? String) ?? (json["viewToken"] as? String) else { continue }
            if (try? await devices.client.claim(identity, order: false, token: token, locale: locale)) != nil { taken += 1 }
        }
        return taken
    }

    // MARK: Errors

    nonisolated static func classify(_ error: any Error) -> Failure {
        switch error {
        case DeviceError.deleted: .syncOff
        case DeviceError.rateLimited: .refused("rate_limited")
        case DeviceError.http(let status, let code, _):
            status >= 500 && code != "organization_suspended" ? .offline : .refused(code)
        case DeviceError.unauthorized: .refused("device_unauthorized")
        case DeviceError.noEvent: .offline
        default: .offline
        }
    }

    /// For the log: the kind of failure, never a request's address or body.
    nonisolated static func describe(_ error: any Error) -> String {
        switch error {
        case let e as DeviceError: String(describing: e)
        case let e as URLError: "URLError \(e.code.rawValue)"
        default: String(describing: type(of: error))
        }
    }
}

/// When the app asks about a checkout's claim code (`TicketWallet.openCheckout`).
enum CheckoutSchedule {
    /// While the browser sheet shows the checkout: every 4 seconds for its first 10 minutes, then
    /// every 15 seconds until 45 minutes after it opened; then nothing until the sheet closes.
    static func whileOpen(sinceOpened: TimeInterval) -> TimeInterval? {
        if sinceOpened >= 45 * 60 { return nil }
        return sinceOpened < 10 * 60 ? 4 : 15
    }

    /// The burst after the sheet closes, back in the foreground and at launch: asks at these
    /// seconds after it starts, then none until the next of those.
    static let burstAt: [TimeInterval] = [0, 2, 4, 7, 11, 16, 22, 30, 40, 50, 60, 75, 90, 105, 120]

    /// The wait before the burst's ask `step` (0 first), or nil once it is over.
    static func burst(step: Int) -> TimeInterval? {
        guard step < burstAt.count else { return nil }
        return step == 0 ? 0 : burstAt[step] - burstAt[step - 1]
    }
}
