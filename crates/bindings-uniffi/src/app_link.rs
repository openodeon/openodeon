//! Where an address that opens the app leads, for Swift and Kotlin: the core's grammar
//! (`openodeon_core::app_link`), held to `packages/schema/vectors/app-links.json`. The apps
//! check the target against what they hold and open it; they read no address themselves.

use openodeon_core::app_link::{self as core, ClaimKind, Target};

/// Whether a buyer's link is to an order or to one ticket.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum LinkClaimKind {
    Order,
    Ticket,
}

/// What an address opens.
#[derive(Clone, PartialEq, Eq, uniffi::Enum)]
pub enum AppLinkTarget {
    /// The app where it is: an app link with no target, or with one nothing is read of.
    Home,
    /// `session`, `activity`, `participant`, `place` or `article`, by id.
    Entity {
        entity: String,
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
    /// A map (nil: the edition's), on a feature.
    Map {
        map_id: Option<String>,
        feature: Option<String>,
    },
    Settings,
    /// A buyer's link, which the app claims. The token is a secret: it goes to the claim call
    /// only, never to a log.
    Claim {
        kind: LinkClaimKind,
        token: String,
    },
    /// `order/…` or `ticket/…` whose token is not one: the app says so instead of opening.
    BadClaim {
        kind: LinkClaimKind,
    },
}

/// The addresses a build answers: its URL scheme (nil or empty: none), and the https hosts
/// (the canonical one first) with the path its app links are under (`/app`, or
/// `/app/<eventId>`); no host or an empty path: none.
#[derive(Debug, Clone, uniffi::Record)]
pub struct LinkBuild {
    pub scheme: Option<String>,
    pub hosts: Vec<String>,
    pub path: String,
}

fn kind(kind: ClaimKind) -> LinkClaimKind {
    match kind {
        ClaimKind::Order => LinkClaimKind::Order,
        ClaimKind::Ticket => LinkClaimKind::Ticket,
    }
}

fn target(target: Target) -> AppLinkTarget {
    match target {
        Target::Home => AppLinkTarget::Home,
        Target::Entity { entity, id } => AppLinkTarget::Entity {
            entity: entity.to_owned(),
            id,
        },
        Target::Screen { id } => AppLinkTarget::Screen { id },
        Target::Collection { key, id } => AppLinkTarget::Collection { key, id },
        Target::Map { map_id, feature } => AppLinkTarget::Map { map_id, feature },
        Target::Settings => AppLinkTarget::Settings,
        Target::Claim { kind: k, token } => AppLinkTarget::Claim {
            kind: kind(k),
            token,
        },
        Target::BadClaim { kind: k } => AppLinkTarget::BadClaim { kind: kind(k) },
    }
}

/// Where `address` leads in this build: a deep link in its scheme (`<scheme>://<target>`,
/// which refuses what the grammar does not allow), else an app link on its hosts
/// (`https://<host><path>[/<target>]`, which opens the closest parent it reads, else the
/// home). Nil for any other address.
#[uniffi::export]
pub fn app_link_of_address(address: String, build: LinkBuild) -> Option<AppLinkTarget> {
    let build = core::Build {
        scheme: build.scheme,
        hosts: build.hosts,
        path: build.path,
    };
    core::parse_address(&address, &build).map(target)
}

/// What follows `<scheme>://` of any scheme: the target the grammar allows, else nil.
#[uniffi::export]
pub fn app_link_of_scheme_target(target: String) -> Option<AppLinkTarget> {
    core::parse_scheme_target(&target).map(self::target)
}

/// What follows an app link's path and its slash: the target, else the closest parent the
/// grammar allows, else the home. Never the settings.
#[uniffi::export]
pub fn app_link_of_web_target(target: String) -> AppLinkTarget {
    self::target(core::parse_web_target(&target))
}

/// A target handed over outside an address, by a link claim or an install referrer, read as
/// an app link's. Nil when it is empty, is an address of its own, or carries a buyer's link.
#[uniffi::export]
pub fn app_link_of_claimed_target(target: String) -> Option<AppLinkTarget> {
    core::parse_claimed_target(&target).map(self::target)
}

/// A target as written in an address, after `<scheme>://` or an app link's path and its
/// slash: the form the server writes too. Empty for the home; nil for a bad claim, which has
/// no address.
#[uniffi::export]
pub fn app_link_target_text(target: AppLinkTarget) -> Option<String> {
    let kind = |kind| match kind {
        LinkClaimKind::Order => ClaimKind::Order,
        LinkClaimKind::Ticket => ClaimKind::Ticket,
    };
    let target = match target {
        AppLinkTarget::Home => Target::Home,
        AppLinkTarget::Entity { entity, id } => Target::Entity {
            entity: core::ENTITIES.into_iter().find(|e| *e == entity)?,
            id,
        },
        AppLinkTarget::Screen { id } => Target::Screen { id },
        AppLinkTarget::Collection { key, id } => Target::Collection { key, id },
        AppLinkTarget::Map { map_id, feature } => Target::Map { map_id, feature },
        AppLinkTarget::Settings => Target::Settings,
        AppLinkTarget::Claim { kind: k, token } => Target::Claim {
            kind: kind(k),
            token,
        },
        AppLinkTarget::BadClaim { kind: k } => Target::BadClaim { kind: kind(k) },
    };
    core::format_target(&target)
}

/// An item's id in a link: 1 to 64 ASCII letters, digits, `-` and `_`.
#[uniffi::export]
pub fn is_app_link_id(id: String) -> bool {
    core::is_id(&id)
}

/// A custom collection's key: a slug, `[a-z0-9]+(-[a-z0-9]+)*`, at most 64 characters.
#[uniffi::export]
pub fn is_app_link_collection_key(key: String) -> bool {
    core::is_collection_key(&key)
}

/// What an access token of an order or a ticket names.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum AccessTokenKind {
    /// `{orderId}.{mac}`
    Order,
    /// `{ticketId}.v.{mac}`
    View,
    /// `{ticketId}.m.{mac}`
    Manage,
}

/// What an access token names, the id a lowercase uuid and the MAC 22 base64url characters;
/// nil for anything else.
#[uniffi::export]
pub fn access_token_kind(token: String) -> Option<AccessTokenKind> {
    core::access_kind(&token).map(|kind| match kind {
        core::AccessKind::Order => AccessTokenKind::Order,
        core::AccessKind::View => AccessTokenKind::View,
        core::AccessKind::Manage => AccessTokenKind::Manage,
    })
}

/// Where a notification leads.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PushLinkTarget {
    /// `session`, `activity`, `participant`, `place` or `article`, by id.
    Entity {
        entity: String,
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

/// What a notification's `link` object, as JSON, leads to. Nil for anything that is not a link
/// this build reads: an unknown kind or entity, a missing or blank field, an id that is not
/// one, an address that is not the web's.
#[uniffi::export]
pub fn push_link(link: String) -> Option<PushLinkTarget> {
    use core::PushLink;
    core::parse_push_link(&link).map(|link| match link {
        PushLink::Entity { entity, id } => PushLinkTarget::Entity {
            entity: entity.to_owned(),
            id,
        },
        PushLink::Screen { id } => PushLinkTarget::Screen { id },
        PushLink::Page { id } => PushLinkTarget::Page { id },
        PushLink::Url { url } => PushLinkTarget::Url { url },
        PushLink::Email { email } => PushLinkTarget::Email { email },
        PushLink::Phone { phone } => PushLinkTarget::Phone { phone },
    })
}
