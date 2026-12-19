import AVFoundation
import SwiftUI
import UIKit

/// Memory and disk cache for pictures. Media URLs change when the file does (CONTRACT.md, Media),
/// so a cached response never goes stale. Views asking for the same URL at once share one request,
/// which stops when the last of them has gone (a row scrolled away), so that what is on screen
/// never waits behind what no longer is.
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
    /// A request under way, and how many callers wait for it.
    private struct Load {
        var task: Task<UIImage?, Never>
        var waiting: Int
    }

    private var loading: [String: Load] = [:]
    /// Fetching ahead: the pictures asked for in this run of the app, those still to fetch, and
    /// how many fetches run.
    private var aheadKnown: Set<URL> = []
    private var aheadQueue: [URL] = []
    private var aheadRunning = 0
    private let session: URLSession

    /// `protocols` answer the requests instead of the network (tests).
    init(protocols: [AnyClass] = []) {
        let c = URLSessionConfiguration.default
        if !protocols.isEmpty { c.protocolClasses = protocols + (c.protocolClasses ?? []) }
        c.urlCache = URLCache(memoryCapacity: 16 << 20, diskCapacity: 200 << 20, directory: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appending(path: "Images"))
        c.requestCachePolicy = .returnCacheDataElseLoad
        c.timeoutIntervalForRequest = 20
        session = URLSession(configuration: c)
    }

    /// The picture at `url` when it is in memory: what a view draws at once, with no placeholder.
    nonisolated func cached(_ url: URL) -> UIImage? {
        memory.object(forKey: url.absoluteString as NSString)
    }

    /// The picture at `url`, from memory, the disk or the network. With `onlyStored`, never from
    /// the network: nil when the device does not hold it. Nil too when the caller's task is
    /// cancelled before the picture came.
    func image(for url: URL, onlyStored: Bool = false) async -> UIImage? {
        let key = url.absoluteString
        if let img = memory.object(forKey: key as NSString) { return img }
        let session = self.session
        var request = URLRequest(url: url)
        let img: UIImage?
        if onlyStored {
            // A read of the disk alone is not shared: a view that wants the network must not get its nil.
            request.cachePolicy = .returnCacheDataDontLoad
            img = await Self.load(request, in: session)
        } else {
            let task: Task<UIImage?, Never>
            if let load = loading[key] {
                task = load.task
                loading[key]?.waiting += 1
            } else {
                task = Task { await Self.load(request, in: session) }
                loading[key] = Load(task: task, waiting: 1)
            }
            img = await withTaskCancellationHandler { await task.value } onCancel: { Task { await self.left(key, task) } }
            if loading[key]?.task == task { ended(key) }
        }
        if let img { keep(img, for: url) }
        return img
    }

    private static func load(_ request: URLRequest, in session: URLSession) async -> UIImage? {
        guard let (data, resp) = try? await session.data(for: request),
              (resp as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false,
              let img = UIImage(data: data)
        else { return nil }
        return await img.byPreparingForDisplay() ?? img
    }

    /// A caller of the request `task` for `key` was cancelled: with no caller left it stops.
    private func left(_ key: String, _ task: Task<UIImage?, Never>) {
        guard var load = loading[key], load.task == task else { return }
        load.waiting -= 1
        if load.waiting > 0 {
            loading[key] = load
        } else {
            task.cancel()
            ended(key)
        }
    }

    /// The request for `key` is over. Once no view waits for a picture, fetching ahead goes on.
    private func ended(_ key: String) {
        loading[key] = nil
        if loading.isEmpty { runAhead() }
    }

    /// What stands in for the picture at `url` (a rendition of a media item) from memory, with no
    /// request: a rendition at least as wide, which the view shows as the picture itself
    /// (`covers`), else the widest narrower one, which it shows until the picture has loaded.
    nonisolated func held(renditionOf url: URL) -> (image: UIImage, covers: Bool)? {
        guard let wanted = MediaURL.width(of: url) else { return cached(url).map { ($0, true) } }
        let base = url.deletingLastPathComponent()
        let at = { (w: Int) in self.cached(MediaURL.rendition(base, width: w)) }
        for w in MediaVariants.widths where w >= wanted {
            if let img = at(w) { return (img, true) }
        }
        for w in MediaVariants.widths.reversed() where w < wanted {
            if let img = at(w) { return (img, false) }
        }
        return nil
    }

    /// Holds `image` as the picture at `url`, as if it had been loaded from there (tests).
    func keep(_ image: UIImage, for url: URL) {
        memory.setObject(image, forKey: url.absoluteString as NSString, cost: Self.cost(image))
    }

    /// Brings `urls` to the disk, in this order, a few at a time, so that they show without the
    /// network later. None starts while a view waits for a picture: what is on screen comes
    /// first. Nothing is decoded or kept in memory, a picture the disk holds costs no request,
    /// and Low Data Mode stops it. One that did not come is asked again by a later call.
    func fetchAhead(_ urls: [URL]) {
        for url in urls where aheadKnown.insert(url).inserted { aheadQueue.append(url) }
        runAhead()
    }

    private func runAhead() {
        while loading.isEmpty, aheadRunning < Self.aheadAtOnce, !aheadQueue.isEmpty {
            aheadRunning += 1
            let session = self.session
            Task(priority: .utility) { [weak self] in
                while let url = await self?.nextAhead() {
                    var request = URLRequest(url: url)
                    request.allowsConstrainedNetworkAccess = false
                    request.networkServiceType = .background
                    let got = (try? await session.data(for: request)).map { ($0.1 as? HTTPURLResponse)?.statusCode == 200 } ?? false
                    if !got { await self?.forgetAhead(url) }
                }
            }
        }
    }

    private static let aheadAtOnce = 4

    private func nextAhead() -> URL? {
        if aheadQueue.isEmpty || !loading.isEmpty {
            aheadRunning -= 1
            return nil
        }
        return aheadQueue.removeFirst()
    }

    private func forgetAhead(_ url: URL) { aheadKnown.remove(url) }

    private static func cost(_ image: UIImage) -> Int {
        image.cgImage.map { $0.bytesPerRow * $0.height } ?? Int(image.size.width * image.size.height * image.scale * image.scale * 4)
    }
}

