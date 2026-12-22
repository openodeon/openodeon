import OpenodeonCore
import SwiftUI

// MARK: lineup@1

/// Participants in the order the query gives them (`sort: rank` puts headliners first).
///
/// - `grid`: pictures with names; a headliner (rank 1) spans the row.
/// - `list`: names as a poster wall, sized by rank.
/// - `directory`: compact rows with a thumbnail.
///
/// `groupByTagKind` puts them under a heading per tag of that kind (the rest under "Other"),
/// `showDays` adds when each one plays: their next performance's day, start and stage, else the
/// festival days of their sessions without a time. `filterByTagKind` (named `filterLabel`),
/// `filterByDay` and `search` help through a long lineup (`FilterControls`); the search ignores
/// case and accents. Past `ScheduleDates.dayChipsMax` days the day filter's options are months.
///
/// Promos of the `lineup` slot run through what the filters and the search leave: before a group
/// when there are groups, else before a row of the directory or a line of the grid (a headliner is
/// a line of its own), and above the poster, which is never split.
struct LineupBlockView: View {
    let block: LineupBlock
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.now) private var now
    @Environment(\.event) private var event
    @Environment(\.promoBoard) private var promoBoard
    /// The picks and the search, kept by the screen.
    private var filterStore = BlockFilters()

    var body: some View {
        let all = content.participants(block.id)
        if !all.isEmpty {
            let p = block.props
            let state = filterStore.state(block.id)
            let filters = Self.filters(p, all: all, content: content, playingDays: content.playingDays, strings: t, labelYear: event.labelYear(at: now))
            let months = filters.first { $0.id == "day" }.map(ActivitiesBlockView.isMonths) ?? false
            let outcome = VisitorFilters.apply(all, filters: filters, state: state.wrappedValue,
                                               values: { Self.values($0, playingDays: content.playingDays, months: months) },
                                               title: p.search == true ? { $0.name } : nil)
            let shown = outcome.kept
            let groups = Self.groups(shown, block: block, content: content, other: t("app.lineup.other"))
            let layout = Self.layout(groups, variant: block.variant, columns: columns)
            let promos = promoBoard?.cardsByUnit(block.id) ?? [:]
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: p.heading)
                if p.search == true { SearchField(placeholder: t("app.lineup.search"), text: state.query) }
                FilterControls(model: outcome.controls, state: state)
                if shown.isEmpty {
                    FilterEmptyState { withAnimation(theme.animation()) { state.wrappedValue = .none } }
                } else if groups.count == 1, groups[0].label.isEmpty {
                    // One list: a promo goes before a unit of it.
                    VStack(alignment: .leading, spacing: theme.spacing(18)) {
                        ForEach(PromoListShape.runs(count: layout.units.count, promos: promos)) { run in
                            if let promo = run.promo { PromoView(card: promo, slot: .lineup) }
                            items(Array(layout.units[run.units].joined()), large: Set(layout.large))
                        }
                    }
                } else {
                    VStack(alignment: .leading, spacing: theme.spacing(18)) {
                        ForEach(Array(groups.enumerated()), id: \.element.key) { i, g in
                            if let promo = promos[i] { PromoView(card: promo, slot: .lineup) }
                            VStack(alignment: .leading, spacing: 8) {
                                if !g.label.isEmpty { GroupHeading(text: g.label).padding(.horizontal, inset + 4) }
                                items(g.items, large: [])
                            }
                        }
                    }
                }
            }
            .promoList(block.id, layout.shape)
        }
    }

    private var columns: Int { typeSize.isAccessibilitySize ? 1 : 2 }

    /// The variant's view of `items`; in a grid, `large` are the headliners standing out.
    @ViewBuilder private func items(_ items: [ParticipantUpsert], large: Set<String>) -> some View {
        switch block.variant {
        case "list": poster(items)
        case "directory": directory(items)
        default: grid(items, large: large.isEmpty ? nil : large)
        }
    }

    /// The units a promo goes before, and the headliners that stand out of the grid. Groups under
    /// headings are a unit each. Without them a row of the directory is one, the poster is one,
    /// and in the grid each headliner and each line of `columns` cards.
    static func layout(_ groups: [(key: String, label: String, items: [ParticipantUpsert])], variant: String?, columns: Int) -> (units: [[ParticipantUpsert]], large: [String], shape: PromoListShape) {
        if groups.count != 1 || !groups[0].label.isEmpty {
            return (groups.map(\.items), [], PromoListShape(slot: .lineup, units: groups.map(\.items.count)))
        }
        let items = groups[0].items
        // The poster wall reads as one: a promo goes above it, never inside.
        if variant == "list" { return ([items], [], PromoListShape(slot: .lineup, units: [items.count])) }
        if variant == "directory" { return (items.map { [$0] }, [], .rows(.lineup, items.count)) }
        let (headliners, rest) = gridSplit(items, columns: columns)
        let lines = stride(from: 0, to: rest.count, by: columns).map { Array(rest[$0..<min($0 + columns, rest.count)]) }
        let units = headliners.map { [$0] } + lines
        return (units, headliners.map(\.id), PromoListShape(slot: .lineup, units: units.map(\.count)))
    }

    /// The headliners (rank 1) that take the whole width ahead of the rest, and the rest. When
    /// everyone is a headliner, or there is one column, nobody stands out.
    static func gridSplit(_ items: [ParticipantUpsert], columns: Int) -> (headliners: [ParticipantUpsert], rest: [ParticipantUpsert]) {
        let top = items.filter { $0.rank == 1 }
        guard columns > 1, top.count < items.count else { return ([], items) }
        return (top, items.filter { $0.rank != 1 })
    }

    /// The filters the block offers: by its tag kind (`filterLabel`, else the kind read as words),
    /// then by day (by month past `ScheduleDates.dayChipsMax` days), with the options the
    /// participants hold.
    static func filters(_ p: LineupProps, all: [ParticipantUpsert], content: ResolvedContent, playingDays: [String: [String]], strings t: Strings, labelYear: Int?) -> [VisitorFilter] {
        var out: [VisitorFilter] = []
        if let kind = p.filterByTagKind {
            let held = Set(all.flatMap { $0.tagIds ?? [] })
            out.append(VisitorFilter(id: "tag", name: p.filterLabel.flatMap { $0.isEmpty ? nil : $0 } ?? tagKindLabel(kind: kind),
                                     options: content.tags(ofKind: kind).filter { held.contains($0.id) }.map { .init(value: $0.id, label: $0.name) }))
        }
        if p.filterByDay == true {
            let days = Array(Set(all.flatMap { playingDays[$0.id] ?? [] })).sorted()
            out.append(VisitorFilter(id: "day", name: t("app.filter.day"), options: ScheduleDates.dayOptions(days, locale: t.locale, labelYear: labelYear)))
        }
        return out
    }

    /// What a participant holds for each filter: their tags, and the festival days they play (their
    /// months where the options are months).
    static func values(_ p: ParticipantUpsert, playingDays: [String: [String]], months: Bool) -> [String: [String]] {
        let days = playingDays[p.id] ?? []
        return ["tag": p.tagIds ?? [], "day": months ? days.map(ScheduleDates.month) : days]
    }

    /// The participants whose name holds `query`, without case or accents, in their order.
    static func search(_ all: [ParticipantUpsert], query: String) -> [ParticipantUpsert] {
        VisitorFilters.apply(all, filters: [], state: FilterState(query: query), values: { _ in [:] }, title: { $0.name }).kept
    }

    /// Under a heading per tag of `groupByTagKind`, the rest under `other`; one group without a
    /// label when the block does not group or nobody has such a tag.
    static func groups(_ items: [ParticipantUpsert], block: LineupBlock, content: ResolvedContent, other: String) -> [(key: String, label: String, items: [ParticipantUpsert])] {
        guard let kind = block.props.groupByTagKind else { return [("", "", items)] }
        let tags = content.tags(ofKind: kind)
        let ids = Set(tags.map(\.id))
        var byTag: [String: [ParticipantUpsert]] = [:]
        for p in items {
            let first = p.tagIds?.first { ids.contains($0) } ?? ""
            byTag[first, default: []].append(p)
        }
        if Array(byTag.keys) == [""] { return [("", "", items)] }
        return tags.compactMap { tag in byTag[tag.id].map { (tag.id, tag.name, $0) } }
            + (byTag[""].map { [("", other, $0)] } ?? [])
    }

    private func subtitle(_ p: ParticipantUpsert) -> String {
        guard block.props.showDays == true else { return "" }
        if let next = content.nextPerformance(of: p.id, at: now) {
            return next.label(content: content, timeZone: timeZone, locale: t.locale)
        }
        return (content.playingDays[p.id] ?? []).map { EventTime.shortDayLabel($0, locale: t.locale) }.joined(separator: " · ")
    }

    /// `large`: the headliners among `items`, which take the whole width ahead of the rest; nil
    /// works them out.
    private func grid(_ items: [ParticipantUpsert], large: Set<String>?) -> some View {
        let columns = self.columns
        let split = large.map { l in (items.filter { l.contains($0.id) }, items.filter { !l.contains($0.id) }) } ?? Self.gridSplit(items, columns: columns)
        return VStack(spacing: 16) {
            ForEach(split.0, id: \.id) { ParticipantCard(participant: $0, subtitle: subtitle($0), large: true) }
            if !split.1.isEmpty {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .top), count: columns), spacing: 16) {
                    ForEach(split.1, id: \.id) { ParticipantCard(participant: $0, subtitle: subtitle($0)) }
                }
            }
        }
        .padding(.horizontal, inset)
    }

    private func directory(_ items: [ParticipantUpsert]) -> some View {
        LazyVStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, p in
                ParticipantRow(participant: p, subtitle: subtitle(p))
                if i < items.count - 1 { RowDivider(leading: 76) }
            }
        }
        .odeonCard()
        .padding(.horizontal, inset)
    }

    /// Names as a festival poster: headliners largest.
    private func poster(_ items: [ParticipantUpsert]) -> some View {
        PosterLayout(spacing: 8, lineSpacing: 6) {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, p in
                // A dot before every name but the first; the layout leaves out the one a line starts with.
                if i > 0 {
                    Text(verbatim: "·").font(theme.font(.title3, .bold)).foregroundStyle(theme.colors.muted.opacity(0.6))
                        .layoutValue(key: PosterSeparator.self, value: true)
                        .accessibilityHidden(true)
                }
                PosterName(participant: p, subtitle: subtitle(p))
            }
        }
        .padding(.horizontal, inset)
        .frame(maxWidth: .infinity, alignment: .leading)
        // A separator a line does not show is placed out of sight.
        .clipped()
    }
}

