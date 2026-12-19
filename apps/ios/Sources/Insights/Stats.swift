import Foundation
import OpenodeonCore
import SwiftUI
import UIKit

/// The entity kinds whose page is counted as a `view`.
enum StatViewKind: String, Sendable {
    case session, participant, activity, place, article, partner
}

/// The app's usage counters: one-line calls for views, written to the store's counters
/// in call order on a serial queue, off the main thread. The store counts nothing while
/// measurement is off or in openodeon Go, so callers never check first. Sessions come from
/// `foreground` and `background`; sending is `DeviceSync.sendStats`.
final class StatCounter: Sendable {
    let store: ContentStore
    private let queue = DispatchQueue(label: "com.openodeon.app.stats", qos: .utility)
    private let clock: @Sendable () -> Date

    init(store: ContentStore, clock: @escaping @Sendable () -> Date = { Date() }) {
        self.store = store
        self.clock = clock
    }

    func screen(_ screenId: String) { count("screen_view", "screen", screenId) }
    func view(_ kind: StatViewKind, _ id: String) { count("view", kind.rawValue, id) }
    func impression(partner id: String) { count("impression", "partner", id) }
    func click(partner id: String) { count("click", "partner", id) }
    /// A promo's impression, counted twice: by promo, and by promo and slot (`{promo id}:{slot}`,
    /// the id in lowercase).
    func impression(promo id: String, slot: PromoSlot) { countPromo("impression", id, slot) }
    func click(promo id: String, slot: PromoSlot) { countPromo("click", id, slot) }
    func ticketClick() { count("ticket_click", nil, nil) }
    func mapOpen() { count("map_open", nil, nil) }
    func pushOpen(_ notificationId: String) { count("push_open", "push", notificationId) }
    /// The sheet that asks for notifications showed, was agreed to, or was put off.
    func pushAskShown() { count("push_ask_shown", nil, nil) }
    func pushAskAllow() { count("push_ask_allow", nil, nil) }
    func pushAskLater() { count("push_ask_later", nil, nil) }

    /// The app came to the foreground; `then` runs once that is recorded.
    func foreground(then: @escaping @Sendable () -> Void = {}) {
        enqueue("foreground", then: then) { _ = try $0.appForeground(nowMs: $1) }
    }

    /// The app went to the background; `then` runs once that is recorded.
    func background(then: @escaping @Sendable () -> Void = {}) {
        enqueue("background", then: then) { try $0.appBackground(nowMs: $1) }
    }

    /// The person's answer to the question, or the switch's new position, then what the store
    /// does about counting now. In line with the session calls, so a session begins in order.
    func setChoice(_ on: Bool) async -> MeasurementState? {
        let now = Self.ms(clock())
        let store = self.store.store
        return await withCheckedContinuation { c in
            queue.async {
                do {
                    try store.setMeasurementChoice(on: on, nowMs: now)
                    c.resume(returning: try store.measurement())
                } catch {
                    dataLog.error("measurement choice: \(String(describing: error), privacy: .public)")
                    c.resume(returning: nil)
                }
            }
        }
    }

    /// Waits for everything enqueued before it (tests).
    func flush() async {
        await withCheckedContinuation { c in queue.async { c.resume() } }
    }

    private func countPromo(_ metric: String, _ id: String, _ slot: PromoSlot) {
        let id = id.lowercased()
        count(metric, "promo", id)
        count(metric, "promo_slot", "\(id):\(slot.rawValue)")
    }

    private func count(_ metric: String, _ kind: String?, _ refId: String?) {
        let now = Self.ms(clock())
        let store = self.store.store
        queue.async {
            do {
                _ = try store.countStat(metric: metric, kind: kind, refId: refId, nowMs: now)
            } catch {
                dataLog.error("count \(metric, privacy: .public): \(String(describing: error), privacy: .public)")
            }
        }
    }

    /// The time is taken now, on the caller's thread, so a quick background and foreground keep
    /// their order and their instants.
    private func enqueue(_ what: String, then: @escaping @Sendable () -> Void, _ body: @escaping @Sendable (Store, Int64) throws -> Void) {
        let now = Self.ms(clock())
        let store = self.store.store
        queue.async {
            do { try body(store, now) } catch {
                dataLog.error("\(what, privacy: .public): \(String(describing: error), privacy: .public)")
            }
            then()
        }
    }

    static func ms(_ date: Date) -> Int64 { Int64((date.timeIntervalSince1970 * 1000).rounded(.down)) }
}

// MARK: Impressions

/// What earns an impression: a partner's logo, or a promo in a slot.
enum Sighting: Hashable, Sendable {
    case partner(String)
    case promo(String, PromoSlot)
}

/// Impressions of one screen view: a partner's logo or a promo at least half visible for one
/// second without a break earns one impression, once per screen view (a promo's once per slot).
/// A screen begins a view each time it appears and ends it when it disappears.
@MainActor
final class ImpressionScope {
    static let threshold = 0.5
    static let dwell: Duration = .seconds(1)