/// Media addresses: `<url>/w<width>.webp` is the picture resized to one of the app's widths
/// (`MediaVariants.widths`, generated). Every view asks for one of them, so views of about the
/// same size show one file, which is loaded once.
enum MediaURL {
    /// A picture at least `points` wide on this screen, always a rendition: the server rasterises an
    /// SVG for it, and never enlarges a small source, so views scale what comes back. Nil when the
    /// item has no public address or is not a picture.
    static func image(_ media: MediaUpsert?, points: CGFloat, scale: CGFloat) -> URL? {
        guard let media, media.contentType.hasPrefix("image/") else { return nil }
        return image(url: media.url, points: points, scale: scale, sourceWidth: media.width)
    }

    /// The rendition of a picture at `url` (a media item's address) for a view `points` wide: the
    /// smallest of the app's widths that covers it, and none wider than the first that holds the
    /// whole picture (`sourceWidth`, its own width), as a wider one is the same pixels.
    static func image(url base: String?, points: CGFloat, scale: CGFloat, sourceWidth: Int? = nil) -> URL? {
        guard let base, !base.isEmpty, let address = URL(string: base) else { return nil }
        let pixels = Int((points * scale).rounded(.up))
        return rendition(address, width: MediaVariants.width(covering: min(pixels, sourceWidth ?? pixels)))
    }

    /// The smallest rendition of a picture: what lists show, and what is fetched ahead.
    static func thumbnail(_ media: MediaUpsert) -> URL? {
        image(media, points: 1, scale: 1)
    }

    /// What is fetched ahead of `media`, in order: the pictures in `wide` (media ids) as a view
    /// `points` wide shows them, then every picture's thumbnail.
    static func ahead(_ media: [String: MediaUpsert], wide: [String], points: CGFloat, scale: CGFloat) -> [URL] {
        wide.compactMap { image(media[$0], points: points, scale: scale) }
            + media.values.sorted { $0.id < $1.id }.compactMap(thumbnail)
    }

    static func rendition(_ base: URL, width: Int) -> URL {
        base.appending(path: "w\(width).webp")
    }

    /// The width a rendition's address names, nil for any other address.
    static func width(of url: URL) -> Int? {
        let name = url.lastPathComponent
        guard name.hasPrefix("w"), name.hasSuffix(".webp") else { return nil }
        return Int(name.dropFirst().dropLast(5))
    }

