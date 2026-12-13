import OpenodeonCore
import SwiftUI

// MARK: A place's screen

/// A place on its screen: the edition's map centred on the feature that stands for it, with
/// "See on map", or the place alone on the theme's background when no feature does;
/// then directions.
struct PlaceMapSection: View {
    let place: PlaceUpsert
    @Environment(\.reader) private var reader
    @Environment(\.mapServices) private var services
    @Environment(\.contentRevision) private var revision
    @Environment(\.appTheme) private var appTheme
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t
    @Environment(\.remoteMediaEnabled) private var live
    @State private var edition = MapState()

    var body: some View {
        let feature = edition.content.feature(targeting: "place", id: place.id)
        VStack(spacing: 10) {
            if edition.loaded {
                if let feature {
                    InlineMap(mapId: edition.content.mapId, places: nil, height: 200, focus: feature.id) { _ in
                        actions.navigate(.map(edition.content.mapId, feature.id))
                    }
                } else if place.latitude != nil, place.longitude != nil {
                    InlineMap(mapId: nil, places: [place], height: 200) { _ in }
                }
            } else if !live {
                MapStandIn().frame(height: 200).clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
            }
            HStack(spacing: 10) {
                if let feature {
                    Button { actions.navigate(.map(edition.content.mapId, feature.id)) } label: {
                        label(t("app.map.seeOnMap"), "map")
                    }
                    .buttonStyle(PressableStyle())
                    .accessibilityIdentifier("place.seeOnMap")
                }
                if let lat = place.latitude, let lng = place.longitude {
                    Button {
                        let q = place.name.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
                        if let url = URL(string: "https://maps.apple.com/?daddr=\(lat),\(lng)&q=\(q)") { actions.openExternal(url) }
                    } label: {
                        label(t("app.session.directions"), "arrow.triangle.turn.up.right.diamond")
                    }
                    .buttonStyle(PressableStyle())
                }
            }
        }
        .padding(.horizontal, theme.margin)
        .task(id: revision) {
            guard live else { return }
            await edition.load(reader: reader, services: services, mapId: nil, places: nil, theme: appTheme)
        }
    }

    private func label(_ title: String, _ symbol: String) -> some View {
        MapActionLabel(title: title, symbol: symbol)
    }
}

/// A wide tinted button label under a detail screen's map.
private struct MapActionLabel: View {
    let title: String
    let symbol: String
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        Label(title, systemImage: symbol)
            .font(theme.font(.headline))
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, minHeight: 48)
            .foregroundStyle(theme.colors.primaryText)
            .background(theme.colors.primaryText.opacity(0.12), in: .rect(cornerRadius: theme.smallRadius + 4, style: .continuous))
    }
}

// MARK: A custom item's screen

/// The edition's map centred on the feature that stands for a custom item, with "See on map" and
/// directions to it, as a place's screen offers. The screen shows it only when
/// such a feature exists.
struct FeatureMapSection: View {
    let mapId: String?
    let feature: MapFeatureSummary
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t

    var body: some View {
        VStack(spacing: 10) {
            InlineMap(mapId: mapId, places: nil, height: 200, focus: feature.id) { _ in
                actions.navigate(.map(mapId, feature.id))
            }
            HStack(spacing: 10) {
                Button { actions.navigate(.map(mapId, feature.id)) } label: {
                    MapActionLabel(title: t("app.map.seeOnMap"), symbol: "map")
                }
                .buttonStyle(PressableStyle())
                .accessibilityIdentifier("item.seeOnMap")
                if let c = feature.center {
                    Button {
                        let q = (feature.name ?? "").addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ""
                        if let url = URL(string: "https://maps.apple.com/?daddr=\(c.latitude),\(c.longitude)&q=\(q)") { actions.openExternal(url) }
                    } label: {
                        MapActionLabel(title: t("app.session.directions"), symbol: "arrow.triangle.turn.up.right.diamond")
                    }
                    .buttonStyle(PressableStyle())
                }
            }
        }
        .padding(.horizontal, theme.margin)
    }
}

// MARK: map@1

/// `map@1`: `inline` is the map at a fixed height in a scrolling screen, and a tap
/// opens the map screen; `full` is the map screen when it is its screen's only block
/// (ScreenView), and a taller inline map otherwise.
struct MapBlockView: View {
    let block: MapBlock
    @Environment(\.blockInset) private var inset
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions

    var body: some View {
        VStack(alignment: .leading, spacing: theme.spacing(12)) {
            BlockHeading(text: block.props.heading)
            InlineMap(mapId: block.props.mapId, places: nil, height: block.variant == "full" ? 420 : 260) { feature in
                actions.navigate(.map(block.props.mapId, feature?.id))
            }
            .padding(.horizontal, inset)
        }
        .accessibilityIdentifier("block.map.\(block.id)")
    }
}

/// A map inside a scrolling screen: it takes taps, not pans, so the screen scrolls. A tap on a
/// feature hands its id; a tap elsewhere hands nil.
struct InlineMap: View {
    var mapId: String?
    /// The places to draw (a `places@1` block's); nil draws the map's own.
    var places: [PlaceUpsert]?
    var height: CGFloat = 260
    /// A feature to centre and select.
    var focus: String?
    var onTap: (MapFeatureSummary?) -> Void
    @Environment(\.reader) private var reader
    @Environment(\.mapServices) private var services
    @Environment(\.contentRevision) private var revision
    @Environment(\.appTheme) private var appTheme
    @Environment(\.odeonTheme) private var theme
    @Environment(\.remoteMediaEnabled) private var live
    @Environment(\.strings) private var t
    @State private var state = MapState()

    var body: some View {
        let content = state.content
        ZStack(alignment: .bottomTrailing) {
            if live, content.style != nil {
                // A block's places are framed; the map's own view is for the map itself.
                MapCanvas(content: content, selected: focus, interactive: false, label: content.name ?? "", focus: focus,
                          fit: places == nil ? nil : MapContent.extent(content.items.filter { $0.targetEntity == "place" })) { onTap(content.item($0)) }
                if let a = content.attribution { MapAttribution(text: a).padding(6) }
            } else {
                // Golden tests, and until the style is read: a flat stand-in.
                MapStandIn()
            }
        }
        .frame(height: height)
        .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: theme.radius, style: .continuous).strokeBorder(theme.colors.border.opacity(0.7), lineWidth: 1))
        .contentShape(.rect)
        .onTapGesture { if !live || content.style == nil { onTap(nil) } }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(content.name ?? t("app.map.seeOnMap"))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onTap(content.item(focus)) }
        .accessibilityIdentifier("map.inline")
        .task(id: "\(revision)/\(places?.map(\.id).joined(separator: ",") ?? "")") {
            guard live else { return }
            let json = places.flatMap { try? JSONEncoder().encode($0) }.map { String(decoding: $0, as: UTF8.self) }
            await state.load(reader: reader, services: services, mapId: mapId, places: json, theme: appTheme)
        }
    }
}