extension Performance {
    /// `Sun 15 · 9:15 PM · Vino Stage`: the stage last, so a short line cuts it first.
    func label(content: ResolvedContent, timeZone: TimeZone, locale: Locale) -> String {
        [EventTime.shortDayLabel(day, locale: locale), EventTime.time(start, timeZone: timeZone, locale: locale), placeId.flatMap { content.places[$0]?.name }]
            .compactMap { $0 }
            .joined(separator: " · ")
    }
}

private struct PosterSeparator: LayoutValueKey {
    static let defaultValue = false
}

/// Lays names out in lines, wrapping like text, with a separator between two names of a line.
private struct PosterLayout: Layout {
    /// Between a name and a separator.
    var spacing: CGFloat
    var lineSpacing: CGFloat

    /// Where each subview goes, from the layout's origin; nil for a separator no line shows.
    private func frames(width: CGFloat, subviews: Subviews) -> (frames: [CGRect?], height: CGFloat) {
        let sizes = subviews.map { $0.sizeThatFits(ProposedViewSize(width: width, height: nil)) }
        var lines: [[Int]] = [[]]
        var x: CGFloat = 0
        var pending: Int?
        for i in subviews.indices {
            if subviews[i][PosterSeparator.self] { pending = i; continue }
            let lead = lines[lines.count - 1].isEmpty ? 0 : spacing + (pending.map { sizes[$0].width + spacing } ?? 0)
            if !lines[lines.count - 1].isEmpty, x + lead + sizes[i].width > width {
                lines.append([i])
                x = sizes[i].width
            } else {
                if !lines[lines.count - 1].isEmpty, let pending { lines[lines.count - 1].append(pending) }
                lines[lines.count - 1].append(i)
                x += lead + sizes[i].width
            }
            pending = nil
        }
        var frames = [CGRect?](repeating: nil, count: subviews.count)
        var y: CGFloat = 0
        for line in lines where !line.isEmpty {
            let height = line.map { sizes[$0].height }.max() ?? 0
            var x: CGFloat = 0
            for i in line {
                frames[i] = CGRect(origin: CGPoint(x: x, y: y + (height - sizes[i].height) / 2), size: sizes[i])
                x += sizes[i].width + spacing
            }
            y += height + lineSpacing
        }
        return (frames, max(0, y - lineSpacing))
    }

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let placed = frames(width: proposal.width ?? .infinity, subviews: subviews)
        let widest = placed.frames.compactMap { $0?.maxX }.max() ?? 0
        return CGSize(width: proposal.width ?? widest, height: placed.height)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let placed = frames(width: bounds.width, subviews: subviews).frames
        for i in subviews.indices {
            if let f = placed[i] {
                subviews[i].place(at: CGPoint(x: bounds.minX + f.minX, y: bounds.minY + f.minY), proposal: ProposedViewSize(f.size))
            } else {
                subviews[i].place(at: CGPoint(x: bounds.minX - 10_000, y: bounds.minY), proposal: .zero)
            }
        }
    }
}

