import SwiftUI

// MARK: hero@1

/// The opening of a screen: a heading over a picture (`image`), the whole picture above the text
/// (`poster`), text alone (`minimal`), or over a silent looping video (`video`) whose picture is
/// what shows first and with Reduce Motion. A picture that opens the screen runs up under the bar
/// (`leadingTopInset`): taller by the bar's height, and shaded there for what the bar holds. Pulled
/// down past the top, that picture grows from its bottom edge to fill what the pull opens, as a
/// detail screen's does.
struct HeroBlockView: View {
    let block: HeroBlock
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.content) private var content
    @Environment(\.actions) private var actions
    @Environment(\.event) private var event
    @Environment(\.leadingTopInset) private var topInset
    @ScaledMetric(relativeTo: .largeTitle) private var titleSize: CGFloat = 34

    private var p: HeroProps { block.props }
    private var link: ResolvedLink? { ResolvedLink.resolve(p.link, content: content) }

    var body: some View {
        switch block.variant {
        case "minimal": minimal
        case "poster": poster
        case "video": overlay(video: true)
        default: overlay(video: false)
        }
    }

    /// The black behind the texts on a picture. `medium` is the least that keeps white text at
    /// 4.5:1 over a white picture: 0.55 black over white is #737373, 4.7:1 with white.
    private var shade: Double {
        switch p.shade {
        case .none?: 0
        case .light?: 0.3
        case .strong?: 0.8
        default: 0.55
        }
    }

    /// Under `medium` the texts over a picture carry a soft shadow, which is what a bright picture
    /// leaves them.
    private var softShadow: Bool { shade < 0.55 }

    /// The logo drawn in place of the heading: a media item that is a picture.
    private var logo: MediaUpsert? {
        p.logoId.flatMap { content.media[$0] }.flatMap { $0.contentType.hasPrefix("image/") ? $0 : nil }
    }

    /// What the logo is called: the heading, else the event's name.
    private var logoLabel: String {
        if let h = p.heading, !h.isEmpty { return h }
        return event.name ?? ""
    }

    private func heading(_ text: String, onImage: Bool) -> some View {
        Text(text)
            .font(theme.font(size: titleSize, weight: .heavy, .display))
            .foregroundStyle(onImage ? .white : theme.colors.text)
            .minimumScaleFactor(0.7)
            .accessibilityAddTraits(.isHeader)
    }

    /// The shadow of a text or a logo over a picture that is shaded less than `medium`.
    private func soft(_ view: some View, onImage: Bool) -> some View {
        view.shadow(color: .black.opacity(onImage && softShadow ? 0.5 : 0), radius: 4, y: 1)
    }

    private func texts(onImage: Bool) -> some View {
        VStack(alignment: .leading, spacing: theme.spacing(8)) {
            if let e = p.eyebrow, !e.isEmpty {
                soft(Text(e).font(theme.font(.subheadline, .semibold))
                    .foregroundStyle(onImage ? .white : theme.colors.primaryText), onImage: onImage)
            }
            if let logo {
                soft(HeroLogo(media: logo, label: logoLabel) { heading(logoLabel, onImage: onImage) }, onImage: onImage)
                    .padding(.vertical, theme.spacing(4))
            } else if let h = p.heading, !h.isEmpty {
                soft(heading(h, onImage: onImage), onImage: onImage)
            }
            if let t = p.text, !t.isEmpty {
                soft(Text(t).font(theme.font(.title3, .medium, .body))
                    .foregroundStyle(onImage ? .white : theme.colors.muted), onImage: onImage)
            }
            if let link {
                Button { actions.perform(link) } label: {
                    HStack(spacing: 6) {
                        Text(link.title)
                        Image(systemName: "arrow.forward").font(.subheadline.weight(.bold)).accessibilityHidden(true)
                    }
                    .font(theme.font(.headline))
                    .foregroundStyle(theme.colors.onPrimary)
                    .padding(.horizontal, 18)
                    .frame(minHeight: 46)
                    .background(theme.colors.primary, in: .capsule)
                }
                .buttonStyle(PressableStyle())
                .padding(.top, theme.spacing(6))
                .accessibilityIdentifier("hero.link.\(block.id)")
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func overlay(video: Bool) -> some View {
        texts(onImage: true)
            .padding(.horizontal, theme.margin + 4)
            .padding(.bottom, 28)
            .background(alignment: .bottom) { if shade > 0 { HeroScrim(shade: shade) } }
            .padding(.top, 80 + topInset)
        .frame(maxWidth: .infinity, minHeight: 420 + topInset, alignment: .bottomLeading)
        .clipped()
        .background {
            ZStack {
                MediaImage(mediaId: p.imageId, seed: block.id)
                if video, let url = MediaURL.video(p.videoId.flatMap { content.media[$0] }) {
                    LoopingVideo(url: url)
                }
                if topInset > 0 {
                    // Under the bar: the white of its title, its buttons and the status bar stays readable.
                    LinearGradient(stops: [.init(color: .black.opacity(0.55), location: 0), .init(color: .black.opacity(0.4), location: 0.6), .init(color: .clear, location: 1)],
                                   startPoint: .top, endPoint: .bottom)
                        .frame(height: topInset + 28)
                        .frame(maxHeight: .infinity, alignment: .top)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
            .clipped()
            .visualEffect { [topInset] picture, geo in
                // How far the top of a hero that opens the screen has been pulled below the
                // screen's: the picture grows by that much, so no background shows above it.
                let pulled = topInset > 0 ? max(0, geo.frame(in: .scrollView(axis: .vertical)).minY) : 0
                return picture.scaleEffect(geo.size.height > 0 ? (geo.size.height + pulled) / geo.size.height : 1, anchor: .bottom)
            }
        }
        .accessibilityElement(children: .contain)
    }

    /// The poster's picture whole, never cropped (a poster's own words run to its edges): at its
    /// own ratio, at most 560 points high, 4:5 while its size is unknown.
    private var poster: some View {
        VStack(alignment: .leading, spacing: theme.spacing(16)) {
            MediaImage(mediaId: p.imageId, seed: block.id)
                .aspectRatio(posterRatio, contentMode: .fit)
                .frame(maxHeight: 560, alignment: .leading)
                .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
            texts(onImage: false)
        }
        .padding(.horizontal, inset)
    }

    private var posterRatio: CGFloat {
        guard let m = p.imageId.flatMap({ content.media[$0] }), let w = m.width, let h = m.height, w > 0, h > 0 else { return 4 / 5 }
        return CGFloat(w) / CGFloat(h)
    }

    private var minimal: some View {
        texts(onImage: false)
            .padding(.horizontal, inset)
            .padding(.top, theme.spacing(8))
    }
}

/// A hero's logo where its heading would be, at its own ratio within 280 by 140 points and never
/// wider than the line, named by `label` as the heading it stands for. The heading text shows while
/// the picture loads, offline, and when it fails.
private struct HeroLogo<Fallback: View>: View {
    let media: MediaUpsert
    let label: String
    @ViewBuilder var fallback: () -> Fallback
    @Environment(\.remoteMediaEnabled) private var enabled
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?

    static var maxWidth: CGFloat { 280 }
    static var maxHeight: CGFloat { 140 }

    var body: some View {
        Group {
            if let image, image.size.width > 0, image.size.height > 0 {
                LogoBox(ratio: ratio(of: image), maxWidth: Self.maxWidth, maxHeight: Self.maxHeight) {
                    Image(uiImage: image).resizable().aspectRatio(contentMode: .fit)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
                .accessibilityAddTraits(.isHeader)
                .transition(.opacity)
            } else {
                fallback()
            }
        }
        .task(id: media.id) {
            // The rendition for the widest the box gets: the server rasterises an SVG.
            guard enabled, let url = MediaURL.image(media, points: Self.maxWidth, scale: scale) else { return }
            let img = await ImageCache.shared.image(for: url)
            withAnimation(.easeOut(duration: 0.2)) { image = img }
        }
    }

    /// The media item's own ratio, else the picture's.
    private func ratio(of image: UIImage) -> CGFloat {
        if let w = media.width, let h = media.height, w > 0, h > 0 { return CGFloat(w) / CGFloat(h) }
        return image.size.width / image.size.height
    }
}

/// The largest size of `ratio` within `maxWidth` (or the width offered, when less) by `maxHeight`.
private struct LogoBox: Layout {
    let ratio: CGFloat
    let maxWidth: CGFloat
    let maxHeight: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = min(proposal.width ?? maxWidth, maxWidth, maxHeight * ratio)
        return CGSize(width: width, height: width / ratio)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for view in subviews { view.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size)) }
    }
}

/// The shade behind a hero's texts: at least `shade` black under every line, darkening a little to
/// the bottom edge, and easing out over `fade` points above the first line, so the rest of the
/// picture keeps its light.
private struct HeroScrim: View {
    let shade: Double
    static let fade: CGFloat = 140

    var body: some View {
        VStack(spacing: 0) {
            // An eased ramp: a straight one shows a band where it meets the solid part.
            LinearGradient(stops: [0, 0.25, 0.5, 0.75, 1].map { x in
                .init(color: .black.opacity(shade * x * x * (3 - 2 * x)), location: x)
            }, startPoint: .top, endPoint: .bottom)
                .frame(height: Self.fade)
            LinearGradient(colors: [.black.opacity(shade), .black.opacity(shade + 0.1)], startPoint: .top, endPoint: .bottom)
        }
        .padding(.top, -Self.fade)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

// MARK: richText@1

struct RichTextBlockView: View {
    let block: RichTextBlock
    @Environment(\.blockInset) private var inset
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        let body = (block.props.body ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        let centered = block.variant == "centered"
        if !body.isEmpty || !(block.props.heading ?? "").isEmpty {
            VStack(alignment: centered ? .center : .leading, spacing: theme.spacing(10)) {
                if let h = block.props.heading, !h.isEmpty {
                    Text(h).font(theme.font(.title2, .bold)).foregroundStyle(theme.colors.text)
                        .multilineTextAlignment(centered ? .center : .leading)
                        .frame(maxWidth: .infinity, alignment: centered ? .center : .leading)
                        .accessibilityAddTraits(.isHeader)
                }
                if !body.isEmpty { MarkdownText(markdown: body, alignment: centered ? .center : .leading) }
            }
            .padding(.horizontal, inset)
        }
    }
}

// MARK: image@1

/// One picture, a grid or a carousel. The alt text is each media item's own.
struct ImageBlockView: View {
    let block: ImageBlock
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.content) private var content

    var body: some View {
        let items = block.props.items
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                switch block.variant {
                case "grid":
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10, alignment: .top), GridItem(.flexible(), spacing: 10, alignment: .top)], spacing: 10) {
                        ForEach(items, id: \.id) { figure($0, ratio: 1, among: items) }
                    }
                    .padding(.horizontal, inset)
                case "carousel":
                    ScrollView(.horizontal, showsIndicators: false) {
                        LazyHStack(spacing: 12) {
                            ForEach(items, id: \.id) { figure($0, ratio: 4 / 3, among: items).containerRelativeFrame(.horizontal) { w, _ in w - inset * 2 - 24 } }
                        }
                        .scrollTargetLayout()
                    }
                    .scrollTargetBehavior(.viewAligned)
                    .contentMargins(.horizontal, inset, for: .scrollContent)
                default:
                    ForEach(items, id: \.id) { figure($0, ratio: ratio(of: $0), among: items).padding(.horizontal, inset) }
                }
            }
        }
    }

    private func ratio(of item: ImageBlockItem) -> CGFloat {
        guard let m = content.media[item.imageId], let w = m.width, let h = m.height, w > 0, h > 0 else { return 3 / 2 }
        return min(3, max(0.5, CGFloat(w) / CGFloat(h)))
    }

    private func figure(_ item: ImageBlockItem, ratio: CGFloat, among items: [ImageBlockItem]) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            MediaImage(mediaId: item.imageId, seed: item.id)
                .aspectRatio(ratio, contentMode: .fit)
                .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                .opensPicture(item.imageId, among: items.map(\.imageId))
            if let c = item.caption, !c.isEmpty {
                Text(c).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
            }
        }
    }
}