    private let dwell: Duration
    private let earn: @MainActor (Sighting) -> Void
    private var counted: Set<Sighting> = []
    private var timers: [UUID: Task<Void, Never>] = [:]

    init(dwell: Duration = ImpressionScope.dwell, earn: @escaping @MainActor (Sighting) -> Void) {
        self.dwell = dwell
        self.earn = earn
    }

    /// A view's visible fraction changed; `view` tells two views of one sighting apart (two logos
    /// of one partner, a promo shown twice in one list).
    func update(view: UUID, of sighting: Sighting, fraction: Double) {
        guard fraction >= Self.threshold else {
            timers.removeValue(forKey: view)?.cancel()
            return
        }
        guard timers[view] == nil, !counted.contains(sighting) else { return }
        let dwell = self.dwell
        timers[view] = Task { [weak self] in
            try? await Task.sleep(for: dwell)
            guard !Task.isCancelled, let self else { return }
            self.timers[view] = nil
            guard self.counted.insert(sighting).inserted else { return }
            self.earn(sighting)
        }
    }

    /// The screen appeared: a new screen view, whose impressions count again.
    func begin() {
        end()
        counted = []
    }

    /// The screen disappeared: a view shown until now earns nothing more.
    func end() {
        timers.values.forEach { $0.cancel() }
        timers = [:]
    }
}

extension EnvironmentValues {
    /// The usage counters; nil counts nothing (tests, golden images).
    @Entry var stats: StatCounter? = nil
    /// The screen view partner logos and promos earn impressions in; nil earns none.
    @Entry var impressions: ImpressionScope? = nil
}

extension View {
    /// This screen counts its partner logos' and promos' impressions, each screen view anew.
    func impressionScope() -> some View { modifier(ImpressionScopeModifier()) }

    /// This partner logo earns impressions in the screen it is on.
    func partnerImpression(_ partnerId: String) -> some View { modifier(Visibility(sighting: .partner(partnerId))) }

    /// This promo earns impressions in the screen it is on, for its slot, while `pictured`: its
    /// picture has loaded.
    func promoImpression(_ promoId: String, slot: PromoSlot, pictured: Bool) -> some View {
        modifier(Visibility(sighting: .promo(promoId, slot), ready: pictured))
    }
}

private struct ImpressionScopeModifier: ViewModifier {
    @Environment(\.stats) private var stats
    @State private var scope: ImpressionScope?

    func body(content: Content) -> some View {
        content
            .environment(\.impressions, scope)
            .onAppear {
                if scope == nil, let stats {
                    scope = ImpressionScope { sighting in
                        switch sighting {
                        case .partner(let id): stats.impression(partner: id)
                        case .promo(let id, let slot): stats.impression(promo: id, slot: slot)
                        }
                    }
                }
                scope?.begin()
            }
            .onDisappear { scope?.end() }
    }
}

/// How much of a view shows, against the scroll views it is in (both axes, for a row of logos
/// in a scrolling screen), while the app is in the foreground and the view is `ready`; nothing
/// before.
private struct Visibility: ViewModifier {
    let sighting: Sighting
    var ready = true
    @Environment(\.impressions) private var scope
    @Environment(\.scenePhase) private var phase
    @State private var view = UUID()
    @State private var fraction = 0.0

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: Double.self) { proxy in
                let own = CGRect(origin: .zero, size: proxy.size)
                var shown = own
                for space in [NamedCoordinateSpace.scrollView(axis: .vertical), .scrollView(axis: .horizontal)] {
                    if let bounds = proxy.bounds(of: space) { shown = shown.intersection(bounds) }
                }
                guard own.width > 0, own.height > 0, !shown.isNull else { return 0 }
                return Double((shown.width * shown.height) / (own.width * own.height))
            } action: { value in
                fraction = value
                report()
            }
            .onChange(of: phase) { report() }
            .onChange(of: ready) { report() }
            .onDisappear { scope?.update(view: view, of: sighting, fraction: 0) }
    }

    private func report() {
        scope?.update(view: view, of: sighting, fraction: phase == .active && ready ? fraction : 0)
    }
}

/// Time the system grants to finish a send after the app went to the background. Ended by `end`
/// or when the time runs out, whichever comes first.
@MainActor
final class BackgroundTask {
    private var id: UIBackgroundTaskIdentifier = .invalid

    static func begin(_ name: String) -> BackgroundTask {
        let task = BackgroundTask()
        task.id = UIApplication.shared.beginBackgroundTask(withName: name) { [weak task] in
            MainActor.assumeIsolated { task?.end() }
        }
        return task
    }

    func end() {
        guard id != .invalid else { return }
        UIApplication.shared.endBackgroundTask(id)
        id = .invalid
    }
}
