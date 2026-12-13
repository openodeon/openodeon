import SwiftUI
import UIKit

extension View {
    /// Tapped, the picture `mediaId` opens full screen, where it is pinched, double-tapped and
    /// dragged to zoom and pan. With a `gallery` (media ids, this one among them) the viewer pages
    /// through them. A view whose media is missing or is not a picture is left as it is, and a
    /// tap opens nothing while there is no picture to show (offline, before it was ever loaded).
    func opensPicture(_ mediaId: String?, among gallery: [String] = [], alt: String? = nil) -> some View {
        modifier(OpensPicture(mediaId: mediaId, gallery: gallery, alt: alt))
    }
}

private struct OpensPicture: ViewModifier {
    let mediaId: String?
    let gallery: [String]
    let alt: String?
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.remoteMediaEnabled) private var remoteMedia
    @Environment(\.displayScale) private var scale
    @State private var shown = false

    private func isPicture(_ id: String) -> Bool {
        guard let m = content.media[id] else { return false }
        return m.contentType.hasPrefix("image/") && !(m.url ?? "").isEmpty
    }

    func body(content view: Content) -> some View {
        if let mediaId, isPicture(mediaId) {
            let described = [alt, content.media[mediaId]?.alt].compactMap { $0 }.first { !$0.isEmpty }
            Button {
                guard remoteMedia, let url = MediaURL.image(content.media[mediaId], points: 400, scale: scale) else { return }
                if ImageCache.shared.held(renditionOf: url) != nil { shown = true; return }
                Task {
                    if await ImageCache.shared.image(for: url) != nil { shown = true }
                }
            } label: { view }
                .buttonStyle(PictureButtonStyle())
                .accessibilityLabel(described ?? t("app.image.open"))
                .accessibilityHint(described == nil ? "" : t("app.image.open"))
                .accessibilityAddTraits(.isImage)
                .fullScreenCover(isPresented: $shown) {
                    let ids = gallery.contains(mediaId) ? gallery.filter(isPicture) : [mediaId]
                    PictureViewer(ids: ids, start: mediaId)
                        .environment(\.content, content)
                        .environment(\.odeonTheme, theme)
                        .environment(\.strings, t)
                        .environment(\.remoteMediaEnabled, remoteMedia)
                        .presentationBackground(.clear)
                }
        } else {
            view
        }
    }
}

extension View {
    /// Tapped, the picture at `url` (a markdown image that is not a media item) opens full screen,
    /// where it is pinched, double-tapped and dragged to zoom and pan. A tap opens nothing while the
    /// picture has not loaded (offline, before it was ever shown).
    func opensPictureURL(_ url: URL?, alt: String? = nil) -> some View {
        modifier(OpensPictureURL(url: url, alt: alt))
    }
}

private struct OpensPictureURL: ViewModifier {
    let url: URL?
    let alt: String?
    @Environment(\.strings) private var t
    @Environment(\.remoteMediaEnabled) private var remoteMedia
    @State private var image: UIImage?
    @State private var shown = false

    func body(content view: Content) -> some View {
        if let url {
            Button {
                guard remoteMedia else { return }
                Task {
                    if let img = await ImageCache.shared.image(for: url) {
                        image = img
                        shown = true
                    }
                }
            } label: { view }
                .buttonStyle(PictureButtonStyle())
                .accessibilityLabel(alt.flatMap { $0.isEmpty ? nil : $0 } ?? t("app.image.open"))
                .accessibilityHint(alt?.isEmpty == false ? t("app.image.open") : "")
                .accessibilityAddTraits(.isImage)
                .fullScreenCover(isPresented: $shown) {
                    if let image {
                        URLPictureViewer(image: image, alt: alt)
                            .environment(\.strings, t)
                            .presentationBackground(.clear)
                    }
                }
        } else {
            view
        }
    }
}

/// One https picture full screen on black, zoomed and pulled down to dismiss like the media viewer.
private struct URLPictureViewer: View {
    let image: UIImage
    let alt: String?
    @State private var pull: CGFloat = 0
    @Environment(\.dismiss) private var dismiss
    @Environment(\.strings) private var t

