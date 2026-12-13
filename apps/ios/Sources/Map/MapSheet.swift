import OpenodeonCore
import SwiftUI

enum MapSheetDetent: CaseIterable, Equatable {
    case collapsed, half, large
}

/// The map screen's sheet, drawn by the screen itself so the tab bar stays reachable: a grabber
/// and the search field always show; chips and the list (or the chosen item) below. Dragging the
/// top part moves it between three heights.
struct MapSheet: View {
    let content: MapContent
    @Binding var selected: String?
    @Binding var detent: MapSheetDetent
    /// The height the sheet takes now, for the map's insets.
    @Binding var height: CGFloat
    /// The height of the screen's safe area.
    let available: CGFloat
    var onPick: (String?) -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.reader) private var reader
    @State private var query = ""
    @State private var chip: String?
    @State private var matches: Set<String>?
    @State private var drag: CGFloat = 0
    @FocusState private var searching: Bool

    var body: some View {
        let entry = content.entry(selected)
        let target = detentHeight(detent)
        let shown = max(collapsedHeight, min(available, target - drag))
        VStack(spacing: 0) {
            grabber
            Group {
                if let selected, let item = content.item(selected) {
                    MapItemCard(item: item, entry: entry, content: content, onClose: { onPick(nil) })
                        .id(selected)
                        .transition(.opacity)
                } else {
                    browse
                }
            }
            .frame(maxHeight: .infinity, alignment: .top)
        }
        .frame(height: shown, alignment: .top)
        .frame(maxWidth: .infinity)
        // The surface runs to the screen's bottom edge, under the floating tab bar; the content stays above it.
        .background {
            UnevenRoundedRectangle(topLeadingRadius: 22, topTrailingRadius: 22, style: .continuous)
                .fill(theme.colors.surface)
                .ignoresSafeArea(edges: .bottom)
        }
        .shadow(color: .black.opacity(0.18), radius: 16, y: -2)
        .onChange(of: shown, initial: true) { _, h in height = h }
        .onChange(of: searching) { _, on in if on { set(.large) } }
        .onChange(of: detent) { _, d in if d == .collapsed { searching = false } }
        .onChange(of: selected) { _, id in if id != nil { searching = false } }
        .task(id: query) {
            let text = query
            guard !text.trimmingCharacters(in: .whitespaces).isEmpty else { matches = nil; return }
            try? await Task.sleep(for: .milliseconds(120))
            guard !Task.isCancelled, let reader else { return }
            let hits = await reader.read { store, locale in MapBrowse.search(text, store: store, locale: locale).map { [$0.collection, $0.id] } } ?? []
            guard !Task.isCancelled else { return }
            matches = MapBrowse.matches(hits.map { ($0[0], $0[1]) }, entries: content.entries)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("map.sheet")
    }

    // MARK: Heights

    private var hasChips: Bool { chipTags.count > 1 }
    private var collapsedHeight: CGFloat { (hasChips && selected == nil ? 132 : 88) }

    private func detentHeight(_ d: MapSheetDetent) -> CGFloat {
        switch d {
        case .collapsed: collapsedHeight
        case .half: max(collapsedHeight, (available * 0.48).rounded())
        case .large: available - 8
        }
    }

    private func set(_ d: MapSheetDetent) {
        withAnimation(theme.animation(.snappy(duration: 0.3))) { detent = d }
    }

    /// The handle: drag to resize. VoiceOver opens the sheet at half height instead (MapScreen),
    /// so the list is reachable without it.
    private var grabber: some View {
        Capsule()
            .fill(theme.colors.muted.opacity(0.4))
            .frame(width: 38, height: 5)
            .frame(maxWidth: .infinity, minHeight: 20)
            .contentShape(.rect)
            .gesture(resize)
            .accessibilityHidden(true)
    }

    private var resize: some Gesture {
        DragGesture(minimumDistance: 4, coordinateSpace: .global)
            .onChanged { drag = $0.translation.height }
            .onEnded { v in
                let end = detentHeight(detent) - v.predictedEndTranslation.height
                let nearest = MapSheetDetent.allCases.min { abs(detentHeight($0) - end) < abs(detentHeight($1) - end) } ?? detent
                withAnimation(theme.animation(.snappy(duration: 0.3))) {
                    drag = 0
                    detent = nearest
                }
            }
    }

    // MARK: Browse

    private var chipKind: String? { MapBrowse.chipKind(content.entries, tags: contentTags, tagOrder: tagOrder) }
    private var chipTags: [TagUpsert] { MapBrowse.chips(content.entries, kind: chipKind, tags: contentTags, tagOrder: tagOrder) }
    @Environment(\.content) private var resolved
    private var contentTags: [String: TagUpsert] { resolved.tags }
    private var tagOrder: [String] { resolved.tagOrder }

    private var browse: some View {
        let rows = MapBrowse.filter(content.entries, tagId: chip, matches: matches)
        let kind = chipKind
        return VStack(spacing: 10) {
            VStack(spacing: 10) {
                searchField
                if hasChips {
                    FilterChips(options: chipTags.map { .init(value: $0.id, label: $0.name) }, picked: $chip,
                                accessibilityLabel: t("app.filter.tags"), allLabel: t("app.map.all"))
                        .environment(\.blockInset, 16)
                }
            }
            .contentShape(.rect)
            .gesture(resize)
            ScrollView {
                LazyVStack(spacing: 0) {
                    ForEach(rows) { e in
                        MapEntryRow(entry: e, subtitle: subtitle(e, kind: kind)) { onPick(e.id) }
                        RowDivider(leading: 64)
                    }
                    if rows.isEmpty && (matches != nil || chip != nil) {
                        Text(t("app.filter.noMatch")).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(16)
                    }
                }
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.immediately)
            .scrollIndicators(.hidden)
            .opacity(detent == .collapsed ? 0 : 1)
            .accessibilityHidden(detent == .collapsed)
        }
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(theme.colors.muted).accessibilityHidden(true)
            TextField(t("app.map.search"), text: $query)
                .focused($searching)
                .submitLabel(.search)
                .autocorrectionDisabled()
                .foregroundStyle(theme.colors.text)
                .accessibilityIdentifier("map.search")
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(theme.colors.muted) }
                    .buttonStyle(.plain)
                    .accessibilityLabel(t("app.search.clear"))
                    .accessibilityIdentifier("search.clear")
            }
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
        .background(theme.colors.subtleFill, in: .capsule)
        .padding(.horizontal, 16)
    }

    /// A row's second line: the place's tag of the chips' kind, else its first tag.
    private func subtitle(_ e: MapEntry, kind: String?) -> String? {
        MapBrowse.subtitle(e, kind: kind, tags: contentTags)
    }
}

