import OpenodeonCore
import SwiftUI
import UIKit

/// Logos of the sites links lead to: the address of the logo.dev image of a link's site. The
/// rules are the Rust core's (`linkLogoDomain`, `linkLogoUrl`), the ones the website and Android
/// follow.
///
/// A logo is named by a domain. A host of a known service is named by the service's domain
/// (`youtu.be` by `youtube.com`, `open.spotify.com` by `spotify.com`), any other by itself without
/// `www.` or `m.`. Only an install with a logo.dev publishable key has logos: its snapshots carry
/// the key as `logoDevToken`, and without it the app asks logo.dev for nothing.
enum LinkLogos {
    /// The domain a web address's logo is under, or nil when it has none: not an `http(s)` address,
    /// or a host that is not a public name (`localhost`, an IP address).
    static func domain(_ url: String) -> String? { linkLogoDomain(url: url) }

    /// The address of the logo of a web address's site, or nil without a key or a domain. `dark`
    /// asks for the logo drawn for a dark background. A site logo.dev has no logo of answers 404.
    static func url(token: String?, link: String, dark: Bool) -> URL? {
        linkLogoUrl(token: token, link: link, dark: dark).flatMap(URL.init(string:))
    }
}

/// The logo of the site a web link leads to, in a square of `size` points, through the shared
/// picture cache. `fallback` shows instead while it loads, when logo.dev has none, offline,
/// without the install's key and in golden tests. Decorative: the caller names the link.
struct LinkLogo<Fallback: View>: View {
    let url: String
    var size: CGFloat = 24
    @ViewBuilder var fallback: () -> Fallback
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.remoteMediaEnabled) private var enabled
    @State private var image: UIImage?

    private var logo: URL? {
        enabled ? LinkLogos.url(token: content.logoDevToken, link: url, dark: theme.colorScheme == .dark) : nil
    }

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFit()
                    .clipShape(.rect(cornerRadius: size * 0.22, style: .continuous))
                    .transition(.opacity)
            } else {
                fallback()
            }
        }
        .frame(width: size, height: size)
        .task(id: logo) {
            guard let logo else {
                image = nil
                return
            }
            let loaded = await ImageCache.shared.image(for: logo)
            withAnimation(.easeOut(duration: 0.2)) { image = loaded }
        }
        .accessibilityHidden(true)
    }
}

extension LinkLogo where Fallback == EmptyView {
    init(url: String, size: CGFloat = 24) {
        self.init(url: url, size: size) { EmptyView() }
    }
}