    var body: some View {
        ZStack {
            Color.black.opacity(1 - pull * 0.6).ignoresSafeArea()
            ZoomablePicture(image: image, isCurrent: true, onPull: { pull = $0 }, onDismiss: { dismiss() })
                .accessibilityLabel(alt ?? "")
                .accessibilityAddTraits(.isImage)
                .ignoresSafeArea()
        }
        .overlay(alignment: .topTrailing) {
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.body.weight(.bold))
                    .foregroundStyle(.white)
                    .frame(width: 36, height: 36)
                    .background(.black.opacity(0.5), in: .circle)
                    .frame(width: 44, height: 44)
                    .contentShape(.rect)
            }
            .accessibilityLabel(t("app.image.close"))
            .accessibilityIdentifier("picture.close")
            .padding(.horizontal, 12)
            .padding(.top, 4)
            .opacity(1 - pull)
        }
        .statusBarHidden()
    }
}

/// The picture as it is: a press does not dim or move it.
private struct PictureButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.contentShape(.rect)
    }
}

/// Pictures full screen on black, one per page. Closed by its button or by pulling a picture down.
private struct PictureViewer: View {
    let ids: [String]
    @State private var current: String
    /// How far the picture is pulled down, 0 to 1: the black behind it clears with it.
    @State private var pull: CGFloat = 0
    @Environment(\.dismiss) private var dismiss
    @Environment(\.strings) private var t
    @Environment(\.odeonTheme) private var theme

    init(ids: [String], start: String) {
        self.ids = ids
        _current = State(initialValue: start)
    }

