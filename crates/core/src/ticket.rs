//! Signed ticket secrets: what a ticket's QR code holds.
//!
//! A secret is a binary payload and its Ed25519 signature, written in Base45 (RFC 9285) so the
//! QR code uses alphanumeric mode. All integers are big-endian.
//!
//! | bytes | field |
//! |---|---|
//! | 1 | `version`, 1 |
//! | 1 | `kid`, which of the edition's keys signed it |
//! | 1 | `flags`: bit 0 `test`, bits 1–2 the scope (0 `edition`, 1 `days`, 2 `session`), bits 3–7 zero |
//! | 12 | `seed`, random, the secret's identity (revocations and synced tickets name it) |
//! | 2 | `typeShortId` |
//! | 8 | `edition`: `validFrom`, `validUntil`, each u32 seconds since the Unix epoch |
//! | 6 | `days`: `editionDayOffset` (u16), then `dayMask` (u32) |
//! | 4 | `session`: `sessionShortId` (u32) |
//! | 64 | Ed25519 signature over `DOMAIN_TAG ‖ edition id (16 bytes) ‖ every byte above` |
//!
//! That is 85 bytes (session), 87 (days) or 89 (edition): 128, 131 or 134 Base45 characters.
//! Parsing refuses any other length for the scope, an unknown version, a reserved scope or flag
//! bit, and anything that is not canonical Base45.
//!
//! Bit `i` of `dayMask` (bit 0 the least significant) is the festival day
//! `startsOn + editionDayOffset + i` of the edition. An `edition` ticket is valid from
//! `validFrom` included to `validUntil` excluded.
//!
//! Keys and seeds cross the bindings as unpadded base64url: a private key is its 32-byte
//! Ed25519 seed (a JWK's `d`), a public key its 32 bytes (a JWK's `x`), a ticket seed 16
//! characters. An edition id is its uuid.

use ed25519_dalek::{Signature, Signer, SigningKey, VerifyingKey};

use crate::Error;

/// The only version of the format.
pub const VERSION: u8 = 1;

/// Prefixed to what is signed, so a signature over a ticket can never be read as one over
/// anything else signed with the same key.
pub const DOMAIN_TAG: &[u8] = b"openodeon-ticket-secret-v1";

/// Bytes of the fields before the scope data: version, kid, flags, seed, typeShortId.
const HEAD: usize = 17;
const SIGNATURE: usize = 64;

const TEST: u8 = 0b001;
const SCOPE_SHIFT: u8 = 1;
const SCOPE_MASK: u8 = 0b110;

/// What the ticket is valid for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    /// A pass, from `valid_from` included to `valid_until` excluded (seconds since the epoch).
    Edition { valid_from: u32, valid_until: u32 },
    /// The festival days whose bits `day_mask` sets, bit 0 being day `edition_day_offset` of the
    /// edition (0 is `startsOn`).
    Days {
        edition_day_offset: u16,
        day_mask: u32,
    },
    /// One session. Its window is its check-in list's, not the ticket's.
    Session { session_short_id: u32 },
}

impl Scope {
    fn code(&self) -> u8 {
        match self {
            Scope::Edition { .. } => 0,
            Scope::Days { .. } => 1,
            Scope::Session { .. } => 2,
        }
    }

    fn data_len(code: u8) -> Option<usize> {
        match code {
            0 => Some(8),
            1 => Some(6),
            2 => Some(4),
            _ => None,
        }
    }
}

/// The signed fields of a secret.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Ticket {
    pub kid: u8,
    pub test: bool,
    pub seed: [u8; 12],
    pub type_short_id: u16,
    pub scope: Scope,
}

impl Ticket {
    /// The payload: every byte the signature covers after the domain tag and edition id.
    pub fn payload(&self) -> Vec<u8> {
        let mut b = Vec::with_capacity(HEAD + 8);
        b.push(VERSION);
        b.push(self.kid);
        b.push(u8::from(self.test) | (self.scope.code() << SCOPE_SHIFT));
        b.extend_from_slice(&self.seed);
        b.extend_from_slice(&self.type_short_id.to_be_bytes());
        match self.scope {
            Scope::Edition {
                valid_from,
                valid_until,
            } => {
                b.extend_from_slice(&valid_from.to_be_bytes());
                b.extend_from_slice(&valid_until.to_be_bytes());
            }
            Scope::Days {
                edition_day_offset,
                day_mask,
            } => {
                b.extend_from_slice(&edition_day_offset.to_be_bytes());
                b.extend_from_slice(&day_mask.to_be_bytes());
            }
            Scope::Session { session_short_id } => {
                b.extend_from_slice(&session_short_id.to_be_bytes());
            }
        }
        b
    }
}

/// A parsed secret: its fields, and what verifying it needs.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Secret {
    pub ticket: Ticket,
    payload: Vec<u8>,
    signature: [u8; SIGNATURE],
}

/// One public key of an edition, by the `kid` its secrets carry.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PublicKey {
    pub kid: u8,
    pub key: [u8; 32],
}

