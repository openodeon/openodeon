import SwiftUI

/// A list's filters (CONTRACT.md, "Visitor filters"): toggle chips for one short filter, else a bar
/// of one control per filter, each opening its options in a sheet; then, while a pick or the search
/// narrows the list, how many items are kept and "Clear all". Under the block's search field, over
/// its results.
struct FilterControls: View {
    let model: FilterControlsModel
    @Binding var state: FilterState
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        if model.layout != nil || model.narrowed {
            VStack(alignment: .leading, spacing: 4) {
                switch model.layout {
                case .chips: FilterToggleChips(filter: model.filters[0], state: $state)
                case .bar: FilterBar(model: model, state: $state)
                case nil: EmptyView()
                }
                // Nothing kept: the list's empty state says so instead.
                if model.narrowed && model.kept > 0 {
                    FilterStatusLine(kept: model.kept) { clearAll() }
                }
            }
            .onChange(of: state.picks) { announce() }
        }
    }

    /// What a change of the picks announces: how many items are kept, or that none is. Typing in
    /// the search announces nothing.
    private func announce() {
        AccessibilityNotification.Announcement(model.kept > 0 ? t.plural("app.filter.results", model.kept) : t("app.filter.empty")).post()
    }

    private func clearAll() {
        withAnimation(theme.animation()) { state = .none }
    }
}

extension FilterState {
    /// `value` picked in the filter `key` or not.
    mutating func toggle(_ value: String, in key: String) {
        var pick = picks[key] ?? []
        if pick.contains(value) { pick.remove(value) } else { pick.insert(value) }
        picks[key] = pick.isEmpty ? nil : pick
    }
}

// MARK: Chips

/// A block's only filter, short: a chip per option, each a toggle (filled with a checkmark when
/// picked). No chip clears the pick: unpicking does.
struct FilterToggleChips: View {
    let filter: VisitorFilter
    @Binding var state: FilterState
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset

    var body: some View {
        let pick = state.picks[filter.id] ?? []
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(filter.options, id: \.self) { option in
                    let on = pick.contains(option.value)
                    Button {
                        withAnimation(theme.animation()) { state.toggle(option.value, in: filter.id) }
                    } label: {
                        HStack(spacing: 5) {
                            if on { Image(systemName: "checkmark").font(.caption.weight(.bold)).accessibilityHidden(true) }
                            Text(option.label).lineLimit(1)
                        }
                        .font(theme.font(.subheadline, .semibold))
                        .padding(.horizontal, 14)
                        .padding(.vertical, 8)
                        .frame(minHeight: 36)
                        .foregroundStyle(on ? theme.colors.onPrimary : theme.colors.text)
                        .background(on ? theme.colors.primary : theme.colors.subtleFill, in: Capsule(style: .circular))
                        .overlay(Capsule(style: .circular).strokeBorder(on ? .clear : theme.colors.border, lineWidth: 1))
                        // The touch target is 44 points high, the chip 36.
                        .padding(.vertical, 4)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                    .accessibilityIdentifier("filter.\(filter.id).\(option.value)")
                }
            }
            .padding(.horizontal, inset)
        }
        .scrollClipDisabled()
        .flatScrollEdge()
        .sensoryFeedback(.selection, trigger: pick)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(filter.name)
    }
}

// MARK: Bar

/// One control per filter in a row that scrolls sideways: the filter's name, the option picked or
/// the name and how many are, highlighted with a pick, and a chevron. Each opens its options.
struct FilterBar: View {
    let model: FilterControlsModel
    @Binding var state: FilterState
    @State private var open: OpenFilter?
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.content) private var content
    @Environment(\.locale) private var locale

    private struct OpenFilter: Identifiable {
        var id: String
    }

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(model.filters) { filter in
                        FilterBarButton(filter: filter, pick: model.picks[filter.id] ?? []) {
                            open = OpenFilter(id: filter.id)
                        }
                        .id(filter.id)
                    }
                }
                .padding(.horizontal, inset)
            }
            // A control cut by the screen's edge comes whole into view once its sheet closes, so
            // its pick shows.
            .onChange(of: open?.id) { closed, now in
                if now == nil, let closed { withAnimation(theme.animation()) { proxy.scrollTo(closed) } }
            }
        }
        .scrollClipDisabled()
        .flatScrollEdge()
        .sheet(item: $open) { opened in
            if let filter = model.filters.first(where: { $0.id == opened.id }) {
                FilterSheet(filter: filter, counts: model.counts[filter.id] ?? [:], kept: model.kept, dimsEmpty: model.dimsEmpty, state: $state)
                    .environment(\.odeonTheme, theme)
                    .environment(\.strings, t)
                    .environment(\.locale, locale)
                    .environment(\.content, content)
            }
        }
    }
}

