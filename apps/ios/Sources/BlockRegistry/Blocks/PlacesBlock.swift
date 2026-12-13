import SwiftUI

// MARK: places@1

/// Places from the block's query: cards (`grid`), rows (`list`), or a map with the rows under it
/// (`map`; places without coordinates are only in the rows). `groupByKind` puts them under a
/// heading per kind, in the schema's order.
///
/// Promos of the `places` slot run through the list: before a group when there are groups, else
/// before a row, or a line of the grid's cards. The map stays above them.
struct PlacesBlockView: View {
    let block: PlacesBlock
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.promoBoard) private var promoBoard

    /// Cards in a line of the grid.
    static let columns = 2

    var body: some View {
        let places = content.places(block.id)
        if !places.isEmpty {
            let groups = groups(places)
            let grid = block.variant == "grid" || block.variant == nil
            let promos = promoBoard?.cardsByUnit(block.id) ?? [:]
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                // The app draws the map of the snapshot's edition only: another edition's places
                // are their rows.
                if block.variant == "map", content.scopedEdition == nil { PlacesMap(places: places).padding(.horizontal, inset) }
                VStack(alignment: .leading, spacing: theme.spacing(18)) {
                    if groups.count == 1, groups[0].label.isEmpty {
                        let step = grid ? Self.columns : 1
                        ForEach(PromoListShape.runs(count: (places.count + step - 1) / step, promos: promos)) { run in
                            if let promo = run.promo { PromoView(card: promo, slot: .places) }
                            let items = Array(places[(run.units.lowerBound * step)..<min(run.units.upperBound * step, places.count)])
                            if grid { self.grid(items) } else { rows(items) }
                        }
                    } else {
                        ForEach(Array(groups.enumerated()), id: \.element.key) { i, g in
                            if let promo = promos[i] { PromoView(card: promo, slot: .places) }
                            VStack(alignment: .leading, spacing: 8) {
                                if !g.label.isEmpty { GroupHeading(text: g.label).padding(.horizontal, inset + 4) }
                                if grid { self.grid(g.items) } else { rows(g.items) }
                            }
                        }
                    }
                }
            }
            .promoList(block.id, Self.shape(groups.map(\.items.count), labelled: groups.count > 1 || !groups[0].label.isEmpty, grid: grid))
        }
    }

    /// The units a promo goes before: each group under its heading, else each row, or each line
    /// of the grid's cards.
    static func shape(_ groupCounts: [Int], labelled: Bool, grid: Bool) -> PromoListShape {
        if labelled { return PromoListShape(slot: .places, units: groupCounts) }
        let count = groupCounts.reduce(0, +)
        guard grid else { return .rows(.places, count) }
        return PromoListShape(slot: .places, units: stride(from: 0, to: count, by: columns).map { min(columns, count - $0) })
    }

    private static let kinds: [PlaceKind] = [.venue, .stage, .room, .pitch, .poi]

    private func kindLabel(_ k: PlaceKind) -> String {
        switch k {
        case .venue: t("app.places.kind.venue")
        case .stage: t("app.places.kind.stage")
        case .room: t("app.places.kind.room")
        case .pitch: t("app.places.kind.pitch")
        default: t("app.places.kind.poi")
        }
    }

    private func groups(_ places: [PlaceUpsert]) -> [(key: String, label: String, items: [PlaceUpsert])] {
        guard block.props.groupByKind == true else { return [("", "", places)] }
        return Self.kinds.compactMap { k in
            let items = places.filter { $0.kind == k }
            return items.isEmpty ? nil : (k.rawValue, kindLabel(k), items)
        } + [places.filter { !Self.kinds.contains($0.kind) }].filter { !$0.isEmpty }.map { ("other", t("app.places.kind.poi"), $0) }
    }

    private func grid(_ places: [PlaceUpsert]) -> some View {
        CardGrid(items: places, id: \.id, columns: Self.columns) { PlaceCard(place: $0) }
            .padding(.horizontal, inset)
    }

    private func rows(_ places: [PlaceUpsert]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(places.enumerated()), id: \.element.id) { i, p in
                PlaceRow(place: p)
                if i < places.count - 1 { RowDivider(leading: 76) }
            }
        }
        .odeonCard()
        .padding(.horizontal, inset)
    }
}

/// The block's places on the edition's map, or alone on the theme's background framed
/// to fit when the edition has none; a place opens its screen, anything else the map screen.
/// Places without coordinates are only in the rows under it.
struct PlacesMap: View {
    let places: [PlaceUpsert]
    var height: CGFloat = 260
    @Environment(\.actions) private var actions

    var body: some View {
        if places.contains(where: { $0.latitude != nil && $0.longitude != nil }) {
            InlineMap(mapId: nil, places: places, height: height) { feature in
                if feature?.targetEntity == "place", let id = feature?.targetId {
                    actions.navigate(.place(id))
                } else {
                    actions.navigate(.map(nil, feature?.id))
                }
            }
            .accessibilityIdentifier("places.map")
        }
    }
}

struct PlaceCard: View {
    let place: PlaceUpsert
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions

    var body: some View {
        Button { actions.navigate(.place(place.id)) } label: {
            VStack(alignment: .leading, spacing: 0) {
                MediaImage(mediaId: place.imageId, seed: place.id) {
                    Image(systemName: "mappin.and.ellipse").font(.title).foregroundStyle(.white.opacity(0.9))
                }
                .aspectRatio(4 / 3, contentMode: .fit)
                VStack(alignment: .leading, spacing: 2) {
                    Text(place.name).font(theme.font(.headline)).foregroundStyle(theme.colors.text).lineLimit(2)
                    if let d = place.description, !d.isEmpty {
                        Text(MarkdownText.excerpt(d, limit: 80)).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted).lineLimit(2)
                    }
                }
                .multilineTextAlignment(.leading)
                .padding(10)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
            .odeonCard()
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("place.\(place.id)")
    }
}

struct PlaceRow: View {
    let place: PlaceUpsert
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions

    var body: some View {
        Button { actions.navigate(.place(place.id)) } label: {
            HStack(spacing: 14) {
                MediaImage(mediaId: place.imageId, seed: place.id) {
                    Image(systemName: "mappin").font(.headline).foregroundStyle(.white)
                }
                .frame(width: 48, height: 48)
                .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(place.name).font(theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                    if let d = place.description, !d.isEmpty {
                        Text(MarkdownText.excerpt(d, limit: 90)).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(1)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                Image(systemName: "chevron.forward").font(.footnote.weight(.semibold)).foregroundStyle(theme.colors.muted)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("place.\(place.id)")
    }
}
