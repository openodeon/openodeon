import OpenodeonCore
import SwiftUI
import UIKit

/// The map screen: the map edge to edge under the bars, and a sheet over it
/// with three heights that lists what is on the map (search, chips for one kind of tags) and
/// shows the item a row or a tap chose. A screen whose only block is `map@1` in its `full`
/// variant is this screen; so is a map link (`<scheme>://map/<mapId>?feature=<id>`).
struct MapScreen: View {
    var mapId: String?
    var feature: String?
    /// The screen's title; nil uses the map's name.
    var title: String?
    var isRoot = false
    @Environment(\.reader) private var reader
    @Environment(\.mapServices) private var services
    @Environment(\.contentRevision) private var revision
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.remoteMediaEnabled) private var live
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.openURL) private var openURL
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.stats) private var stats
    @State private var state = MapState()
    @State private var controller = MapController()
    @State private var selected: String?
    @State private var detent = MapSheetDetent.collapsed
    @State private var browseDetent = MapSheetDetent.collapsed
    @State private var sheetHeight: CGFloat = 0
    @State private var handledFeature = false
    @Environment(\.appTheme) private var appTheme

    var body: some View {
        let content = state.content
        GeometryReader { geo in
            ZStack(alignment: .bottom) {
                canvas(content, safe: geo.safeAreaInsets)
                    .ignoresSafeArea()
                if state.loaded && content.isEmpty {
                    EmptyStateView(systemImage: "map", title: t("app.map.empty"))
                        .padding(.bottom, 120)
                        .frame(maxHeight: .infinity)
                }
                controls(content)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
                    .padding(.top, 8)
                    .padding(.trailing, 12)
                if let a = content.attribution {
                    MapAttribution(text: a)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.leading, 8)
                        .padding(.bottom, min(sheetHeight, geo.size.height * 0.55) + 6)
                        .allowsHitTesting(true)
                }
                MapSheet(content: content, selected: $selected, detent: $detent, height: $sheetHeight,
                         available: geo.size.height, onPick: pick)
            }
        }
        .background(theme.colors.background.ignoresSafeArea())
        .navigationTitle(title ?? content.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.visible, for: .navigationBar)
        .background(SwipeBackBlocker(enabled: !isRoot))
        .onAppear {
            stats?.mapOpen()
            // VoiceOver reaches features through the list: open with it showing.
            if voiceOver, detent == .collapsed { detent = .half }
        }
        .task(id: revision) {
            controller.animates = theme.motion != .off && !reduceMotion
            await state.load(reader: reader, services: services, mapId: mapId, places: nil, theme: appTheme)
            openFeatureOnce()
        }
        .task {
            // Opening the map fetches its files, on cellular too (MapFiles' policy).
            guard let files = services.files else { return }
            await files.run(.opened)
        }
        .alert(t("app.map.locationDenied"), isPresented: $controller.locationDenied) {
            Button(t("app.map.openSettings")) {
                if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
            }
            Button(t("app.map.close"), role: .cancel) {}
        }
        .accessibilityIdentifier("screen.map")
    }

    @ViewBuilder private func canvas(_ content: MapContent, safe: EdgeInsets) -> some View {
        if live, content.style != nil {
            MapCanvas(content: content, selected: selected, controller: controller,
                      insets: EdgeInsets(top: safe.top, leading: 0, bottom: safe.bottom + min(sheetHeight, 420), trailing: 0),
                      label: title ?? content.name ?? "", onSelect: { tapped($0) })
                // One element to VoiceOver (MapLibre's ornaments and annotations included): the
                // sheet's list is how features are reached.
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(content.name ?? title ?? "")
                .accessibilityAddTraits(.allowsDirectInteraction)
        } else {
            MapStandIn()
        }
    }

    @ViewBuilder private func controls(_ content: MapContent) -> some View {
        VStack(spacing: 10) {
            MapControlButton(systemImage: locateSymbol, label: t("app.map.locate"), active: controller.tracking != .off) {
                controller.locate()
            }
            .accessibilityIdentifier("map.locate")
            if controller.isRotated {
                MapControlButton(label: t("app.map.north"), active: false) {
                    controller.faceNorth()
                } icon: {
                    MapCompassNeedle(bearing: controller.bearing)
                }
                .transition(.scale(scale: 0.6).combined(with: .opacity))
                .accessibilityIdentifier("map.north")
            }
        }
        .animation(theme.animation(.snappy), value: controller.isRotated)
        .opacity(detent == .large ? 0 : 1)
    }

    private var locateSymbol: String {
        switch controller.tracking {
        case .off: "location"
        case .follow: "location.fill"
        case .heading: "location.north.line.fill"
        }
    }

    /// A tap on the map: a feature selects it; empty ground closes the item.
    private func tapped(_ id: String?) {
        guard let id, state.content.item(id) != nil else {
            if selected != nil { close() }
            return
        }
        select(id, fly: false)
    }

    private func pick(_ id: String?) {
        if let id { select(id, fly: true) } else { close() }
    }

    private func select(_ id: String, fly: Bool) {
        if selected == nil { browseDetent = detent == .large ? .half : detent }
        withAnimation(theme.animation(.snappy)) {
            selected = id
            if detent == .collapsed || detent == .large { detent = .half }
        }
        // A tapped feature is under the finger already, but may sit under the sheet now.
        if let item = state.content.item(id) { controller.show(item) }
        UIAccessibility.post(notification: .screenChanged, argument: nil)
    }

    private func close() {
        withAnimation(theme.animation(.snappy)) {
            selected = nil
            detent = browseDetent
        }
    }

    /// `?feature=` of a map link, once the map is read.
    private func openFeatureOnce() {
        guard !handledFeature, state.loaded else { return }
        handledFeature = true
        if let feature, state.content.item(feature) != nil { select(feature, fly: true) }
    }
}

