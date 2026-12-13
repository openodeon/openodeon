import CoreLocation
import MapLibre
import OpenodeonCore
import SwiftUI

/// What a map screen asks of its canvas beyond what it draws: the camera, the visitor's position
/// and the compass. The canvas reports its bearing and tracking here.
@MainActor
@Observable
final class MapController {
    enum Tracking: Equatable { case off, follow, heading }

    /// Rounded to whole degrees, so the compass redraws only when it visibly turns.
    private(set) var bearing: Double = 0
    private(set) var tracking: Tracking = .off
    /// The person pressed locate and the system says no: the screen offers Settings.
    var locationDenied = false

    @ObservationIgnored weak var view: MLNMapView?
    /// False with Reduce Motion or the theme's motion off: the camera jumps.
    @ObservationIgnored var animates = true

    var isRotated: Bool {
        let b = bearing.truncatingRemainder(dividingBy: 360)
        return abs(b) >= 1 && abs(b) <= 359
    }

    func cameraChanged(_ view: MLNMapView) {
        let b = view.direction.rounded()
        if b != bearing { bearing = b }
    }

    func trackingChanged(_ mode: MLNUserTrackingMode) {
        switch mode {
        case .follow: tracking = .follow
        case .followWithHeading, .followWithCourse: tracking = .heading
        default: tracking = .off
        }
    }

    /// Flies to a feature, keeping it clear of the sheet (the view's content inset): its icon
    /// point (an area's, or the middle of a path) centred at street level or closer, with the
    /// map's turn and tilt kept.
    func show(_ item: MapFeatureSummary) {
        guard let view, let c = item.center else { return }
        if view.userTrackingMode != .none { view.setUserTrackingMode(.none, animated: false, completionHandler: nil) }
        view.setCenter(CLLocationCoordinate2D(latitude: c.latitude, longitude: c.longitude),
                       zoomLevel: max(view.zoomLevel, 17), direction: view.direction, animated: animates)
    }

    func faceNorth() {
        guard let view else { return }
        if tracking == .heading { view.setUserTrackingMode(.follow, animated: animates, completionHandler: nil) }
        view.setDirection(0, animated: animates)
    }

    /// Locate: the first press asks for the position (never on opening the map), then
    /// follows it; the next presses switch between following with the map north up and with the
    /// heading.
    func locate() {
        guard let view else { return }
        let status = CLLocationManager().authorizationStatus
        if status == .denied || status == .restricted {
            locationDenied = true
            return
        }
        locationDenied = false
        view.showsUserLocation = true
        let next: MLNUserTrackingMode = tracking == .follow ? .followWithHeading : .follow
        view.setUserTrackingMode(next, animated: animates, completionHandler: nil)
    }

    func authorizationChanged(_ status: CLAuthorizationStatus) {
        // Only after locate was pressed: the map never asks on its own.
        guard let view, view.showsUserLocation, status == .denied || status == .restricted else { return }
        view.showsUserLocation = false
        tracking = .off
        locationDenied = true
    }
}

/// MapLibre's view as one accessibility element. MLNMapView is an accessibility container of its
/// own (its logo, which calls itself "Mapbox", the attribution and compass buttons, a "show map"
/// element and the annotations), and XCUITest lists those even when the view is an element and
/// they are hidden; with no children, the canvas is the one element its label names.
///
/// The ornaments stay subviews, hidden and unlabelled (`makeUIView`): MapLibre activates their
/// constraints against the map view whenever the content inset, the superview or their margins
/// change, and a constraint to a view outside the tree throws.
final class CanvasView: MLNMapView {
    override func accessibilityElementCount() -> Int { 0 }
    override func accessibilityElement(at index: Int) -> Any? { nil }
    override func index(ofAccessibilityElement element: Any) -> Int { NSNotFound }
    override var accessibilityElements: [Any]? {
        get { nil }
        set {}
    }
}

