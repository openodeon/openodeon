import OpenodeonCore
import SwiftUI
import UIKit

/// The chosen feature in the map's sheet: its picture, name, the line under it (a place's tags,
/// a custom item's subtitle), a few lines of its description (a place's, or a custom item's
/// text), what is on now and next at a place, the heart, directions, share, and its own screen.
struct MapItemCard: View {
    let item: MapFeatureSummary
    let entry: MapEntry?
    let content: MapContent
    var onClose: () -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions
    @Environment(\.reader) private var reader
    @Environment(\.contentRevision) private var revision
    @Environment(\.favorites) private var favorites
    @Environment(\.content) private var resolved
    @State private var now: SessionUpsert?
    @State private var next: SessionUpsert?

    private var place: PlaceUpsert? { entry?.place }
    /// A custom item's presentation.
    private var custom: CollectionItemPresentation? { entry?.item?.presentation }
    private var name: String { item.name ?? entry?.name ?? "" }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                header
                if let id = place?.imageId ?? custom?.imageId {
                    MediaImage(mediaId: id, seed: item.id)
                        .frame(height: 150)
                        .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
                        .opensPicture(id)
                        .padding(.horizontal, 16)
                }
                if let text = description, !text.isEmpty {
                    Text(text).font(theme.font(.subheadline)).foregroundStyle(theme.colors.text.opacity(0.85))
                        .lineLimit(4)
                        .padding(.horizontal, 16)
                }
                actionsRow
                if now != nil || next != nil {
                    VStack(alignment: .leading, spacing: 0) {
                        if let now { sessionRow(t("app.map.now"), now) }
                        if now != nil && next != nil { RowDivider() }
                        if let next { sessionRow(t("app.map.next"), next) }
                    }
                    .odeonCard()
                    .padding(.horizontal, 16)
                }
            }
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        .environment(\.content, resolved.merging(media: content.media).with(places: place))
        .task(id: "\(item.id)/\(revision)") { await loadSessions() }
        .accessibilityIdentifier("map.item")
    }

    private var description: String? {
        if let d = place?.description { return MarkdownText.excerpt(d, limit: 220) }
        return custom?.text.map(CollectionFormat.excerpt)
    }

    /// The icon, name and kind; for a place or a custom item, the way to its screen.
    private var header: some View {
        HStack(alignment: .center, spacing: 12) {
            Button {
                if let route = entry?.route { actions.navigate(route) }
            } label: {
                HStack(spacing: 12) {
                    MapIconBadge(item: item, size: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(name).font(theme.font(.title3, .bold)).foregroundStyle(theme.colors.text)
                            .multilineTextAlignment(.leading)
                            .accessibilityAddTraits(.isHeader)
                        let tags = (place?.tagIds ?? []).compactMap { resolved.tags[$0]?.name }.prefix(2)
                        if !tags.isEmpty {
                            Text(tags.joined(separator: " · ")).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(1)
                        } else if let subtitle = custom?.subtitle {
                            Text(subtitle).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(2)
                        }
                    }
                    if entry?.route != nil {
                        Image(systemName: "chevron.forward").font(.footnote.weight(.bold)).foregroundStyle(theme.colors.muted)
                            .accessibilityHidden(true)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .disabled(entry?.route == nil)
            .accessibilityIdentifier("map.item.open")
            Button(action: onClose) {
                Image(systemName: "xmark")
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(theme.colors.muted)
                    .frame(width: 30, height: 30)
                    .background(theme.colors.subtleFill, in: .circle)
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(t("app.map.close"))
            .accessibilityIdentifier("map.item.close")
        }
        .padding(.leading, 16)
        .padding(.trailing, 6)
    }

    private var actionsRow: some View {
        HStack(spacing: 10) {
            if let c = item.center {
                directions(latitude: c.latitude, longitude: c.longitude)
            }
            if let url = MapLink.url(scheme: AppModel.urlScheme, web: resolved.shareLinks, mapId: content.mapId, feature: item.id) {
                ShareLink(item: url, subject: Text(name), message: Text(name)) {
                    pill(t("app.map.share"), "square.and.arrow.up")
                }
                .buttonStyle(PressableStyle())
            }
            if let place, let favorites {
                let key = FavoriteKey.place(place.id)
                let on = favorites.contains(key)
                Button { favorites.toggle(key) } label: {
                    Image(systemName: on ? "heart.fill" : "heart")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(on ? theme.colors.onPrimary : theme.colors.primaryText)
                        .frame(width: 46, height: 44)
                        .background(on ? theme.colors.primary : theme.colors.primaryText.opacity(0.12), in: .rect(cornerRadius: theme.smallRadius + 4, style: .continuous))
                        .contentTransition(.symbolEffect(.replace))
                }
                .buttonStyle(PressableStyle())
                .sensoryFeedback(.selection, trigger: on)
                .accessibilityLabel(on ? t("app.favorite.remove") : t("app.favorite.add"))
                .accessibilityIdentifier("map.item.favorite")
            }
        }
        .padding(.horizontal, 16)
    }

    /// Directions in the system's maps app; Google Maps too when it is installed.
    @ViewBuilder private func directions(latitude: Double, longitude: Double) -> some View {
        let q = name.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
        let apple = URL(string: "https://maps.apple.com/?daddr=\(latitude),\(longitude)&q=\(q)")
        let google = URL(string: "comgooglemaps://?daddr=\(latitude),\(longitude)&q=\(q)")
        if let google, UIApplication.shared.canOpenURL(google), let apple {
            Menu {
                Button { actions.openExternal(apple) } label: { Text(verbatim: "Apple Maps") } // i18n-ignore: a product name
                Button { actions.openExternal(google) } label: { Text(verbatim: "Google Maps") } // i18n-ignore: a product name
            } label: {
                pill(t("app.map.directions"), "arrow.triangle.turn.up.right.diamond")
            }
        } else if let apple {
            Button { actions.openExternal(apple) } label: { pill(t("app.map.directions"), "arrow.triangle.turn.up.right.diamond") }
                .buttonStyle(PressableStyle())
                .accessibilityIdentifier("map.item.directions")
        }
    }

    private func pill(_ title: String, _ symbol: String) -> some View {
        Label(title, systemImage: symbol)
            .font(theme.font(.subheadline, .semibold))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, minHeight: 44)
            .foregroundStyle(theme.colors.primaryText)
            .background(theme.colors.primaryText.opacity(0.12), in: .rect(cornerRadius: theme.smallRadius + 4, style: .continuous))
    }

    private func sessionRow(_ label: String, _ s: SessionUpsert) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label).font(theme.font(.caption, .heavy)).textCase(.uppercase).tracking(0.5)
                .foregroundStyle(theme.colors.primaryText)
                .padding(.horizontal, 14)
                .padding(.top, 10)
            SessionRow(session: s, showPlace: false)
        }
    }

    /// What is on now and next at the place, with the core's `now` and `next` queries.
    private func loadSessions() async {
        guard let place, let reader else { now = nil; next = nil; return }
        let ctx = QueryContext(event: reader.event, now: reader.now).json
        let id = place.id
        let found = await reader.read { store, locale -> (SessionUpsert?, SessionUpsert?) in
            func one(_ when: QueryWhen) -> SessionUpsert? {
                let q = DataQuery(source: .sessions, filter: DataQueryFilter(placeId: id, when: when), sort: .start, limit: 1)
                return (Resolver.query(store, locale, q, ctx, expecting: .sessions) as [SessionUpsert]).first
            }
            return (one(.now), one(.next))
        }
        now = found?.0
        next = found?.1
    }
}

extension ResolvedContent {
    /// With one more place, for rows that name theirs.
    func with(places place: PlaceUpsert?) -> ResolvedContent {
        guard let place else { return self }
        var copy = self
        copy.places[place.id] = place
        return copy
    }
}