/// Why a string is not a secret.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParseError {
    /// Not canonical Base45.
    Base45,
    /// A version other than [`VERSION`].
    Version(u8),
    /// A reserved scope or flag bit.
    Flags(u8),
    /// Fewer or more bytes than the scope needs.
    Length(usize),
}

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ParseError::Base45 => f.write_str("not Base45"),
            ParseError::Version(v) => write!(f, "unknown version {v}"),
            ParseError::Flags(b) => write!(f, "reserved flags {b:#010b}"),
            ParseError::Length(n) => write!(f, "{n} bytes is not the scope's length"),
        }
    }
}

/// Sign `ticket` for `edition` with the 32-byte private key `key` and write the secret.
/// An `edition` scope must have `valid_from < valid_until`, a `days` scope at least one day.
pub fn sign(key: &[u8; 32], edition: &[u8; 16], ticket: &Ticket) -> Result<String, Error> {
    match ticket.scope {
        Scope::Edition {
            valid_from,
            valid_until,
        } if valid_from >= valid_until => {
            return Err(Error::InvalidInput(
                "`validFrom` must be before `validUntil`".into(),
            ));
        }
        Scope::Days { day_mask: 0, .. } => {
            return Err(Error::InvalidInput("`dayMask` must name a day".into()));
        }
        _ => {}
    }
    let payload = ticket.payload();
    let signature = SigningKey::from_bytes(key).sign(&signed_message(edition, &payload));
    let mut bytes = payload;
    bytes.extend_from_slice(&signature.to_bytes());
    Ok(base45::encode(&bytes))
}

/// Read a secret. Says nothing about its signature: see [`verify`].
pub fn parse(s: &str) -> Result<Secret, ParseError> {
    let bytes = base45::decode(s).ok_or(ParseError::Base45)?;
    if bytes.len() < HEAD {
        return Err(ParseError::Length(bytes.len()));
    }
    if bytes[0] != VERSION {
        return Err(ParseError::Version(bytes[0]));
    }
    let flags = bytes[2];
    let code = (flags & SCOPE_MASK) >> SCOPE_SHIFT;
    let data = match Scope::data_len(code) {
        Some(n) if flags & !(TEST | SCOPE_MASK) == 0 => n,
        _ => return Err(ParseError::Flags(flags)),
    };
    if bytes.len() != HEAD + data + SIGNATURE {
        return Err(ParseError::Length(bytes.len()));
    }
    let u16_at = |i: usize| u16::from_be_bytes([bytes[i], bytes[i + 1]]);
    let u32_at =
        |i: usize| u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]);
    let scope = match code {
        0 => Scope::Edition {
            valid_from: u32_at(HEAD),
            valid_until: u32_at(HEAD + 4),
        },
        1 => Scope::Days {
            edition_day_offset: u16_at(HEAD),
            day_mask: u32_at(HEAD + 2),
        },
        _ => Scope::Session {
            session_short_id: u32_at(HEAD),
        },
    };
    let mut seed = [0; 12];
    seed.copy_from_slice(&bytes[3..15]);
    let ticket = Ticket {
        kid: bytes[1],
        test: flags & TEST != 0,
        seed,
        type_short_id: u16_at(15),
        scope,
    };
    let split = HEAD + data;
    let mut signature = [0; SIGNATURE];
    signature.copy_from_slice(&bytes[split..]);
    Ok(Secret {
        ticket,
        payload: bytes[..split].to_vec(),
        signature,
    })
}

/// Whether the key of `keys` named by the secret's `kid` signed it for `edition`. A `kid` with
/// no key, or a key that is not a valid point, is a false. Verification is strict (RFC 8032's
/// canonical encodings, no small-order keys).
pub fn verify(secret: &Secret, edition: &[u8; 16], keys: &[PublicKey]) -> bool {
    let Some(key) = keys.iter().find(|k| k.kid == secret.ticket.kid) else {
        return false;
    };
    let Ok(key) = VerifyingKey::from_bytes(&key.key) else {
        return false;
    };
    key.verify_strict(
        &signed_message(edition, &secret.payload),
        &Signature::from_bytes(&secret.signature),
    )
    .is_ok()
}

/// The public key of a 32-byte private key.
pub fn public_key(key: &[u8; 32]) -> [u8; 32] {
    SigningKey::from_bytes(key).verifying_key().to_bytes()
}

fn signed_message(edition: &[u8; 16], payload: &[u8]) -> Vec<u8> {
    let mut m = Vec::with_capacity(DOMAIN_TAG.len() + 16 + payload.len());
    m.extend_from_slice(DOMAIN_TAG);
    m.extend_from_slice(edition);
    m.extend_from_slice(payload);
    m
}

/// The 16 bytes of a uuid written `8-4-4-4-12` in hex digits of either case. `None` otherwise.
pub fn parse_uuid(s: &str) -> Option<[u8; 16]> {
    let b = s.as_bytes();
    if b.len() != 36 || [8, 13, 18, 23].iter().any(|&i| b[i] != b'-') {
        return None;
    }
    let hex: Vec<u8> = b.iter().copied().filter(|&c| c != b'-').collect();
    if hex.len() != 32 {
        return None;
    }
    let mut out = [0; 16];
    for (i, pair) in hex.chunks(2).enumerate() {
        let d = |c: u8| (c as char).to_digit(16);
        out[i] = u8::try_from(d(pair[0])? * 16 + d(pair[1])?).ok()?;
    }
    Some(out)
}

