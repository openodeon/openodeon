//! Logos of the sites links lead to: the address of the logo.dev image of a link's site. The
//! apps run this module through UniFFI; `packages/schema/src/link-logo.ts` is the same rule for
//! the web, and `packages/schema/vectors/link-logos.json` holds both.
//!
//! A logo is named by a domain. A host of a known service is named by the service's domain
//! (`youtu.be` by `youtube.com`, `open.spotify.com` by `spotify.com`), any other by itself
//! without `www.` or `m.`. Only an install with a logo.dev publishable key has logos.

/// Hosts that stand for a service, their subdomains included, and the domain its logo is
/// under. The table is also in `packages/schema/src/link-logo.ts`: a service added here is
/// added there, and to the vectors.
const SERVICES: &[(&str, &[&str])] = &[
    (
        "music.apple.com",
        &["music.apple.com", "itunes.apple.com", "apple.co"],
    ),
    ("music.youtube.com", &["music.youtube.com"]),
    ("youtube.com", &["youtube.com", "youtu.be"]),
    ("instagram.com", &["instagram.com", "instagr.am"]),
    ("facebook.com", &["facebook.com", "fb.com", "fb.me", "m.me"]),
    ("tiktok.com", &["tiktok.com"]),
    ("x.com", &["x.com", "twitter.com"]),
    ("spotify.com", &["spotify.com", "spotify.link"]),
    ("soundcloud.com", &["soundcloud.com", "snd.sc"]),
    ("bandcamp.com", &["bandcamp.com"]),
    ("deezer.com", &["deezer.com", "deezer.page.link"]),
    ("tidal.com", &["tidal.com"]),
    ("ra.co", &["ra.co", "residentadvisor.net"]),
    ("mixcloud.com", &["mixcloud.com"]),
    ("beatport.com", &["beatport.com"]),
    ("linkedin.com", &["linkedin.com", "lnkd.in"]),
    ("whatsapp.com", &["whatsapp.com", "wa.me"]),
    ("telegram.org", &["t.me", "telegram.me", "telegram.org"]),
    ("threads.net", &["threads.net", "threads.com"]),
    ("bsky.app", &["bsky.app"]),
    ("discord.com", &["discord.com", "discord.gg"]),
    ("twitch.tv", &["twitch.tv"]),
    ("snapchat.com", &["snapchat.com"]),
    ("pinterest.com", &["pinterest.com", "pin.it"]),
    ("vimeo.com", &["vimeo.com"]),
    ("wikipedia.org", &["wikipedia.org"]),
];

/// The pixels of the image asked for: enough for a 24 px logo at three device pixels per pixel.
pub const SIZE: u32 = 64;

/// A host name logo.dev can be asked about: two labels or more of lowercase letters, digits
/// and hyphens, of 1 to 63 characters, that neither start nor end with a hyphen; the last one
/// of two characters or more, starting with a letter.
fn is_domain(host: &str) -> bool {
    let label = |l: &str| {
        (1..=63).contains(&l.len())
            && !l.starts_with('-')
            && !l.ends_with('-')
            && l.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    };
    let mut labels = host.split('.');
    let last = labels.next_back().unwrap_or("");
    let mut rest = labels.peekable();
    rest.peek().is_some()
        && rest.all(label)
        && label(last)
        && last.len() >= 2
        && last.as_bytes()[0].is_ascii_lowercase()
}

/// The domain a web address's logo is under, or `None` when it has none: not an `http(s)`
/// address, or a host that is not a public name (`localhost`, an IP address).
pub fn domain(url: &str) -> Option<String> {
    let url = url.trim();
    let rest = ["https://", "http://"].iter().find_map(|scheme| {
        let head = url.get(..scheme.len())?;
        head.eq_ignore_ascii_case(scheme)
            .then(|| &url[scheme.len()..])
    })?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    // Without the user before `@` and the port after `:` (an IPv6 host fails below).
    let host = authority.rsplit('@').next().unwrap_or(authority);
    let host = host.split(':').next().unwrap_or(host).to_ascii_lowercase();
    let host = ["www.", "m."]
        .iter()
        .find_map(|prefix| host.strip_prefix(prefix))
        .unwrap_or(&host);
    if !is_domain(host) {
        return None;
    }
    let service = SERVICES.iter().find(|(_, hosts)| {
        hosts.iter().any(|h| {
            host == *h
                || host
                    .strip_suffix(h)
                    .is_some_and(|before| before.ends_with('.'))
        })
    });
    Some(service.map_or(host, |(domain, _)| domain).to_owned())
}

/// The address of the logo of a web address's site, or `None` without a key or a domain.
/// `dark` asks for the logo drawn for a dark background. A site logo.dev has no logo of
/// answers 404, so a client shows nothing, or its own icon, instead of a made-up monogram.
pub fn url(token: Option<&str>, link: &str, dark: bool) -> Option<String> {
    let token = token.filter(|t| !t.is_empty())?;
    let domain = domain(link)?;
    // A key is letters, digits, `-` and `_`; anything else is escaped.
    let mut key = String::with_capacity(token.len());
    for b in token.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'*') {
            key.push(b as char);
        } else {
            key.push_str(&format!("%{b:02X}"));
        }
    }
    let theme = if dark { "dark" } else { "light" };
    Some(format!(
        "https://img.logo.dev/{domain}?token={key}&size={SIZE}&format=png&theme={theme}&fallback=404"
    ))
}