/// One feature in the sheet's list: its map icon, name and kind or tag.
struct MapEntryRow: View {
    let entry: MapEntry
    var subtitle: String?
    var action: () -> Void
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        Button(action: action) {
            HStack(spacing: 14) {
                MapIconBadge(item: entry.summary, size: 34)
                VStack(alignment: .leading, spacing: 2) {
                    Text(entry.name).font(theme.font(.body, .semibold)).foregroundStyle(theme.colors.text).lineLimit(1)
                    if let subtitle { Text(subtitle).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(1) }
                }
                Spacer(minLength: 8)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .contentShape(.rect)
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("map.row.\(entry.id)")
    }
}

/// A feature's icon as the map draws it: a disc in its colour with the glyph in the theme's
/// on-colour, or its uploaded picture; a path is a line.
struct MapIconBadge: View {
    let item: MapFeatureSummary
    var size: CGFloat = 34
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        let fill = item.color.flatMap(Color.init(hex:)) ?? theme.colors.primary
        Group {
            if let media = item.iconMediaId {
                MediaImage(mediaId: media, seed: item.id).clipShape(.circle)
            } else {
                ZStack {
                    Circle().fill(fill)
                    Image(systemName: Self.symbol(item))
                        .font(.system(size: size * 0.45, weight: .semibold))
                        .foregroundStyle(item.color.flatMap { ThemeEngine.colorScheme(background: $0) == .dark ? Color.white : Color.black } ?? theme.colors.onPrimary)
                }
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    /// The SF Symbol closest to each `MapIcon` of the sprite.
    static func symbol(_ item: MapFeatureSummary) -> String {
        if item.shape == .line && item.icon == nil { return "point.topleft.down.to.point.bottomright.curvepath" }
        switch item.icon ?? (item.shape == .area ? "venue" : "pin") {
        case "venue": return "building.2"
        case "stage": return "music.mic"
        case "room": return "door.left.hand.open"
        case "pitch": return "sportscourt"
        case "booth": return "storefront"
        case "info": return "info"
        case "entrance": return "arrow.right.to.line"
        case "exit": return "arrow.left.to.line"
        case "tickets": return "ticket"
        case "bar": return "wineglass"
        case "food": return "fork.knife"
        case "water": return "drop"
        case "toilets": return "toilet"
        case "firstAid": return "cross"
        case "accessibility": return "figure.roll"
        case "lockers": return "lock"
        case "charging": return "bolt"
        case "atm": return "banknote"
        case "merch": return "tshirt"
        case "parking": return "parkingsign"
        case "camping": return "tent"
        case "transport": return "bus"
        default: return "mappin"
        }
    }
}