// MARK: button@1

/// One button; nothing when its link does not resolve.
struct ButtonBlockView: View {
    let block: ButtonBlock
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.content) private var content
    @Environment(\.actions) private var actions

    var body: some View {
        if let link = ResolvedLink.resolve(block.props.link, content: content) {
            Button { actions.perform(link) } label: {
                ActionLabel(title: link.title, secondary: block.variant == "secondary", opensPage: link.opensPage)
            }
            .buttonStyle(PressableStyle())
            .padding(.horizontal, inset)
            .accessibilityIdentifier("button.\(block.id)")
        }
    }
}

/// The filled or tinted label of a block's button.
struct ActionLabel: View {
    let title: String
    var secondary = false
    /// It opens a web page: an arrow out after the title.
    var opensPage = false
    @Environment(\.odeonTheme) private var theme

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: min(theme.smallRadius + 6, 26), style: .continuous)
        HStack(spacing: 6) {
            Text(title)
            if opensPage {
                Image(systemName: "arrow.up.forward").font(.subheadline.weight(.bold)).accessibilityHidden(true)
            }
        }
            .font(theme.font(.headline))
            .multilineTextAlignment(.center)
            .foregroundStyle(secondary ? theme.colors.primaryText : theme.colors.onPrimary)
            .padding(.horizontal, 16)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(secondary ? AnyShapeStyle(theme.colors.primaryText.opacity(theme.colorScheme == .dark ? 0.2 : 0.1)) : AnyShapeStyle(theme.colors.primary), in: shape)
    }
}