/// A filter's control in the bar.
struct FilterBarButton: View {
    let filter: VisitorFilter
    let pick: Set<String>
    let action: () -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        let picked = filter.options.filter { pick.contains($0.value) }
        let on = !picked.isEmpty
        Button(action: action) {
            HStack(spacing: 6) {
                Text(picked.count == 1 ? picked[0].label : filter.name).lineLimit(1)
                if picked.count > 1 {
                    Text(verbatim: "\(picked.count)")
                        .font(theme.font(.caption, .bold))
                        .monospacedDigit()
                        .foregroundStyle(theme.colors.onPrimary)
                        .padding(.horizontal, 6)
                        .frame(minWidth: 20, minHeight: 20)
                        .background(theme.colors.primary, in: Capsule(style: .circular))
                }
                Image(systemName: "chevron.down")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(on ? theme.colors.primaryText : theme.colors.muted)
            }
            .font(theme.font(.subheadline, .semibold))
            .foregroundStyle(on ? theme.colors.primaryText : theme.colors.text)
            .padding(.leading, 14)
            .padding(.trailing, 11)
            .padding(.vertical, 8)
            .frame(minHeight: 36)
            .background(on ? theme.colors.primary.opacity(0.12) : theme.colors.subtleFill, in: Capsule(style: .circular))
            .overlay(Capsule(style: .circular).strokeBorder(on ? theme.colors.primary.opacity(0.55) : theme.colors.border, lineWidth: 1))
            // The touch target is 44 points high, the pill 36.
            .padding(.vertical, 4)
            .contentShape(.rect)
        }
        .buttonStyle(PressableStyle())
        .accessibilityLabel(filter.name)
        .accessibilityValue(picked.count == 1 ? picked[0].label : picked.isEmpty ? "" : t.plural("app.filter.selected", picked.count))
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier("filter.\(filter.id)")
    }
}

