import AVFoundation
import SwiftUI
import UIKit

/// Memory and disk cache for pictures. Media URLs change when the file does (CONTRACT.md, Media),
/// so a cached response never goes stale. Views asking for the same URL at once share one request.
actor ImageCache {
    static let shared = ImageCache()
    /// `NSCache` is safe from any thread, which the compiler cannot know: `cached` reads it without
    /// a hop to the actor.
    private nonisolated(unsafe) let memory: NSCache<NSString, UIImage> = {
        let c = NSCache<NSString, UIImage>()
        // Decoded bitmaps, in bytes.
        c.totalCostLimit = 64 << 20
        return c
    }()
    private var loading: [String: Task<UIImage?, Never>] = [:]
    /// The widest rendition loaded of each picture, by the media item's address.
    private var widest: [String: (width: CGFloat, url: URL)] = [:]
    private let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.urlCache = URLCache(memoryCapacity: 16 << 20, diskCapacity: 200 << 20, directory: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appending(path: "Images"))
        c.requestCachePolicy = .returnCacheDataElseLoad
        c.timeoutIntervalForRequest = 20
        return URLSession(configuration: c)
    }()

    /// The picture at `url` when it is in memory: what a view draws at once, with no placeholder.
    nonisolated func cached(_ url: URL) -> UIImage? {
        memory.object(forKey: url.absoluteString as NSString)
    }

    func image(for url: URL) async -> UIImage? {
        let key = url.absoluteString
        if let img = memory.object(forKey: key as NSString) { return img }
        if let task = loading[key] { return await task.value }
        let session = self.session
        let task = Task<UIImage?, Never> {
            guard let (data, resp) = try? await session.data(from: url),
                  (resp as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false,
                  let img = UIImage(data: data)
            else { return nil }
            return await img.byPreparingForDisplay() ?? img
        }
        loading[key] = task
        let img = await task.value
        loading[key] = nil
        if let img { keep(img, for: url) }
        return img
    }

    /// The widest rendition still in memory of the picture `url` is a rendition of: what a page
    /// that drew the picture holds, with no request.
    func held(renditionOf url: URL) -> UIImage? {
        guard let known = widest[url.deletingLastPathComponent().absoluteString] else { return nil }
        return memory.object(forKey: known.url.absoluteString as NSString)
    }

    /// Holds `image` as the picture at `url`, as if it had been loaded from there (tests).
    func keep(_ image: UIImage, for url: URL) {
        memory.setObject(image, forKey: url.absoluteString as NSString, cost: Self.cost(image))
        let base = url.deletingLastPathComponent().absoluteString
        let width = image.size.width * image.scale
        if width > widest[base]?.width ?? 0 { widest[base] = (width, url) }
    }

    private static func cost(_ image: UIImage) -> Int {
        image.cgImage.map { $0.bytesPerRow * $0.height } ?? Int(image.size.width * image.size.height * image.scale * image.scale * 4)
    }
}

/// Media addresses: `<url>/w<width>.webp` is the picture resized from the server's fixed ladder
/// (`MediaVariants.widths`, generated).
enum MediaURL {
    static let ladder = MediaVariants.widths

    /// A picture at least `points` wide on this screen, always a rendition: the server rasterises an
    /// SVG for it, and never enlarges a small source, so views scale what comes back. Nil when the
    /// item has no public address or is not a picture.
    static func image(_ media: MediaUpsert?, points: CGFloat, scale: CGFloat) -> URL? {
        guard let media, media.contentType.hasPrefix("image/") else { return nil }
        return image(url: media.url, points: points, scale: scale)
    }

    /// The rendition of a picture at `url` (a media item's address) at least `points` wide.
    static func image(url base: String?, points: CGFloat, scale: CGFloat) -> URL? {
        guard let base, !base.isEmpty else { return nil }
        let pixels = Int((points * scale).rounded(.up))
        guard let width = ladder.first(where: { $0 >= pixels }) ?? ladder.last else { return nil }
        return URL(string: "\(base)/w\(width).webp")
    }

    /// A video a phone plays: MP4 (WebM is not played by AVFoundation).
    static func video(_ media: MediaUpsert?) -> URL? {
        guard let media, let base = media.url, media.contentType == "video/mp4" else { return nil }
        return URL(string: base)
    }
}

/// A media item that fills its frame. A placeholder in the theme's colors (stable per `seed`) shows
/// while it loads, offline, without a picture, and in golden tests.
struct MediaImage<Overlay: View>: View {
    let mediaId: String?
    var seed: String
    var fit: ContentMode = .fill
    @ViewBuilder var placeholderOverlay: () -> Overlay
    @Environment(\.content) private var content
    @Environment(\.remoteMediaEnabled) private var enabled
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?
    @State private var width: CGFloat = 0

    init(mediaId: String?, seed: String? = nil, fit: ContentMode = .fill, @ViewBuilder placeholderOverlay: @escaping () -> Overlay) {
        self.mediaId = mediaId
        self.seed = seed ?? mediaId ?? ""
        self.fit = fit
        self.placeholderOverlay = placeholderOverlay
    }