/// RFC 9285 Base45.
pub mod base45 {
    const ALPHABET: &[u8; 45] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

    pub fn encode(bytes: &[u8]) -> String {
        let mut s = String::with_capacity(bytes.len().div_ceil(2) * 3);
        for chunk in bytes.chunks(2) {
            let (mut n, digits) = match chunk {
                [a, b] => (usize::from(*a) * 256 + usize::from(*b), 3),
                [a] => (usize::from(*a), 2),
                _ => unreachable!(),
            };
            for _ in 0..digits {
                s.push(char::from(ALPHABET[n % 45]));
                n /= 45;
            }
        }
        s
    }

    /// `None` for a character outside the alphabet, a length of 3n+1, or a group whose value
    /// does not fit its bytes.
    pub fn decode(s: &str) -> Option<Vec<u8>> {
        let digits: Vec<u32> = s
            .bytes()
            .map(|c| ALPHABET.iter().position(|&a| a == c).map(|p| p as u32))
            .collect::<Option<_>>()?;
        if digits.len() % 3 == 1 {
            return None;
        }
        let mut out = Vec::with_capacity(digits.len() / 3 * 2 + 1);
        for group in digits.chunks(3) {
            match group {
                [c, d, e] => {
                    let n = u16::try_from(c + d * 45 + e * 45 * 45).ok()?;
                    out.extend_from_slice(&n.to_be_bytes());
                }
                [c, d] => out.push(u8::try_from(c + d * 45).ok()?),
                _ => return None,
            }
        }
        Some(out)
    }
}

/// Unpadded base64url (RFC 4648 §5), strict: no padding, no other characters, no stray bits.
pub mod base64url {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

    pub fn encode(bytes: &[u8]) -> String {
        let mut s = String::with_capacity(bytes.len().div_ceil(3) * 4);
        for chunk in bytes.chunks(3) {
            let n = chunk
                .iter()
                .enumerate()
                .fold(0u32, |n, (i, &b)| n | u32::from(b) << (16 - 8 * i));
            for i in 0..=chunk.len() {
                s.push(char::from(ALPHABET[(n >> (18 - 6 * i) & 63) as usize]));
            }
        }
        s
    }

    pub fn decode(s: &str) -> Option<Vec<u8>> {
        let digits: Vec<u32> = s
            .bytes()
            .map(|c| ALPHABET.iter().position(|&a| a == c).map(|p| p as u32))
            .collect::<Option<_>>()?;
        if digits.len() % 4 == 1 {
            return None;
        }
        let mut out = Vec::with_capacity(digits.len() * 3 / 4);
        for group in digits.chunks(4) {
            let n = group
                .iter()
                .enumerate()
                .fold(0u32, |n, (i, &d)| n | d << (18 - 6 * i));
            let bytes = group.len() - 1;
            if n & ((1 << (8 * (3 - bytes))) - 1) != 0 {
                return None;
            }
            out.extend((0..bytes).map(|i| (n >> (16 - 8 * i)) as u8));
        }
        Some(out)
    }

    /// Exactly `N` bytes.
    pub fn decode_array<const N: usize>(s: &str) -> Option<[u8; N]> {
        decode(s)?.try_into().ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base45_rfc_examples() {
        assert_eq!(base45::encode(b"AB"), "BB8");
        assert_eq!(base45::encode(b"Hello!!"), "%69 VD92EX0");
        assert_eq!(base45::encode(b"base-45"), "UJCLQE7W581");
        assert_eq!(base45::decode("QED8WEX0").unwrap(), b"ietf!");
        assert_eq!(base45::decode("GGW"), None);
        assert_eq!(base45::decode("ZZZZ"), None);
        assert_eq!(base45::decode("bb8"), None);
    }

    #[test]
    fn base64url_round_trips_and_refuses_stray_bits() {
        for n in 0..40 {
            let bytes: Vec<u8> = (0..n).map(|i| (i * 37 + 11) as u8).collect();
            assert_eq!(
                base64url::decode(&base64url::encode(&bytes)).unwrap(),
                bytes
            );
        }
        assert_eq!(base64url::encode(b"\xfb\xff"), "-_8");
        assert_eq!(base64url::decode("-_9"), None);
        assert_eq!(base64url::decode("AA=="), None);
        assert_eq!(base64url::decode("A"), None);
    }

    #[test]
    fn uuids() {
        assert_eq!(
            parse_uuid("0190A6E2-7C1B-7000-8000-00000000000F").unwrap()[15],
            0x0f
        );
        assert_eq!(parse_uuid("0190a6e27c1b70008000000000000000f"), None);
        assert_eq!(parse_uuid("0190a6e2-7c1b-7000-8000-00000000000g"), None);
    }
}
