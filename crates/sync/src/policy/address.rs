//! Where the app reaches the server. A build freezes an API address into the app; the
//! snapshot pointer may name another one (`apiUrl`), the event's address as the server sees it
//! now. The app moves to it only when this says the offer is acceptable and the offered address
//! has itself answered the event's pointer; the shells do that check and keep the address.
//! That check keeps the app where it is while the offered address does not answer yet (DNS not
//! moved, a proxy that does not pass `/_/api`). An offer is only ever taken from a pointer the
//! current address answered, never from an app link, a push or the install referrer: a third
//! party can hand the app any of those.
//!
//! When the kept address does not answer, or what answers there is not this server, the app
//! falls back for one round to the install's own address the build froze ([`fallback_address`]);
//! the next round starts from the kept one again.

use super::Failure;

/// The address to move to when the pointer that came from `current` offers `offered`, normalized
/// (scheme and host in lower case, no trailing slash), or none when the app stays where it is:
/// the offer is the current address, or not one the app accepts.
///
/// Accepted: an absolute `https` address with a host, an optional port and an optional path, and
/// nothing else (no user, query or fragment). `http` only when the current address is `http`
/// too, a development install: an `https` app never moves to plain HTTP.
pub fn api_address(current: &str, offered: &str) -> Option<String> {
    let next = normalize(offered)?;
    let here = normalize(current);
    if here.as_deref() == Some(next.as_str()) {
        return None;
    }
    if next.starts_with("http://") && !here.as_deref().is_some_and(|h| h.starts_with("http://")) {
        return None;
    }
    Some(next)
}

/// The address to try for the rest of a round after the pointer call to `current` failed twice
/// in a row (the call and its one retry) with `failure`, or none to keep failing as usual: the
/// install's address the build froze (`built`, normalized), when `built` is another address
/// and the failure is not the server's: no answer at all (DNS, TLS, a refused or reset
/// connection, a timeout, a body that is not the pointer: no status), or a `4xx` without an error
/// code, which the server never sends (a name that now points at another web host answers its
/// own `404`). An answer with a code, a `308` or a `5xx` is the server or its proxy speaking: it
/// never falls back. The fallback holds for that round only and is never kept.
pub fn fallback_address(current: &str, built: &str, failure: &Failure) -> Option<String> {
    let foreign = matches!(failure.status, Some(400..=499)) && failure.code.is_none();
    if failure.status.is_some() && !foreign {
        return None;
    }
    let built = normalize(built)?;
    if normalize(current).as_deref() == Some(built.as_str()) {
        return None;
    }
    Some(built)
}

/// `address` in the form `api_address` answers, or none when it is not an API address.
pub fn normalize(address: &str) -> Option<String> {
    let trimmed = address.trim();
    let (scheme, rest) = trimmed.split_once("://")?;
    let scheme = scheme.to_ascii_lowercase();
    if scheme != "https" && scheme != "http" {
        return None;
    }
    if rest
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '@' | '?' | '#' | '\\'))
    {
        return None;
    }
    let (authority, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    let authority = host_port(authority)?;
    let path = path.trim_end_matches('/');
    if path.split('/').any(|s| s == "." || s == "..") {
        return None;
    }
    Some(format!("{scheme}://{authority}{path}"))
}

/// `host[:port]`, the host in lower case: a DNS name, an IPv4 address or a bracketed IPv6 one.
fn host_port(authority: &str) -> Option<String> {
    let (host, port) = if let Some(inner) = authority.strip_prefix('[') {
        let end = inner.find(']')?;
        let host = &inner[..end];
        if host.is_empty()
            || !host
                .chars()
                .all(|c| c.is_ascii_hexdigit() || c == ':' || c == '.')
        {
            return None;
        }
        (
            format!("[{}]", host.to_ascii_lowercase()),
            &inner[end + 1..],
        )
    } else {
        let end = authority.find(':').unwrap_or(authority.len());
        let host = &authority[..end];
        let labels_ok = host.split('.').all(|l| {
            !l.is_empty()
                && l.len() <= 63
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        });
        if host.is_empty() || host.len() > 253 || !labels_ok {
            return None;
        }
        (host.to_ascii_lowercase(), &authority[end..])
    };
    match port.strip_prefix(':') {
        None if port.is_empty() => Some(host),
        Some(p) if !p.is_empty() && p.len() <= 5 && p.chars().all(|c| c.is_ascii_digit()) => {
            p.parse::<u16>().ok().filter(|n| *n > 0)?;
            Some(format!("{host}:{p}"))
        }
        _ => None,
    }
}
