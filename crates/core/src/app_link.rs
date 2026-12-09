//! Where an address that opens the app leads (CONTRACT.md, "App links"): a deep link in the
//! build's URL scheme, `<scheme>://<target>`, or an app link on one of its hosts,
//! `https://<host><linkPath>[/<target>]`. The apps run this module through UniFFI;
//! `packages/schema/src/app-link.ts` is the server's reading of a target, which refuses what it
//! does not allow, and `packages/schema/vectors/app-links.json` holds both.
//!
//! A target is `session/<id>`, `activity/<id>`, `participant/<id>`, `place/<id>`,
//! `article/<id>`, `screen/<id>`, `collection/<key>/<id>`, `map[/<mapId>][?feature=<id>]`,
//! `order/<token>`, `ticket/<token>` or, in the scheme only, `settings`.
//!
//! - Path segments are percent-decoded once and empty ones dropped; the kind is read in any
//!   case; the query is ignored but for a map's first `feature`; a fragment is dropped.
//! - The scheme refuses what the grammar does not allow: extra segments, an id, a key or a
//!   feature that is not one, a malformed escape, an unknown kind, no target at all.
//! - An app link always opens the app. A target the grammar refuses opens the closest parent
//!   it allows (`session/<id>/<more>` is the session), else the home. `settings` is not a
//!   target of the web.
//! - `order` and `ticket` carry a buyer's secret token. One whose token is not a token of its
//!   kind is a bad claim in either form, never a parent or the home.

/// The entities a target names by id.
pub const ENTITIES: [&str; 5] = ["session", "activity", "participant", "place", "article"];

/// Whether a claim is of an order or of one ticket.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClaimKind {
    Order,
    Ticket,
}

/// What an access token names.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AccessKind {
    /// `{orderId}.{mac}`
    Order,
    /// `{ticketId}.v.{mac}`
    View,
    /// `{ticketId}.m.{mac}`
    Manage,
}

/// What an address opens.
#[derive(Clone, PartialEq, Eq)]
pub enum Target {
    /// The app where it is: an app link with no target, or with one nothing is read of.
    Home,
    /// One of [`ENTITIES`], by id.
    Entity {
        entity: &'static str,
        id: String,
    },
    Screen {
        id: String,
    },
    /// An item of a custom collection.
    Collection {
        key: String,
        id: String,
    },
    /// A map (`None`: the edition's), on a feature.
    Map {
        map_id: Option<String>,
        feature: Option<String>,
    },
    Settings,
    /// A buyer's link, which the app claims. The token is a secret.
    Claim {
        kind: ClaimKind,
        token: String,
    },
    /// `order/…` or `ticket/…` whose token is not one.
    BadClaim {
        kind: ClaimKind,
    },
}

impl Target {
    /// Whether the target carries a buyer's secret link, a good one or not: never recorded,
    /// never taken from a link claim or an install referrer.
    pub fn is_claim(&self) -> bool {
        matches!(self, Target::Claim { .. } | Target::BadClaim { .. })
    }
}

/// A token never reaches a log.
impl std::fmt::Debug for Target {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Target::Home => f.write_str("Home"),
            Target::Entity { entity, id } => write!(f, "Entity({entity}, {id})"),
            Target::Screen { id } => write!(f, "Screen({id})"),
            Target::Collection { key, id } => write!(f, "Collection({key}, {id})"),
            Target::Map { map_id, feature } => write!(f, "Map({map_id:?}, {feature:?})"),
            Target::Settings => f.write_str("Settings"),
            Target::Claim { kind, .. } => write!(f, "Claim({kind:?})"),
            Target::BadClaim { kind } => write!(f, "BadClaim({kind:?})"),
        }
    }
}