private struct PosterName: View {
    let participant: ParticipantUpsert
    let subtitle: String
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions

    var body: some View {
        let rank = participant.rank ?? 3
        Button { actions.navigate(.participant(participant.id)) } label: {
            Text(participant.name)
                .font(rank <= 1 ? theme.font(.title, .heavy) : rank == 2 ? theme.font(.title3, .bold) : theme.font(.headline, .semibold))
                .foregroundStyle(rank <= 1 ? theme.colors.primaryText : theme.colors.text)
                .multilineTextAlignment(.leading)
                .padding(.vertical, 2)
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(subtitle.isEmpty ? participant.name : "\(participant.name), \(subtitle)")
        .favoriteAccessibilityAction(FavoriteKey.participant(participant.id))
        .accessibilityIdentifier("participant.\(participant.id)")
    }
}

/// A participant as a card with their picture.
struct ParticipantCard: View {
    let participant: ParticipantUpsert
    var subtitle = ""
    var large = false
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button { actions.navigate(.participant(participant.id)) } label: {
            VStack(alignment: .leading, spacing: 8) {
                MediaImage(mediaId: participant.imageId, seed: participant.id) {
                    Text(initials(participant.name)).font(theme.font(size: large ? 48 : 32, weight: .bold, design: .rounded, .display)).foregroundStyle(.white.opacity(0.95))
                }
                .aspectRatio(large ? 16 / 10 : 1, contentMode: .fit)
                .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
                .overlay(alignment: .topTrailing) { FavoriteButton(itemId: FavoriteKey.participant(participant.id), onImage: true).padding(2) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(participant.name).font(large ? theme.font(.title3, .bold) : theme.font(.headline)).foregroundStyle(theme.colors.text)
                        .lineLimit(typeSize.isAccessibilitySize ? 3 : 2)
                    if !subtitle.isEmpty { Text(subtitle).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(1) }
                }
                .multilineTextAlignment(.leading)
                .padding(.horizontal, 2)
            }
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(subtitle.isEmpty ? participant.name : "\(participant.name), \(subtitle)")
        .accessibilityAddTraits(.isButton)
        .favoriteAccessibilityAction(FavoriteKey.participant(participant.id))
        .accessibilityIdentifier("participant.\(participant.id)")
    }
}

/// A participant as a row: thumbnail, name, subtitle, favorite.
struct ParticipantRow: View {
    let participant: ParticipantUpsert
    var subtitle = ""
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button { actions.navigate(.participant(participant.id)) } label: {
            HStack(spacing: 14) {
                MediaImage(mediaId: participant.imageId, seed: participant.id) {
                    Text(initials(participant.name)).font(theme.font(.headline, .bold)).foregroundStyle(.white)
                }
                .frame(width: 48, height: 48)
                .clipShape(.circle)
                VStack(alignment: .leading, spacing: 2) {
                    Text(participant.name).font(theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                        .lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                    if !subtitle.isEmpty {
                        Text(subtitle).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                FavoriteButton(itemId: FavoriteKey.participant(participant.id))
            }
            .padding(.leading, 14)
            .padding(.trailing, 4)
            .padding(.vertical, 8)
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(subtitle.isEmpty ? participant.name : "\(participant.name), \(subtitle)")
        .accessibilityAddTraits(.isButton)
        .favoriteAccessibilityAction(FavoriteKey.participant(participant.id))
        .accessibilityIdentifier("participant.\(participant.id)")
    }
}
