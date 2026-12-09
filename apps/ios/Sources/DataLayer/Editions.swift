import Foundation
import OpenodeonCore
import SwiftUI

/// Another edition in the app. A snapshot is of one edition, `event.editionId`, and lists in
/// `event.editions` the others its blocks name (`DataQuery.edition`): last year's lineup, a past
/// programme. The store holds their feeds as `<feed>@<edition id>` (`editionFeed`) and resolves a
/// query that names one over them, in that edition's time zone.
///
/// - A block whose query names a listed edition is drawn in it (`EditionScoped`): every lookup of
///   its rows (a session's place, who plays when) and every time and festival day are that
///   edition's. A block that names an edition the snapshot does not list draws nothing.
/// - An item's screen is found in the snapshot's edition, else in the listed ones, the latest
///   first (`Store.findItem`), and is drawn in the edition it is found in.
/// - Favorites, the moment, search and reminders stay those of the snapshot's edition. Feeds that
///   are the same in every edition (tags, categories, media) are read once.
struct EditionScope: Sendable, Equatable {
    var id: String
    /// The event as that edition has it: its zone, its festival days, its dates and its name.
    var event: EventInfo
    var places: [String: PlaceUpsert] = [:]
    var placeOrder: [String] = []
    var playingDays: [String: [String]] = [:]
    var performances: [String: [Performance]] = [:]
    var activities: [String: ActivityBrief] = [:]
    var participantNames: [String: String] = [:]
}

extension EventInfo {
    /// The event in a listed edition: that edition's zone, day start, dates and name.
    func inEdition(_ id: String, _ e: SnapshotEdition) -> EventInfo {
        var out = self
        out.timeZoneId = e.timeZone
        out.timeZone = TimeZone(identifier: e.timeZone) ?? .current
        out.dayStartsAt = e.dayStartsAt
        out.startsOn = e.startsOn
        out.endsOn = e.endsOn
        out.editionId = id
        out.editionName = e.name
        return out
    }
}

extension SnapshotEvent {
    /// The ids of the other editions the snapshot lists, the latest first: by first day, an
    /// edition without dates last, then by id. The order of `Store.editions`.
    var listedEditions: [String] {
        (editions ?? [:]).sorted { a, b in
            switch (a.value.startsOn, b.value.startsOn) {
            case let (x?, y?) where x != y: x > y
            case (_?, nil): true
            case (nil, _?): false
            default: a.key < b.key
            }
        }.map(\.key)
    }
}

extension ResolvedContent {
    /// The content as a block or a screen of edition `id` reads it: that edition's places,
    /// performances, activities and participants' names in place of the snapshot's edition's. Nil for an edition the snapshot does
    /// not list. What is the same in every edition (categories, tags, media) is unchanged.
    func scoped(to id: String) -> ResolvedContent? {
        guard let scope = editions[id] else { return nil }
        var out = self
        out.places = scope.places
        out.placeOrder = scope.placeOrder
        out.playingDays = scope.playingDays
        out.performances = scope.performances
        out.activities = scope.activities
        out.participantNames = scope.participantNames
        out.scopedEdition = id
        return out
    }
}

extension Block {
    /// The block's query, for a data block.
    var query: DataQuery? {
        switch self {
        case .schedule(let b): b.props.query
        case .lineup(let b): b.props.query
        case .places(let b): b.props.query
        case .news(let b): b.props.query
        case .faq(let b): b.props.query
        case .sponsors(let b): b.props.query
        case .collection(let b): b.props.query
        case .activities(let b): b.props.query
        default: nil
        }
    }

    /// The edition the block's query names, for a data block.
    var queryEdition: String? { query?.edition }

    /// The other edition the block is drawn in: the one its query names, unless that is the
    /// snapshot's own (`current`), which is the same as naming none.
    func otherEdition(current: String?) -> String? {
        guard let edition = queryEdition, edition != current else { return nil }
        return edition
    }
}

/// Draws `content` in edition `edition`: its places and performances, its zone and its festival
/// days, read from the environment as the snapshot's edition's are. No edition: as it is. An
/// edition the snapshot does not list: nothing, or as it is when `orShown` (a screen whose item
/// the store found there keeps its content while the snapshot catches up).
struct EditionScoped<Content: View>: View {
    let edition: String?
    var orShown = false
    @ViewBuilder let content: () -> Content
    @Environment(\.content) private var resolved

    var body: some View {
        if let edition, edition != resolved.scopedEdition {
            if let scoped = resolved.scoped(to: edition), let scope = resolved.editions[edition] {
                content()
                    .environment(\.content, scoped)
                    .environment(\.event, scope.event)
                    .environment(\.displayTimeZone, scope.event.timeZone)
            } else if orShown {
                content()
            }
        } else {
            content()
        }
    }
}