    private var url: URL? {
        guard width > 0 else { return nil }
        // The server's ladder of widths is the step: a resize asks for a new file only across one.
        return MediaURL.image(mediaId.flatMap { content.media[$0] }, points: width, scale: scale)
    }

    var body: some View {
        // A picture already in memory (a row scrolled back, a screen come back to) is drawn as it is.
        let image = image ?? (enabled ? url.flatMap(ImageCache.shared.cached) : nil)
        Color.clear
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().aspectRatio(contentMode: fit).transition(.opacity)
                } else if fit == .fill {
                    PlaceholderArt(seed: seed).overlay { placeholderOverlay() }
                } else {
                    placeholderOverlay()
                }
            }
            .clipped()
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .task(id: url) {
                guard enabled, let url else { return }
                if let held = ImageCache.shared.cached(url) {
                    self.image = held
                    return
                }
                let img = await ImageCache.shared.image(for: url)
                withAnimation(.easeOut(duration: 0.2)) { self.image = img }
            }
            .accessibilityLabel(mediaId.flatMap { content.media[$0]?.alt } ?? "")
            .accessibilityHidden(mediaId.flatMap { content.media[$0]?.alt }?.isEmpty ?? true)
    }
}

extension MediaImage where Overlay == EmptyView {
    init(mediaId: String?, seed: String? = nil, fit: ContentMode = .fill) {
        self.init(mediaId: mediaId, seed: seed, fit: fit) { EmptyView() }
    }
}

/// A picture from a plain https address: a markdown image that is not a media item. It takes the
/// picture's own proportions once loaded; a placeholder in the theme's colors (stable per address)
/// stands in while it loads, offline, and in golden tests.
struct URLImage: View {
    let url: URL?
    @Environment(\.remoteMediaEnabled) private var enabled
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image {
                Image(uiImage: image).resizable().aspectRatio(contentMode: .fit).transition(.opacity)
            } else {
                PlaceholderArt(seed: url?.absoluteString ?? "").aspectRatio(16 / 10, contentMode: .fit)
            }
        }
        .task(id: url) {
            guard enabled, let url else { return }
            let img = await ImageCache.shared.image(for: url)
            withAnimation(.easeOut(duration: 0.2)) { image = img }
        }
    }
}

/// A soft two-tone gradient from the theme, varied by a seed.
struct PlaceholderArt: View {
    let seed: String
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        let h = Self.hash(seed)
        let angle = Double(h % 360) * .pi / 180
        let mix = Double((h >> 9) % 100) / 100
        ZStack {
            LinearGradient(colors: [theme.colors.primary.opacity(0.85 - mix * 0.25), theme.colors.accent.opacity(0.6 + mix * 0.3)],
                           startPoint: UnitPoint(x: 0.5 + 0.5 * cos(angle), y: 0),
                           endPoint: UnitPoint(x: 0.5 - 0.5 * cos(angle), y: 1))
            Circle()
                .fill(.white.opacity(0.10))
                .scaleEffect(1.1)
                .offset(x: CGFloat(Int(h % 120)) - 60, y: CGFloat(Int((h >> 4) % 100)) - 30)
        }
        .accessibilityHidden(true)
    }

    /// FNV-1a, stable across launches (unlike `hashValue`).
    static func hash(_ s: String) -> UInt32 {
        var h: UInt32 = 2_166_136_261
        for b in s.utf8 { h = (h ^ UInt32(b)) &* 16_777_619 }
        return h
    }
}

/// A muted looping video over its poster (hero `video`). Without motion it is the poster alone.
struct LoopingVideo: View {
    let url: URL
    @Environment(\.remoteMediaEnabled) private var enabled
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        if enabled, theme.motion != .off { PlayerLayerView(url: url).accessibilityHidden(true) }
    }
}

private struct PlayerLayerView: UIViewRepresentable {
    let url: URL

    final class PlayerView: UIView {
        override static var layerClass: AnyClass { AVPlayerLayer.self }
        // swiftlint:disable:next force_cast - layerClass makes the layer this class.
        var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
        var looper: AVPlayerLooper?
    }

    func makeUIView(context: Context) -> PlayerView {
        let v = PlayerView()
        let player = AVQueuePlayer()
        player.isMuted = true
        player.preventsDisplaySleepDuringVideoPlayback = false
        v.looper = AVPlayerLooper(player: player, templateItem: AVPlayerItem(url: url))
        v.playerLayer.player = player
        v.playerLayer.videoGravity = .resizeAspectFill
        v.backgroundColor = .clear
        player.play()
        return v
    }

    func updateUIView(_ uiView: PlayerView, context: Context) {}

    static func dismantleUIView(_ uiView: PlayerView, coordinator: ()) {
        uiView.playerLayer.player?.pause()
    }
}

/// Initials for avatars without a photo.
func initials(_ name: String) -> String {
    let words = name.split(separator: " ").filter { $0.first?.isLetter ?? false }
    let letters = words.prefix(2).compactMap(\.first).map { String($0).uppercased() }
    return letters.isEmpty ? String(name.prefix(1)).uppercased() : letters.joined()
}