// MARK: linkList@1

/// Links as rows or as buttons; one that does not resolve is left out.
struct LinkListBlockView: View {
    let block: LinkListBlock
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.content) private var content
    @Environment(\.actions) private var actions

    var body: some View {
        let links = block.props.items.compactMap { item in ResolvedLink.resolve(item.link, content: content).map { (item.id, $0) } }
        if !links.isEmpty {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                if block.variant == "buttons" {
                    VStack(spacing: 10) {
                        ForEach(links, id: \.0) { _, link in
                            Button { actions.perform(link) } label: { ActionLabel(title: link.title, secondary: true, opensPage: link.opensPage) }
                                .buttonStyle(PressableStyle())
                        }
                    }
                    .padding(.horizontal, inset)
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(links.enumerated()), id: \.element.0) { i, pair in
                            Button { actions.perform(pair.1) } label: {
                                HStack(spacing: 12) {
                                    if case .browser(let url) = pair.1.destination, content.logoDevToken != nil,
                                       LinkLogos.domain(url.absoluteString) != nil {
                                        LinkLogo(url: url.absoluteString) {
                                            Image(systemName: "globe").foregroundStyle(theme.colors.muted)
                                        }
                                    }
                                    Text(pair.1.title).font(theme.font(.body, .medium)).foregroundStyle(theme.colors.text)
                                        .multilineTextAlignment(.leading)
                                    Spacer(minLength: 8)
                                    Image(systemName: pair.1.systemImage).font(.footnote.weight(.semibold))
                                        .foregroundStyle(theme.colors.muted)
                                        .accessibilityHidden(true)
                                }
                                .padding(.horizontal, 16)
                                .frame(minHeight: 50)
                            }
                            .buttonStyle(PressableStyle())
                            if i < links.count - 1 { RowDivider() }
                        }
                    }
                    .odeonCard()
                    .padding(.horizontal, inset)
                }
            }
        }
    }
}