/// MapLibre drawing a `MapContent`: its style, the `features` source, uploaded icons, the camera's
/// limit, the selection, and a tap that selects what the renderer drew there. To VoiceOver the
/// canvas is one element; the list beside it is how features are reached.
struct MapCanvas: UIViewRepresentable {
    let content: MapContent
    var selected: String?
    /// Pans, zooms and turns; an inline map only takes taps, so its screen scrolls.
    var interactive = true
    var controller: MapController?
    /// Room the map keeps clear for the bars and the sheet, so a feature it shows is not under them.
    var insets = EdgeInsets()
    var label: String
    /// A feature the camera opens on, instead of the map's own camera.
    var focus: String?
    /// A box the camera opens framed on (a block's places), instead of the map's own camera.
    var fit: MapLngLatBounds?
    var onSelect: @MainActor (String?) -> Void

    /// The feature layers a tap looks in, topmost first.
    static let tapLayers: Set<String> = [
        "feature-selected-icon", "feature-icons", "feature-media-icons", "feature-path-labels",
        "feature-paths", "feature-selected-path", "feature-raised-areas", "feature-areas",
    ]

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> MLNMapView {
        // The delegate first: a style given as JSON can finish loading during the call that sets it.
        let view = CanvasView(frame: .zero)
        let c = context.coordinator
        c.parent = self
        c.style = content.style
        c.mapId = content.mapId
        view.delegate = c
        view.styleJSON = content.style ?? Self.blank
        view.logoView.isHidden = true
        // The attribution is drawn by the screen, compactly; the compass too, as a button.
        view.attributionButton.isHidden = true
        view.compassView.isHidden = true
        view.compassViewMargins = CGPoint(x: -100, y: -100)
        // Hidden ornaments stay out of VoiceOver too, and unnamed (the logo calls itself "Mapbox").
        for ornament in [view.logoView, view.attributionButton, view.compassView] as [UIView] {
            ornament.isAccessibilityElement = false
            ornament.accessibilityElementsHidden = true
            ornament.accessibilityLabel = nil
            ornament.accessibilityTraits = .none
        }
        view.automaticallyAdjustsContentInset = false
        view.allowsTilting = interactive
        view.isScrollEnabled = interactive
        view.isZoomEnabled = interactive
        view.isRotateEnabled = interactive
        view.isPitchEnabled = interactive
        view.maximumZoomLevel = 20
        view.isAccessibilityElement = true
        view.accessibilityTraits = interactive ? [.allowsDirectInteraction] : [.button]
        view.accessibilityLabel = label
        let tap = UITapGestureRecognizer(target: c, action: #selector(Coordinator.tapped(_:)))
        for g in view.gestureRecognizers ?? [] where (g as? UITapGestureRecognizer)?.numberOfTapsRequired == 2 {
            tap.require(toFail: g)
        }
        view.addGestureRecognizer(tap)
        controller?.view = view
        return view
    }

    func updateUIView(_ view: MLNMapView, context: Context) {
        let c = context.coordinator
        c.parent = self
        controller?.view = view
        view.accessibilityLabel = label
        let inset = mapContentInset(insets, size: view.bounds.size)
        if view.contentInset != inset { view.setContentInset(inset, animated: c.loaded && (controller?.animates ?? false), completionHandler: nil) }
        if let style = content.style, style != c.style {
            c.style = style
            c.loaded = false
            // Another map (the places alone until the map's feeds arrive): its own camera.
            if c.mapId != content.mapId { c.framed = false }
            c.mapId = content.mapId
            view.styleJSON = style
            return
        }
        guard c.loaded, let style = view.style else { return }
        c.limitIfResized(view)
        c.apply(content, to: style, view: view)
        c.select(selected, in: style)
    }

    static func dismantleUIView(_ view: MLNMapView, coordinator: Coordinator) {
        view.showsUserLocation = false
        view.delegate = nil
    }

    /// A style that draws nothing, while the real one is not known.
    static let blank = #"{"version":8,"sources":{},"layers":[]}"#

    @MainActor
    final class Coordinator: NSObject, @MainActor MLNMapViewDelegate {
        var parent: MapCanvas?
        var style: String?
        var loaded = false
        private var features: String?
        private var icons: Set<String> = []
        private var selected: String??
        var framed = false
        var mapId: String?
        private var bounds: MapLngLatBounds??

        func mapView(_ mapView: MLNMapView, didFinishLoading style: MLNStyle) {
            guard let parent else { return }
            loaded = true
            features = nil
            icons = []
            selected = nil
            apply(parent.content, to: style, view: mapView)
            select(parent.selected, in: style)
            frameWhenLaidOut(mapView)
        }

        /// The camera needs the view's size: a style can finish loading before the first layout.
        func frameWhenLaidOut(_ view: MLNMapView) {
            guard !framed, let parent else { return }
            if view.bounds.width > 1 && view.bounds.height > 1 {
                frame(view, parent.content)
            } else {
                DispatchQueue.main.async { [weak self, weak view] in
                    guard let self, let view else { return }
                    self.frameWhenLaidOut(view)
                }
            }
        }

        func mapViewDidFailLoadingMap(_ mapView: MLNMapView, withError error: any Error) {
            mapLog.error("map style: \(String(describing: error), privacy: .public)")
        }

        func mapView(_ mapView: MLNMapView, regionIsChangingWith reason: MLNCameraChangeReason) {
            parent?.controller?.cameraChanged(mapView)
        }

        func mapView(_ mapView: MLNMapView, regionDidChangeWith reason: MLNCameraChangeReason, animated: Bool) {
            parent?.controller?.cameraChanged(mapView)
        }

        func mapView(_ mapView: MLNMapView, didChange mode: MLNUserTrackingMode, animated: Bool) {
            parent?.controller?.trackingChanged(mode)
        }

        func mapView(_ mapView: MLNMapView, didChangeLocationManagerAuthorization manager: any MLNLocationManager) {
            parent?.controller?.authorizationChanged(manager.authorizationStatus)
        }

        /// The features source, uploaded icons and the camera's limit, when they changed.
        func apply(_ content: MapContent, to style: MLNStyle, view: MLNMapView) {
            if features != content.features, let source = style.source(withIdentifier: "features") as? MLNShapeSource {
                features = content.features
                source.shape = try? MLNShape(data: Data(content.features.utf8), encoding: String.Encoding.utf8.rawValue)
            }
            for id in content.mediaIcons where !icons.contains(id) {
                icons.insert(id)
                guard let base = content.media[id]?.url, let url = URL(string: "\(base)/w128-h128-cover.png") else { continue }
                let name = mapMediaIconName(mediaId: id)
                Task { @MainActor [weak style] in
                    guard let image = await ImageCache.shared.image(for: url), let style else { return }
                    style.setImage(Self.icon(image), forName: name)
                }
            }
            if bounds != .some(content.maxBounds) {
                bounds = .some(content.maxBounds)
                limit(view)
            }
        }

        /// The camera's limit: the centre stays inside the bounds (`shouldChangeFrom`),
        /// so a feature at the edge can be centred, and the zoom no further out than the whole
        /// area in this view. Again whenever the view's size changes.
        func limit(_ view: MLNMapView) {
            let size = view.bounds.size
            guard let b = parent?.content.maxBounds, size.width > 1, size.height > 1 else { return }
            limitedSize = size
            view.minimumZoomLevel = mapMinZoom(bounds: b, width: Double(size.width), height: Double(size.height))
        }

        private var limitedSize: CGSize = .zero

        func limitIfResized(_ view: MLNMapView) {
            if view.bounds.size != limitedSize { limit(view) }
        }

        /// A gesture keeps the centre inside the bounds; from a centre outside them (a feature
        /// beyond the bounds, shown from the sheet) it may move back towards them.
        func mapView(_ mapView: MLNMapView, shouldChangeFrom oldCamera: MLNMapCamera, to newCamera: MLNMapCamera) -> Bool {
            guard let b = parent?.content.maxBounds else { return true }
            let to = mapDistanceOutside(newCamera.centerCoordinate, b)
            return to == 0 || to <= mapDistanceOutside(oldCamera.centerCoordinate, b)
        }

        /// An uploaded icon as the sprite's badges are drawn: 64 × 64 pixels at pixel ratio 2.
        static func icon(_ image: UIImage) -> UIImage {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 2
            return UIGraphicsImageRenderer(size: CGSize(width: 32, height: 32), format: format).image { _ in
                image.draw(in: CGRect(x: 0, y: 0, width: 32, height: 32))
            }
        }

        func select(_ id: String?, in style: MLNStyle) {
            guard selected != .some(id) else { return }
            selected = .some(id)
            for f in mapSelectionFilters(selectedId: id) {
                guard let layer = style.layer(withIdentifier: f.layerId) as? MLNVectorStyleLayer,
                      let json = try? JSONSerialization.jsonObject(with: Data(f.filter.utf8)) else { continue }
                layer.predicate = NSPredicate(mglJSONObject: json)
            }
        }

        /// Where the map opens: a feature asked for, a block's
        /// places, else the core's opening view, else the map's own camera.
        private func frame(_ view: MLNMapView, _ content: MapContent) {
            framed = true
            limit(view)
            if let id = parent?.focus, let c = content.item(id)?.center {
                view.setCenter(CLLocationCoordinate2D(latitude: c.latitude, longitude: c.longitude),
                               zoomLevel: max(content.camera?.zoom ?? 16, 16.5), direction: content.opening?.bearing ?? content.camera?.bearing ?? 0, animated: false)
            } else if let fit = parent?.fit {
                frame(view, to: fit)
            } else if let o = content.opening {
                open(view, o)
            } else if let c = content.camera {
                view.setCenter(CLLocationCoordinate2D(latitude: c.latitude, longitude: c.longitude), zoomLevel: c.zoom, direction: c.bearing, animated: false)
                let camera = view.camera
                camera.pitch = c.pitch
                view.setCamera(camera, animated: false)
            } else if let e = content.extent {
                frame(view, to: e)
            }
            parent?.controller?.cameraChanged(view)
        }

        /// The opening box, cut to the camera's limit (`mapOpeningBox`), fitted into the view with
        /// its padding, inside the room the bars and the sheet leave: fitted straight down with the
        /// map's bearing, then tilted, then zoomed out and moved until the box's four corners are
        /// inside the padding (as the website does), no closer than its closest zoom.
        private func open(_ view: MLNMapView, _ o: MapOpeningView) {
            let b = mapOpeningBox(o.bounds, limit: parent?.content.maxBounds)
            let box = MLNCoordinateBounds(sw: CLLocationCoordinate2D(latitude: b.south, longitude: b.west),
                                          ne: CLLocationCoordinate2D(latitude: b.north, longitude: b.east))
            let center = CLLocationCoordinate2D(latitude: (b.south + b.north) / 2, longitude: (b.west + b.east) / 2)
            let flat = MLNMapCamera(lookingAtCenter: center, altitude: view.camera.altitude, pitch: 0, heading: o.bearing)
            let p = CGFloat(o.padding)
            let fitted = view.camera(flat, fitting: box, edgePadding: UIEdgeInsets(top: p, left: p, bottom: p, right: p))
            view.setCamera(fitted, animated: false)
            let zoom = min(view.zoomLevel, o.maxZoom)
            view.setCenter(fitted.centerCoordinate, zoomLevel: zoom, direction: o.bearing, animated: false)
            guard o.pitch > 0 else { return }
            let tilted = view.camera
            tilted.pitch = o.pitch
            view.setCamera(tilted, animated: false)
            view.setZoomLevel(zoom, animated: false)
            // The room the bars and the sheet leave, less the padding.
            let room = view.bounds.inset(by: view.contentInset).insetBy(dx: p, dy: p)
            guard room.width > 1, room.height > 1 else { return }
            let corners = [(b.west, b.south), (b.east, b.south), (b.east, b.north), (b.west, b.north)]
                .map { CLLocationCoordinate2D(latitude: $0.1, longitude: $0.0) }
            for _ in 0..<6 {
                let pts = corners.map { view.convert($0, toPointTo: view) }
                let xs = pts.map(\.x), ys = pts.map(\.y)
                guard let minX = xs.min(), let maxX = xs.max(), let minY = ys.min(), let maxY = ys.max() else { return }
                let seen = CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY)
                let scale = min(room.width / max(seen.width, 1), room.height / max(seen.height, 1))
                if scale >= 0.99 && room.insetBy(dx: -1, dy: -1).contains(seen) { return }
                // `setCenter` puts the coordinate at the middle of the inset frame, which is the
                // room's middle: the box's middle goes there.
                let mid = view.convert(CGPoint(x: seen.midX, y: seen.midY), toCoordinateFrom: view)
                let zoom = min(view.zoomLevel + log2(min(Double(scale), 1)), o.maxZoom)
                view.setCenter(mid, zoomLevel: zoom, animated: false)
            }
        }

        /// North up and flat, the box with room for its icons; one point at street level.
        private func frame(_ view: MLNMapView, to e: MapLngLatBounds) {
            if e.east - e.west < 0.0005 && e.north - e.south < 0.0005 {
                view.setCenter(CLLocationCoordinate2D(latitude: (e.south + e.north) / 2, longitude: (e.west + e.east) / 2), zoomLevel: 16, animated: false)
            } else {
                let bounds = MLNCoordinateBounds(sw: CLLocationCoordinate2D(latitude: e.south, longitude: e.west),
                                                 ne: CLLocationCoordinate2D(latitude: e.north, longitude: e.east))
                view.setVisibleCoordinateBounds(bounds, edgePadding: UIEdgeInsets(top: 44, left: 40, bottom: 56, right: 40), animated: false, completionHandler: nil)
                if view.zoomLevel > 18 { view.setZoomLevel(18, animated: false) }
            }
        }

        /// What the renderer drew under the finger, with a margin a fingertip needs; the topmost
        /// layer wins. Icons keep their size on screen, so the renderer's own query is right under
        /// any pitch.
        @objc func tapped(_ gesture: UITapGestureRecognizer) {
            guard let view = gesture.view as? MLNMapView, let parent, gesture.state == .ended else { return }
            let p = gesture.location(in: view)
            let exact = view.visibleFeatures(at: p, styleLayerIdentifiers: MapCanvas.tapLayers)
            let near = exact.isEmpty ? view.visibleFeatures(in: CGRect(x: p.x - 14, y: p.y - 14, width: 28, height: 28), styleLayerIdentifiers: MapCanvas.tapLayers) : exact
            let id = near.lazy.compactMap { $0.attribute(forKey: "id") as? String }.first
            parent.onSelect(id)
        }
    }
}

