import Foundation
import OpenodeonCore

/// What is on in a session (CONTRACT.md, Activities and sessions): its activities in order, else
/// its participants with their billing, else its label alone. The feed item carries the title and
/// picture derived from them.
extension SessionUpsert {
    /// Its activities, in the order they are on.
    var activityList: [String] { activityIds ?? [] }

    /// Every participant, in order.
    var participantList: [String] { (participants ?? []).map(\.participantId) }

    /// Those billed `headliner`, in order; every participant when none is.
    var headlinerIds: [String] {
        let all = participants ?? []
        let billed = all.filter { $0.billing == .headliner }
        return (billed.isEmpty ? all : billed).map(\.participantId)
    }

    /// Those billed `support`, while some participant is a headliner.
    var supportIds: [String] {
        let all = participants ?? []
        guard all.contains(where: { $0.billing == .headliner }) else { return [] }
        return all.filter { $0.billing != .headliner }.map(\.participantId)
    }

    /// Who is on: its participants, then those of its activities (`activityParticipants`, by
    /// activity id), each once. A participant is on a session that names them and on every
    /// session of an activity they take part in: their screen lists both, and a lineup's days
    /// count both.
    func participantIds(through activityParticipants: [String: [String]]) -> [String] {
        var seen = Set<String>()
        return (participantList + activityList.flatMap { activityParticipants[$0] ?? [] }).filter { seen.insert($0).inserted }
    }

    /// A label and nothing else: its row leads nowhere.
    var isLabelOnly: Bool { activityList.isEmpty && participantList.isEmpty }

    /// The participant whose screen stands for this session's: its only participant, when the
    /// session names no activity, has no label and no link. Their screen lists the session with
    /// its time, its place and its favorite button.
    var standInParticipantId: String? {
        guard activityList.isEmpty, (label ?? "").isEmpty, (links ?? []).isEmpty, participantList.count == 1 else { return nil }
        return participantList[0]
    }
}

extension Route {
    /// The screen a session's row opens: its participant's when theirs stands for it, else its
    /// own; nil for a label-only session, whose row leads nowhere.
    static func opening(_ session: SessionUpsert) -> Route? {
        if session.isLabelOnly { return nil }
        return session.standInParticipantId.map(Route.participant) ?? .session(session.id)
    }
}

/// What a session's row reads of an activity: its title, and how many sessions of the edition
/// name it.
struct ActivityBrief: Sendable, Equatable {
    var title: String
    var sessions: Int
    /// Its participants, in order.
    var participants: [String] = []
}

extension ResolvedContent {
    /// The names the row of `s` adds after what its title names: when titled by its first
    /// activity, the other activities and every participant; by its headliners, its support.
    /// Never its label, which the row shows on its own. Those the app does not have are left out.
    func withNames(_ s: SessionUpsert) -> [String] {
        let activities = s.activityList.compactMap { self.activities[$0]?.title }
        let people = { (ids: [String]) in ids.compactMap { self.participantNames[$0] } }
        if !s.activityList.isEmpty { return Array(activities.dropFirst()) + people(s.headlinerIds + s.supportIds) }
        return people(s.supportIds)
    }

    /// How many sessions of the edition its first activity has, when that is more than one.
    func repeats(_ s: SessionUpsert) -> Int? {
        guard let first = s.activityList.first, let n = activities[first]?.sessions, n > 1 else { return nil }
        return n
    }
}

enum Activities {
    /// Titles and session counts of the edition's activities, from its activities and its
    /// sessions.
    static func briefs(_ activities: [ActivityUpsert], sessions: [SessionUpsert]) -> [String: ActivityBrief] {
        var counts: [String: Int] = [:]
        for s in sessions { for id in Set(s.activityList) { counts[id, default: 0] += 1 } }
        var out: [String: ActivityBrief] = [:]
        for a in activities {
            out[a.id] = ActivityBrief(title: a.title, sessions: counts[a.id] ?? 0, participants: (a.participants ?? []).map(\.participantId))
        }
        return out
    }