/// Golden tests and a map whose style is not known yet: the theme's background and a quiet glyph.
struct MapStandIn: View {
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        ZStack {
            theme.colors.subtleFill
            Image(systemName: "map").font(.largeTitle).foregroundStyle(theme.colors.muted)
        }
        .accessibilityHidden(true)
    }
}

/// A round floating button over the map, light like the map's land.
struct MapControlButton<Icon: View>: View {
    var label: String
    var active: Bool
    var action: () -> Void
    @ViewBuilder var icon: () -> Icon
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        Button(action: action) {
            icon()
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(active ? theme.colors.primaryIcon : Color.black.opacity(0.8))
                .frame(width: 44, height: 44)
                .background(.regularMaterial, in: .circle)
                .shadow(color: .black.opacity(0.15), radius: 6, y: 2)
                .contentShape(.circle)
        }
        .buttonStyle(PressableStyle())
        .environment(\.colorScheme, .light)
        .accessibilityLabel(label)
        .accessibilityAddTraits(active ? .isSelected : [])
    }
}

extension MapControlButton where Icon == Image {
    init(systemImage: String, label: String, active: Bool, action: @escaping () -> Void) {
        self.init(label: label, active: active, action: action) { Image(systemName: systemImage) }
    }
}

/// The compass: north's red tip, turned with the map.
struct MapCompassNeedle: View {
    let bearing: Double

    var body: some View {
        ZStack {
            Image(systemName: "arrowtriangle.up.fill").font(.system(size: 8)).foregroundStyle(.red).offset(y: -13)
            Text(verbatim: "N").font(.system(size: 14, weight: .bold)).foregroundStyle(.black.opacity(0.85)) // i18n-ignore: the compass letter
        }
        .rotationEffect(.degrees(-bearing))
        .accessibilityHidden(true)
    }
}

/// Keeps a pushed map screen from going back on a pan that starts at the screen's edge: the back
/// button still does.
private struct SwipeBackBlocker: UIViewControllerRepresentable {
    let enabled: Bool

    func makeUIViewController(context: Context) -> Controller { Controller() }
    func updateUIViewController(_ c: Controller, context: Context) { c.blocks = enabled }

    final class Controller: UIViewController {
        var blocks = false
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            if blocks { navigationController?.interactivePopGestureRecognizer?.isEnabled = false }
        }
        override func viewWillDisappear(_ animated: Bool) {
            super.viewWillDisappear(animated)
            navigationController?.interactivePopGestureRecognizer?.isEnabled = true
        }
    }
}