/// The room the map keeps clear, as MapLibre takes it: whole points, finite and not negative, and
/// at most three quarters of the view's width and height (a view not laid out yet takes it as
/// given). MapLibre places its ornaments by it and moves the camera on every change.
func mapContentInset(_ insets: EdgeInsets, size: CGSize) -> UIEdgeInsets {
    func clean(_ v: CGFloat) -> CGFloat { v.isFinite ? max(0, v.rounded()) : 0 }
    func fit(_ a: CGFloat, _ b: CGFloat, in length: CGFloat) -> (CGFloat, CGFloat) {
        let most = (length * 0.75).rounded(.down)
        guard length.isFinite, length > 1, a + b > most else { return (a, b) }
        let s = most / (a + b)
        return ((a * s).rounded(.down), (b * s).rounded(.down))
    }
    let (top, bottom) = fit(clean(insets.top), clean(insets.bottom), in: size.height)
    let (left, right) = fit(clean(insets.leading), clean(insets.trailing), in: size.width)
    return UIEdgeInsets(top: top, left: left, bottom: bottom, right: right)
}

/// The box a map opens on, within the camera's limit: the centre stays inside `limit`
/// and the zoom never goes out past the whole of it, so features beyond it (a station, a square
/// in town) cannot all be framed; the part of the box inside `limit` is, and a box wholly outside
/// opens on `limit`.
func mapOpeningBox(_ box: MapLngLatBounds, limit: MapLngLatBounds?) -> MapLngLatBounds {
    guard let l = limit else { return box }
    let cut = MapLngLatBounds(west: max(box.west, l.west), south: max(box.south, l.south),
                              east: min(box.east, l.east), north: min(box.north, l.north))
    return cut.west <= cut.east && cut.south <= cut.north ? cut : l
}

/// How far `c` lies outside `b`, in degrees (0 inside).
func mapDistanceOutside(_ c: CLLocationCoordinate2D, _ b: MapLngLatBounds) -> Double {
    let dx = max(b.west - c.longitude, 0, c.longitude - b.east)
    let dy = max(b.south - c.latitude, 0, c.latitude - b.north)
    return (dx * dx + dy * dy).squareRoot()
}

/// The basemap's attribution, small and always visible (a licence condition): plain
/// text, as the server stores it (CONTRACT.md).
struct MapAttribution: View {
    let text: String
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        Text(text)
            .font(theme.font(.caption2, .medium))
            .foregroundStyle(.black.opacity(0.75))
            .padding(.horizontal, 6)
            .padding(.vertical, 2)
            .background(.white.opacity(0.7), in: .rect(cornerRadius: 4))
    }
}