/// An item's id in a link: 1 to 64 ASCII letters, digits, `-` and `_`.
pub fn is_id(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// A custom collection's key: a slug, `[a-z0-9]+(-[a-z0-9]+)*`, at most 64 characters.
pub fn is_collection_key(s: &str) -> bool {
    s.len() <= 64
        && s.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

/// A map feature's id: a feature's, or `place:<placeId>` for a place drawn without one.
pub fn is_feature_id(s: &str) -> bool {
    is_id(s.strip_prefix("place:").unwrap_or(s))
}

/// What an access token of an order or a ticket names: `{orderId}.{mac}`,
/// `{ticketId}.v.{mac}` or `{ticketId}.m.{mac}`, the id a lowercase uuid and the MAC 22
/// base64url characters. `None` for anything else.
pub fn access_kind(token: &str) -> Option<AccessKind> {
    let mut parts = token.split('.');
    let (id, second, third) = (parts.next()?, parts.next()?, parts.next());
    if parts.next().is_some() || !is_lowercase_uuid(id) {
        return None;
    }
    let (kind, mac) = match (second, third) {
        (mac, None) => (AccessKind::Order, mac),
        ("v", Some(mac)) => (AccessKind::View, mac),
        ("m", Some(mac)) => (AccessKind::Manage, mac),
        _ => return None,
    };
    (mac.len() == 22 && is_id(mac)).then_some(kind)
}

fn is_lowercase_uuid(s: &str) -> bool {
    s.len() == 36
        && s.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_digit() || (b'a'..=b'f').contains(&b),
        })
}

/// Percent-decoding as UTF-8, once (`%2561` is `%61`; `+` stays `+`). `None` for a malformed
/// escape or bytes that are not UTF-8.
fn decode(s: &str) -> Option<String> {
    if !s.contains('%') {
        return Some(s.to_owned());
    }
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = bytes.get(i + 1..i + 3)?;
            if !hex.iter().all(u8::is_ascii_hexdigit) {
                return None;
            }
            out.push(u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The kind of claim a target's first segment, still encoded, names in any case.
fn claim_kind(head: &str) -> Option<ClaimKind> {
    match decode(head)?.to_ascii_lowercase().as_str() {
        "order" => Some(ClaimKind::Order),
        "ticket" => Some(ClaimKind::Ticket),
        _ => None,
    }
}

/// A target split into its path segments, still encoded and without the empty ones, and its
/// query. The fragment is dropped.
fn split(target: &str) -> (Vec<&str>, &str) {
    let target = target.split('#').next().unwrap_or("");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    (path.split('/').filter(|s| !s.is_empty()).collect(), query)
}

/// The value of the query's first `feature`, decoded. `Err` when its escapes are malformed.
fn feature_of(query: &str) -> Result<Option<String>, ()> {
    for pair in query.split('&') {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        if decode(name).as_deref() == Some("feature") {
            return decode(value).map(Some).ok_or(());
        }
    }
    Ok(None)
}

/// What the grammar reads of exactly these segments. `None` for what it refuses, and for no
/// segment at all.
fn read(segments: &[&str], query: &str) -> Option<Target> {
    let head = *segments.first()?;
    // A buyer's link, whatever follows its kind: its token, or a link that is not valid.
    if let Some(kind) = claim_kind(head) {
        let token = match segments {
            [_, token] => decode(token),
            _ => None,
        };
        let fits = |token: &String| {
            access_kind(token)
                .is_some_and(|a| (a == AccessKind::Order) == (kind == ClaimKind::Order))
        };
        return Some(match token.filter(fits) {
            Some(token) => Target::Claim { kind, token },
            None => Target::BadClaim { kind },
        });
    }
    let parts: Vec<String> = segments.iter().map(|s| decode(s)).collect::<Option<_>>()?;
    let head = parts[0].to_ascii_lowercase();
    let rest = &parts[1..];
    match (head.as_str(), rest) {
        ("settings", []) => Some(Target::Settings),
        ("map", [] | [_]) => {
            let map_id = rest.first().cloned();
            if map_id.as_deref().is_some_and(|id| !is_id(id)) {
                return None;
            }
            let feature = feature_of(query).ok()?.filter(|f| !f.is_empty());
            if feature.as_deref().is_some_and(|f| !is_feature_id(f)) {
                return None;
            }
            Some(Target::Map { map_id, feature })
        }
        ("screen", [id]) if is_id(id) => Some(Target::Screen { id: id.clone() }),
        ("collection", [key, id]) if is_collection_key(key) && is_id(id) => {
            Some(Target::Collection {
                key: key.clone(),
                id: id.clone(),
            })
        }
        (kind, [id]) if is_id(id) => {
            let entity = ENTITIES.into_iter().find(|e| *e == kind)?;
            Some(Target::Entity {
                entity,
                id: id.clone(),
            })
        }
        _ => None,
    }
}

/// What follows `<scheme>://`: the target the grammar allows, else `None`.
pub fn parse_scheme_target(target: &str) -> Option<Target> {
    let (segments, query) = split(target);
    read(&segments, query)
}

/// What follows an app link's path and its slash: the target, else the closest parent the
/// grammar allows, else the home. Never `Settings`.
pub fn parse_web_target(target: &str) -> Target {
    let (segments, query) = split(target);
    if segments
        .first()
        .is_some_and(|head| claim_kind(head).is_some())
    {
        return read(&segments, query).unwrap_or(Target::Home);
    }
    (1..=segments.len())
        .rev()
        .filter_map(|count| read(&segments[..count], query))
        .find(|target| *target != Target::Settings)
        .unwrap_or(Target::Home)
}

/// A target handed over outside an address: the one a link claim answers, or an install
/// referrer's. Read as an app link's. `None` when it is empty, is an address of its own (a
/// scheme, `//host`), or carries a buyer's link, which is never handed over this way.
pub fn parse_claimed_target(target: &str) -> Option<Target> {
    let before = target.split(['/', '?', '#']).next().unwrap_or("");
    if target.is_empty() || target.starts_with("//") || before.contains(':') {
        return None;
    }
    Some(parse_web_target(target)).filter(|t| !t.is_claim())
}

/// Percent-encoding of everything but letters, digits, `-`, `_`, `.` and `~`.
fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A target as written in an address, after `<scheme>://` or an app link's path and its
/// slash: the one form every reader takes back as the same target. "" for the home; `None`
/// for a bad claim, which has no address.
pub fn format_target(target: &Target) -> Option<String> {
    Some(match target {
        Target::Home => String::new(),
        Target::Settings => "settings".to_owned(),
        Target::Entity { entity, id } => format!("{entity}/{}", encode(id)),
        Target::Screen { id } => format!("screen/{}", encode(id)),
        Target::Collection { key, id } => format!("collection/{}/{}", encode(key), encode(id)),
        Target::Map { map_id, feature } => {
            let mut out = "map".to_owned();
            if let Some(id) = map_id {
                out.push('/');
                out.push_str(&encode(id));
            }
            if let Some(feature) = feature.as_deref().filter(|f| !f.is_empty()) {
                out.push_str("?feature=");
                out.push_str(&encode(feature));
            }
            out
        }
        Target::Claim { kind, token } => {
            let kind = match kind {
                ClaimKind::Order => "order",
                ClaimKind::Ticket => "ticket",
            };
            format!("{kind}/{}", encode(token))
        }
        Target::BadClaim { .. } => return None,
    })
}

/// The addresses a build answers: its URL scheme, and the https hosts (the canonical one
/// first) with the path app links live under (`/app`, or `/app/<eventId>`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Build {
    pub scheme: Option<String>,
    pub hosts: Vec<String>,
    pub path: String,
}

/// `s` without `prefix`, compared without ASCII case.
fn strip_prefix_no_case<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    let head = s.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix)
        .then(|| &s[prefix.len()..])
}