/// A filter's options in a sheet: a row per option with how many items it would keep and a
/// checkmark when picked, an option that would keep none dimmed, a search over more than
/// `VisitorFilters.optionSearchMin` options, "Clear" in the bar and "Show N results", which
/// closes it. A pick applies at once.
struct FilterSheet: View {
    let filter: VisitorFilter
    let counts: [String: Int]
    let kept: Int
    /// An option that would keep nothing is dimmed and cannot be picked (`FilterControlsModel`).
    var dimsEmpty = true
    @Binding var state: FilterState
    /// The options' search, set by golden tests.
    @State var query = ""
    @Environment(\.dismiss) private var dismiss
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        let pick = state.picks[filter.id] ?? []
        let searchable = filter.options.count > VisitorFilters.optionSearchMin
        let needle = VisitorFilters.fold(query.trimmingCharacters(in: .whitespaces))
        let shown = needle.isEmpty ? filter.options : filter.options.filter { VisitorFilters.fold($0.label).contains(needle) }
        NavigationStack {
            List {
                ForEach(shown, id: \.self) { option in
                    row(option, on: pick.contains(option.value), count: counts[option.value] ?? 0)
                        .listRowBackground(theme.colors.surface)
                        .listRowInsets(EdgeInsets(top: 0, leading: 20, bottom: 0, trailing: 20))
                        .listRowSeparatorTint(theme.colors.border)
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(theme.colors.surface)
            .modifier(OptionSearch(on: searchable, query: $query, prompt: t("app.filter.search")))
            .navigationTitle(filter.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(theme.colors.surface, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(t("app.filter.clear")) {
                        withAnimation(theme.animation()) { state.picks[filter.id] = nil }
                    }
                    .disabled(pick.isEmpty)
                    .accessibilityIdentifier("filter.clear")
                    .barItemFont()
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                Button { dismiss() } label: {
                    Text(t.plural("app.filter.show", kept))
                        .font(theme.font(.body, .semibold))
                        .frame(maxWidth: .infinity)
                }
                .primaryProminentButton()
                .controlSize(.large)
                .buttonBorderShape(.roundedRectangle(radius: theme.smallRadius))
                .padding(.horizontal, 16)
                .padding(.top, 10)
                .padding(.bottom, 8)
                .frame(maxWidth: .infinity)
                .background(theme.colors.surface)
                .overlay(alignment: .top) { Rectangle().fill(theme.colors.border.opacity(0.8)).frame(height: 1) }
                .accessibilityIdentifier("filter.show")
            }
        }
        .tint(theme.colors.primaryText)
        .sensoryFeedback(.selection, trigger: pick)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("filter.sheet.\(filter.id)")
    }

    private func row(_ option: FilterOption, on: Bool, count: Int) -> some View {
        let off = dimsEmpty && count == 0 && !on
        return Button {
            withAnimation(theme.animation()) { state.toggle(option.value, in: filter.id) }
        } label: {
            HStack(spacing: 12) {
                Text(option.label)
                    .font(theme.font(.body))
                    .foregroundStyle(theme.colors.text)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Text(verbatim: "\(count)")
                    .font(theme.font(.subheadline))
                    .monospacedDigit()
                    .foregroundStyle(theme.colors.muted)
                Image(systemName: "checkmark")
                    .font(.body.weight(.semibold))
                    .foregroundStyle(theme.colors.primaryIcon)
                    .opacity(on ? 1 : 0)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, 11)
            .frame(minHeight: 44)
            .contentShape(.rect)
            .opacity(off ? 0.4 : 1)
        }
        .buttonStyle(.plain)
        .disabled(off)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(option.label)
        .accessibilityValue(t.plural("app.filter.results", count))
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("filter.option.\(option.value)")
    }
}

/// The options' search field, over a long list only.
private struct OptionSearch: ViewModifier {
    let on: Bool
    @Binding var query: String
    let prompt: String

    func body(content: Content) -> some View {
        if on {
            content.searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: prompt)
        } else {
            content
        }
    }
}

// MARK: Status and empty

/// "42 results" and "Clear all", while a pick or the search narrows the list and something is
/// kept. `FilterControls` announces the count when a pick changes it.
struct FilterStatusLine: View {
    let kept: Int
    let clearAll: () -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t

    var body: some View {
        let count = t.plural("app.filter.results", kept)
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(count)
                .font(theme.font(.subheadline))
                .foregroundStyle(theme.colors.muted)
                .contentTransition(.numericText())
            Spacer(minLength: 8)
            Button(t("app.filter.clearAll"), action: clearAll)
                .font(theme.font(.subheadline, .semibold))
                .foregroundStyle(theme.colors.primaryText)
                .frame(minHeight: 44)
                .contentShape(.rect)
                .accessibilityIdentifier("filter.clearAll")
        }
        .padding(.leading, inset + 4)
        .padding(.trailing, inset)
        .accessibilityElement(children: .contain)
    }
}

/// What a list shows when its filters and search keep nothing: why, and "Clear all".
struct FilterEmptyState: View {
    let clearAll: () -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t

    var body: some View {
        VStack(spacing: 6) {
            Text(t("app.filter.empty"))
                .font(theme.font(.subheadline))
                .foregroundStyle(theme.colors.muted)
            Button(t("app.filter.clearAll"), action: clearAll)
                .font(theme.font(.subheadline, .semibold))
                .foregroundStyle(theme.colors.primaryText)
                .frame(minHeight: 44)
                .contentShape(.rect)
                .accessibilityIdentifier("filter.empty.clearAll")
        }
        .multilineTextAlignment(.center)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 24)
        .padding(.horizontal, inset + 8)
    }
}