// MARK: cards@1

/// Cards with a picture, a heading, a text and a link, as a grid or a list.
struct CardsBlockView: View {
    let block: CardsBlock
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.content) private var content
    @Environment(\.actions) private var actions
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let items = block.props.items
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                if block.variant == "list" {
                    VStack(spacing: 10) { ForEach(items, id: \.id) { row($0) } }
                        .padding(.horizontal, inset)
                } else {
                    CardGrid(items: items, id: \.id, columns: typeSize.isAccessibilitySize ? 1 : 2) { card($0) }
                        .padding(.horizontal, inset)
                }
            }
        }
    }

    @ViewBuilder private func tappable(_ item: CardsBlockItem, @ViewBuilder _ label: () -> some View) -> some View {
        if let link = ResolvedLink.resolve(item.link, content: content) {
            Button { actions.perform(link) } label: { label() }
                .buttonStyle(PressableStyle())
                .accessibilityHint(link.title)
        } else {
            label()
        }
    }

    private func card(_ item: CardsBlockItem) -> some View {
        tappable(item) {
            VStack(alignment: .leading, spacing: 0) {
                if item.imageId != nil {
                    MediaImage(mediaId: item.imageId, seed: item.id).aspectRatio(4 / 3, contentMode: .fit)
                }
                texts(item).padding(12)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
            .odeonCard()
        }
    }

    private func row(_ item: CardsBlockItem) -> some View {
        tappable(item) {
            HStack(alignment: .top, spacing: 12) {
                if item.imageId != nil {
                    MediaImage(mediaId: item.imageId, seed: item.id)
                        .frame(width: 84, height: 84)
                        .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                }
                texts(item)
                Spacer(minLength: 0)
            }
            .padding(12)
            .odeonCard()
        }
    }

    private func texts(_ item: CardsBlockItem) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            if let h = item.heading, !h.isEmpty {
                Text(h).font(theme.font(.headline)).foregroundStyle(theme.colors.text).multilineTextAlignment(.leading)
            }
            if let b = item.body, !b.isEmpty {
                Text(MarkdownText.excerpt(b, limit: 220)).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                    .multilineTextAlignment(.leading)
            }
            if let link = ResolvedLink.resolve(item.link, content: content) {
                Text(link.title).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.primaryText).padding(.top, 2)
            }
        }
    }
}