/// What an app link names after `<linkPath>/`, still encoded: "" for the home. `None` when
/// `address` is not an https address on one of the build's hosts (any case, any port) under
/// its path, matched as sent: `/apple` is not under `/app`.
pub fn web_target<'a>(address: &'a str, build: &Build) -> Option<&'a str> {
    if build.hosts.is_empty() || build.path.is_empty() {
        return None;
    }
    let rest = strip_prefix_no_case(address, "https://")?;
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    let host = authority.rsplit('@').next().unwrap_or(authority);
    let host = host.split(':').next().unwrap_or(host);
    if !build.hosts.iter().any(|h| h.eq_ignore_ascii_case(host)) {
        return None;
    }
    let after = rest[end..].strip_prefix(build.path.as_str())?;
    match after.as_bytes().first() {
        None | Some(b'?' | b'#') => Some(after),
        Some(b'/') => Some(&after[1..]),
        _ => None,
    }
}

/// Where `address` leads in this build: a deep link in its scheme, else an app link on its
/// hosts. `None` for any other address, which is not the app's.
pub fn parse_address(address: &str, build: &Build) -> Option<Target> {
    let scheme = build.scheme.as_deref().filter(|s| !s.is_empty());
    let deep = scheme
        .and_then(|s| strip_prefix_no_case(address, s))
        .and_then(|rest| rest.strip_prefix("://"));
    if let Some(target) = deep {
        return parse_scheme_target(target);
    }
    web_target(address, build).map(parse_web_target)
}