    var body: some View {
        ZStack {
            Color.black.opacity(1 - pull * 0.6).ignoresSafeArea()
            TabView(selection: $current) {
                ForEach(ids, id: \.self) { id in
                    PicturePage(mediaId: id, isCurrent: id == current, onPull: { pull = $0 }, onDismiss: { dismiss() })
                        .tag(id)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
            .ignoresSafeArea()
        }
        .overlay(alignment: .top) {
            HStack {
                if ids.count > 1, let index = ids.firstIndex(of: current) {
                    Text(t("app.image.position", ("index", (index + 1).formatted(.number.locale(t.locale))), ("count", ids.count.formatted(.number.locale(t.locale)))))
                        .font(theme.font(.subheadline, .semibold).monospacedDigit())
                        .foregroundStyle(.white)
                        .padding(.horizontal, 12)
                        .frame(height: 36)
                        .background(.black.opacity(0.5), in: .capsule)
                }
                Spacer()
                Button { dismiss() } label: {
                    Image(systemName: "xmark")
                        .font(.body.weight(.bold))
                        .foregroundStyle(.white)
                        .frame(width: 36, height: 36)
                        .background(.black.opacity(0.5), in: .circle)
                        .frame(width: 44, height: 44)
                        .contentShape(.rect)
                }
                .accessibilityLabel(t("app.image.close"))
                .accessibilityIdentifier("picture.close")
            }
            .padding(.horizontal, 12)
            .padding(.top, 4)
            .opacity(1 - pull)
        }
        .statusBarHidden()
    }
}

/// One picture of the viewer. It shows as the page that drew it holds it, at once and offline,
/// then at a rendition sharp enough to zoom into.
private struct PicturePage: View {
    let mediaId: String
    let isCurrent: Bool
    let onPull: (CGFloat) -> Void
    let onDismiss: () -> Void
    @Environment(\.content) private var content
    @Environment(\.remoteMediaEnabled) private var enabled
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?
    @State private var failed = false

    var body: some View {
        GeometryReader { geo in
            ZStack {
                if let image {
                    ZoomablePicture(image: image, isCurrent: isCurrent, onPull: onPull, onDismiss: onDismiss)
                        .accessibilityLabel(content.media[mediaId]?.alt ?? "")
                        .accessibilityAddTraits(.isImage)
                } else if failed {
                    Image(systemName: "photo").font(.largeTitle).foregroundStyle(.white.opacity(0.5)).accessibilityHidden(true)
                } else {
                    ProgressView().tint(.white)
                }
            }
            .frame(width: geo.size.width, height: geo.size.height)
            .task(id: mediaId) {
                guard enabled else { failed = true; return }
                let media = content.media[mediaId]
                guard let sharp = MediaURL.image(media, points: max(geo.size.width, geo.size.height), scale: scale) else { failed = true; return }
                let held = ImageCache.shared.held(renditionOf: sharp)
                if let held { image = held.image }
                if held?.covers != true, let img = await ImageCache.shared.image(for: sharp) { image = img }
                failed = image == nil
            }
        }
        .ignoresSafeArea()
    }
}

private struct ZoomablePicture: UIViewRepresentable {
    let image: UIImage
    let isCurrent: Bool
    let onPull: (CGFloat) -> Void
    let onDismiss: () -> Void

    func makeUIView(context: Context) -> ZoomScrollView { ZoomScrollView() }

    func updateUIView(_ view: ZoomScrollView, context: Context) {
        view.onPull = onPull
        view.onDismiss = onDismiss
        view.picture = image
        // A page swiped away comes back unzoomed.
        if !isCurrent, view.zoomScale != view.minimumZoomScale { view.setZoomScale(view.minimumZoomScale, animated: false) }
    }
}

/// A picture fitted to the view at zoom 1, zoomed by pinch and double tap. Unzoomed, pulling it
/// down past `dismissDistance` closes the viewer.
private final class ZoomScrollView: UIScrollView, UIScrollViewDelegate {
    private static let dismissDistance: CGFloat = 90
    private let imageView = UIImageView()
    /// The view size and the picture's proportions the layout was made for.
    private var fitted: (bounds: CGSize, ratio: CGFloat) = (.zero, 0)
    var onPull: (CGFloat) -> Void = { _ in }
    var onDismiss: () -> Void = {}

    var picture: UIImage? {
        get { imageView.image }
        set {
            guard newValue !== imageView.image else { return }
            imageView.image = newValue
            setNeedsLayout()
        }
    }

    init() {
        super.init(frame: .zero)
        delegate = self
        showsVerticalScrollIndicator = false
        showsHorizontalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        decelerationRate = .fast
        alwaysBounceVertical = true
        backgroundColor = .clear
        imageView.contentMode = .scaleAspectFit
        addSubview(imageView)
        let doubleTap = UITapGestureRecognizer(target: self, action: #selector(doubleTapped))
        doubleTap.numberOfTapsRequired = 2
        addGestureRecognizer(doubleTap)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("not in a nib") }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let size = imageView.image?.size, size.width > 0, size.height > 0, bounds.width > 0, bounds.height > 0 else { return }
        let ratio = size.width / size.height
        // A sharper rendition of the same picture keeps the zoom it arrives into.
        if fitted.bounds != bounds.size || abs(fitted.ratio - ratio) > 0.01 {
            fitted = (bounds.size, ratio)
            minimumZoomScale = 1
            maximumZoomScale = 1
            zoomScale = 1
            let fit = min(bounds.width / size.width, bounds.height / size.height)
            imageView.frame = CGRect(x: 0, y: 0, width: size.width * fit, height: size.height * fit)
            contentSize = imageView.frame.size
            maximumZoomScale = 5
        }
        center()
    }

    /// Keeps a picture smaller than the view in its middle.
    private func center() {
        let x = max(0, (bounds.width - contentSize.width) / 2)
        let y = max(0, (bounds.height - contentSize.height) / 2)
        let inset = UIEdgeInsets(top: y, left: x, bottom: y, right: x)
        if contentInset != inset { contentInset = inset }
    }

    private var unzoomed: Bool { zoomScale <= minimumZoomScale + 0.01 }
    /// How far the unzoomed picture is dragged below where it rests.
    private var pulled: CGFloat { unzoomed ? max(0, -(contentOffset.y + contentInset.top)) : 0 }

    @objc private func doubleTapped(_ tap: UITapGestureRecognizer) {
        if !unzoomed {
            setZoomScale(minimumZoomScale, animated: true)
        } else {
            let point = tap.location(in: imageView)
            let scale = min(maximumZoomScale, 2.5)
            let size = CGSize(width: bounds.width / scale, height: bounds.height / scale)
            zoom(to: CGRect(x: point.x - size.width / 2, y: point.y - size.height / 2, width: size.width, height: size.height), animated: true)
        }
    }

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { imageView }

    func scrollViewDidZoom(_ scrollView: UIScrollView) { center() }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        onPull(min(1, pulled / (Self.dismissDistance * 3)))
    }

    func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset: UnsafeMutablePointer<CGPoint>) {
        if unzoomed, pulled > Self.dismissDistance || (pulled > 20 && velocity.y < -1) { onDismiss() }
    }
}