    /// A video a phone plays: MP4 (WebM is not played by AVFoundation).
    static func video(_ media: MediaUpsert?) -> URL? {
        guard let media, let base = media.url, media.contentType == "video/mp4" else { return nil }
        return URL(string: base)
    }
}

/// A media item that fills its frame. Until its picture has loaded it shows, in this order, a
/// rendition of it that is already in memory (a list's thumbnail under a detail's header), the
/// thumbnail when the disk holds it, the item's ThumbHash, and a placeholder in the theme's
/// colors (stable per `seed`), which is also what golden tests and an item without a picture show.
struct MediaImage<Overlay: View>: View {
    let mediaId: String?
    var seed: String
    var fit: ContentMode = .fill
    @ViewBuilder var placeholderOverlay: () -> Overlay
    @Environment(\.content) private var content
    @Environment(\.remoteMediaEnabled) private var enabled
    @Environment(\.displayScale) private var scale
    /// The picture loaded for `loadedFor`, sharp or a stand-in.
    @State private var image: UIImage?
    @State private var loadedFor: URL?
    @State private var width: CGFloat = 0

    init(mediaId: String?, seed: String? = nil, fit: ContentMode = .fill, @ViewBuilder placeholderOverlay: @escaping () -> Overlay) {
        self.mediaId = mediaId
        self.seed = seed ?? mediaId ?? ""
        self.fit = fit
        self.placeholderOverlay = placeholderOverlay
    }

    private var media: MediaUpsert? { mediaId.flatMap { content.media[$0] } }

    private var url: URL? {
        guard width > 0 else { return nil }
        // The app's few widths are the step: a resize asks for a new file only across one.
        return MediaURL.image(media, points: width, scale: scale)
    }

    var body: some View {
        let url = url
        // A picture already in memory (a row scrolled back, a screen come back to, the same
        // picture at another size) is drawn as it is.
        let drawn = (loadedFor == url ? image : nil) ?? (enabled ? url.flatMap { ImageCache.shared.held(renditionOf: $0)?.image } : nil)
        Color.clear
            .overlay {
                if let drawn {
                    Image(uiImage: drawn).resizable().aspectRatio(contentMode: fit).transition(.opacity)
                } else if let blur = ThumbHash.image(media?.thumbhash) {
                    Image(uiImage: blur).resizable().aspectRatio(contentMode: fit).accessibilityHidden(true)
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
                let cache = ImageCache.shared
                let held = cache.held(renditionOf: url)
                if let held {
                    image = held.image
                    loadedFor = url
                    if held.covers { return }
                }
                async let sharp = cache.image(for: url)
                // Nothing of it in memory: the thumbnail, when the disk has it, until the picture comes.
                if held == nil, let media, let small = MediaURL.thumbnail(media), small != url,
                   let stored = await cache.image(for: small, onlyStored: true), cache.cached(url) == nil, !Task.isCancelled {
                    withAnimation(.easeOut(duration: 0.2)) {
                        image = stored
                        loadedFor = url
                    }
                }
                guard let img = await sharp, !Task.isCancelled else { return }
                withAnimation(.easeOut(duration: 0.2)) {
                    image = img
                    loadedFor = url
                }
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

extension View {
    /// Fetches the pictures of `media` ahead (`ImageCache.fetchAhead`), whenever they change: each
    /// one's thumbnail, and those in `wide` (media ids) as wide as this view. Lists and the
    /// screens' first pictures then show on a network that has gone, or is slow.
    func fetchesPicturesAhead(_ media: [String: MediaUpsert], wide: [String], when on: Bool) -> some View {
        modifier(PicturesAhead(media: media, wide: wide, on: on))
    }
}

private struct PicturesAhead: ViewModifier {
    let media: [String: MediaUpsert]
    let wide: [String]
    let on: Bool
    @Environment(\.remoteMediaEnabled) private var enabled
    @Environment(\.displayScale) private var scale
    @State private var width: CGFloat = 0

    private struct Wanted: Equatable {
        var media: [String: MediaUpsert]
        var wide: [String]
        var width: CGFloat
        var on: Bool
    }

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .task(id: Wanted(media: media, wide: wide, width: width, on: on && enabled)) {
                guard on, enabled, width > 0 else { return }
                await ImageCache.shared.fetchAhead(MediaURL.ahead(media, wide: wide, points: width, scale: scale))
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