/// Where a notification leads: its `link` object, a `LinkTarget` without its label or
/// `{ kind: "screen", screenId }` (CONTRACT.md, "Devices and push").
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PushLink {
    /// One of [`ENTITIES`], by id.
    Entity {
        entity: &'static str,
        id: String,
    },
    /// A screen of the app document.
    Screen {
        id: String,
    },
    /// A page of the event's website.
    Page {
        id: String,
    },
    /// A web address, `http` or `https`.
    Url {
        url: String,
    },
    Email {
        email: String,
    },
    Phone {
        phone: String,
    },
}

/// What a notification's `link`, as JSON, leads to. `None` for anything that is not a link
/// this build reads: no object, a kind or an entity it does not know, a field its kind needs
/// that is missing, not text or blank, an id that is not one, an address that is not the web's.
pub fn parse_push_link(link: &str) -> Option<PushLink> {
    let link: serde_json::Value = serde_json::from_str(link).ok()?;
    let text = |key: &str| {
        link.get(key)?
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(str::to_owned)
    };
    match link.get("kind")?.as_str()? {
        "entity" => {
            let named = text("entity")?;
            let entity = ENTITIES.into_iter().find(|e| *e == named)?;
            let id = text("id").filter(|id| is_id(id))?;
            Some(PushLink::Entity { entity, id })
        }
        "screen" => Some(PushLink::Screen {
            id: text("screenId")?,
        }),
        "page" => Some(PushLink::Page {
            id: text("pageId")?,
        }),
        "url" => {
            let url = text("url")?;
            let web = ["https://", "http://"]
                .iter()
                .any(|scheme| strip_prefix_no_case(&url, scheme).is_some());
            web.then_some(PushLink::Url { url })
        }
        "email" => Some(PushLink::Email {
            email: text("email")?,
        }),
        "phone" => Some(PushLink::Phone {
            phone: text("phone")?,
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_notifications_link() {
        let entity = |entity, id: &str| {
            Some(PushLink::Entity {
                entity,
                id: id.to_owned(),
            })
        };
        let cases = [
            (
                r#"{"kind":"entity","entity":"session","id":"5e55"}"#,
                entity("session", "5e55"),
            ),
            (
                r#"{"kind":"entity","entity":"article","id":"a_1","label":"x"}"#,
                entity("article", "a_1"),
            ),
            (
                r#"{"kind":"screen","screenId":"faq"}"#,
                Some(PushLink::Screen { id: "faq".into() }),
            ),
            (
                r#"{"kind":"page","pageId":"pg1"}"#,
                Some(PushLink::Page { id: "pg1".into() }),
            ),
            (
                r#"{"kind":"url","url":"HTTPS://example.org/x"}"#,
                Some(PushLink::Url {
                    url: "HTTPS://example.org/x".into(),
                }),
            ),
            (
                r#"{"kind":"email","email":"hi@example.org"}"#,
                Some(PushLink::Email {
                    email: "hi@example.org".into(),
                }),
            ),
            (
                r#"{"kind":"phone","phone":"+33 1 23"}"#,
                Some(PushLink::Phone {
                    phone: "+33 1 23".into(),
                }),
            ),
            // Unknown or incomplete: no link, never a panic.
            (r#"{"kind":"entity","entity":"partner","id":"x"}"#, None),
            (r#"{"kind":"entity","entity":"session"}"#, None),
            (
                r#"{"kind":"entity","entity":"session","id":"../etc"}"#,
                None,
            ),
            (r#"{"kind":"entity","entity":"session","id":"a b"}"#, None),
            (r#"{"kind":"entity","entity":"Session","id":"a"}"#, None),
            (r#"{"kind":"url","url":"javascript:alert(1)"}"#, None),
            (r#"{"kind":"url","url":"é"}"#, None),
            (r#"{"kind":"screen"}"#, None),
            (r#"{"kind":"screen","screenId":"  "}"#, None),
            (r#"{"kind":"screen","screenId":7}"#, None),
            (r#"{"kind":"hologram","id":"x"}"#, None),
            (r#"{"kind":42}"#, None),
            ("{}", None),
            ("[]", None),
            ("null", None),
            ("", None),
            ("{", None),
        ];
        for (link, expected) in cases {
            assert_eq!(parse_push_link(link), expected, "{link}");
        }
    }
}