    /// Each activity's participants, in order, by activity id.
    static func participants(_ activities: [ActivityUpsert]) -> [String: [String]] {
        Dictionary(activities.map { ($0.id, ($0.participants ?? []).map(\.participantId)) }, uniquingKeysWith: { a, _ in a })
    }

    /// The minimum age a session shows: its own, else the highest of its activities'.
    static func minimumAge(_ s: SessionUpsert, activities: [ActivityUpsert]) -> Int? {
        s.minimumAge ?? activities.compactMap(\.minimumAge).max()
    }

    /// An activity's fields as the core presents them against its type's schema
    /// (`presentActivityFields`); none without a type, a schema or data.
    static func fields(_ activity: ActivityUpsert, type: ActivityTypeUpsert?) -> [CollectionField] {
        guard let schema = type?.jsonSchema, let data = activity.data, !data.isEmpty else { return [] }
        let encoder = JSONEncoder()
        guard let schemaJSON = try? encoder.encode(schema), let dataJSON = try? encoder.encode(data) else { return [] }
        do {
            return try presentActivityFields(jsonSchema: String(decoding: schemaJSON, as: UTF8.self), data: String(decoding: dataJSON, as: UTF8.self))
        } catch {
            dataLog.error("activity fields \(activity.id, privacy: .public): \(String(describing: error), privacy: .public)")
            return []
        }
    }

    /// The label of a role key in its type, else nil (no role, or one the type no longer has).
    static func roleLabel(_ key: String?, type: ActivityTypeUpsert?) -> String? {
        guard let key else { return nil }
        return type?.roles?.first { $0.key == key }?.label
    }
}

/// A session of an activity as its card reads it: when, which festival day, where, and whether it
/// is off (cancelled or postponed).
struct ActivitySlot: Sendable, Equatable {
    var start: Date?
    var end: Date?
    /// Its festival day, `YYYY-MM-DD`: from its start, else its `day`.
    var day: String?
    var placeId: String?
    var off = false
}

/// What an activities block lists: its activities in the query's order, the sessions of the
/// edition that name each (by start), and the types they hold (by position). Resolved once with
/// the content, so a card reads it without querying or parsing.
struct ActivityListing: Sendable, Equatable {
    var items: [ActivityUpsert] = []
    /// Each activity's sessions, by start, by activity id.
    var slots: [String: [ActivitySlot]] = [:]
    var types: [ActivityTypeUpsert] = []

    init() {}

    init(_ items: [ActivityUpsert], slots: [String: [ActivitySlot]], types: [ActivityTypeUpsert]) {
        self.items = items
        self.slots = slots
        self.types = types.sorted { ($0.position, $0.id) < ($1.position, $1.id) }
    }

    /// `sessions`: the edition's, by start; `event`: the edition's, for their festival days.
    init(_ items: [ActivityUpsert], sessions: [SessionUpsert], types: [ActivityTypeUpsert], event: EventInfo) {
        let wanted = Set(items.map(\.id))
        var slots: [String: [ActivitySlot]] = [:]
        for s in sessions {
            let ids = Set(s.activityList).intersection(wanted)
            guard !ids.isEmpty else { continue }
            let start = EventTime.parse(s.startsAt)
            let slot = ActivitySlot(start: start, end: EventTime.parse(s.endsAt), day: start.map(event.festivalDay) ?? s.day,
                                    placeId: s.placeId, off: EventTime.isCancelled(s) || EventTime.isPostponed(s))
            for id in ids { slots[id, default: []].append(slot) }
        }
        self.init(items, slots: slots, types: types)
    }

    func type(of a: ActivityUpsert) -> ActivityTypeUpsert? {
        a.activityTypeId.flatMap { id in types.first { $0.id == id } }
    }

    /// The festival days of an activity's sessions, in order, each once.
    func days(of id: String) -> [String] {
        Array(Set((slots[id] ?? []).compactMap(\.day))).sorted()
    }

    /// The places of an activity's sessions.
    func places(of id: String) -> Set<String> {
        Set((slots[id] ?? []).compactMap(\.placeId))
    }
}