// MARK: video@1

/// A YouTube or Vimeo video, from the address a visitor would share. Nothing loads from the video
/// host until the person taps play; then the privacy-friendly player plays in place. Any other
/// https address is a link to the in-app browser.
struct VideoBlockView: View {
    let block: VideoBlock
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t
    @State private var playing = false

    var body: some View {
        if let url = URL(string: block.props.url), url.scheme == "https" {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                if let player = Self.playerURL(url) {
                    ZStack {
                        if playing {
                            WebFrame(url: player)
                        } else {
                            Button { playing = true } label: {
                                ZStack {
                                    PlaceholderArt(seed: block.id)
                                    Image(systemName: "play.fill")
                                        .font(.system(size: 24, weight: .bold))
                                        .foregroundStyle(.white)
                                        .frame(width: 64, height: 64)
                                        .background(.black.opacity(0.45), in: .circle)
                                }
                            }
                            .buttonStyle(PressableStyle())
                            .accessibilityLabel(t("app.video.play"))
                            .accessibilityIdentifier("video.\(block.id)")
                        }
                    }
                    .aspectRatio(16 / 9, contentMode: .fit)
                    .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                    .padding(.horizontal, inset)
                } else {
                    Button { actions.browse(url) } label: { ActionLabel(title: t("app.video.watch"), secondary: true) }
                        .buttonStyle(PressableStyle())
                        .padding(.horizontal, inset)
                }
            }
        }
    }

    /// The embeddable player address, as the website builds it (`youtube-nocookie.com`, Vimeo with
    /// `dnt=1`), or nil for any other address.
    static func playerURL(_ url: URL) -> URL? {
        let host = (url.host() ?? "").replacingOccurrences(of: #"^(www|m)\."#, with: "", options: .regularExpression)
        let segments = url.pathComponents.filter { $0 != "/" }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if ["youtu.be", "youtube.com", "youtube-nocookie.com"].contains(host) {
            let id: String? = host == "youtu.be" ? segments.first
                : segments.first == "watch" ? query.first { $0.name == "v" }?.value
                : ["embed", "shorts", "live"].contains(segments.first ?? "") && segments.count > 1 ? segments[1] : nil
            guard let id, id.range(of: #"^[\w-]{11}$"#, options: .regularExpression) != nil else { return nil }
            return URL(string: "https://www.youtube-nocookie.com/embed/\(id)?playsinline=1&autoplay=1")
        }
        if host == "vimeo.com" || host == "player.vimeo.com" {
            let rest = host == "vimeo.com" ? segments : (segments.first == "video" ? Array(segments.dropFirst()) : [])
            guard let id = rest.first, id.allSatisfy(\.isNumber) else { return nil }
            var s = "https://player.vimeo.com/video/\(id)?dnt=1&autoplay=1"
            if let key = rest.count > 1 ? rest[1] : query.first(where: { $0.name == "h" })?.value { s += "&h=\(key)" }
            return URL(string: s)
        }
        return nil
    }
}
