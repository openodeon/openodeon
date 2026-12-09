//! Logos of the sites links lead to, for Swift and Kotlin: the core's rule
//! (`openodeon_core::link_logo`), held to `packages/schema/vectors/link-logos.json`.

use openodeon_core::link_logo as core;

/// The domain a web address's logo is under, or nil when it has none: not an `http(s)`
/// address, or a host that is not a public name (`localhost`, an IP address).
#[uniffi::export]
pub fn link_logo_domain(url: String) -> Option<String> {
    core::domain(&url)
}

/// The address of the logo of a web address's site, or nil without a key or a domain. `dark`
/// asks for the logo drawn for a dark background.
#[uniffi::export]
pub fn link_logo_url(token: Option<String>, link: String, dark: bool) -> Option<String> {
    core::url(token.as_deref(), &link, dark)
}
