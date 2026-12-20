//! JSON written the way `JSON.stringify` writes it, so a GeoJSON built here is byte for byte the
//! one `@openodeon/map-style` builds from the same items: keys in the order they were added,
//! numbers as JavaScript prints them (`12`, not `12.0`; `1e-7`, `0.000015`; `-0` as `0`;
//! `NaN` and infinities as `null`).

use serde_json::Value;

/// `Math.round`: the nearest integer, a half rounded up (towards +∞), as JavaScript does.
pub fn js_round(x: f64) -> f64 {
    if !x.is_finite() {
        return x;
    }
    let f = x.floor();
    // `x - f` is exact for every finite double.
    if x - f >= 0.5 { f + 1.0 } else { f }
}

/// `Number.prototype.toString()` of a finite number, `null` otherwise (what `JSON.stringify`
/// writes). Rust's shortest round-trip digits are the digits JavaScript chooses (ECMA-262
/// `Number::toString`: the fewest digits that read back as the same number, the closest such
/// when several do); only the layout differs, and is redone here.
pub fn number(x: f64, out: &mut String) {
    if !x.is_finite() {
        out.push_str("null");
        return;
    }
    if x == 0.0 {
        out.push('0');
        return;
    }
    if x < 0.0 {
        out.push('-');
    }
    let sci = format!("{:e}", x.abs());
    let (mantissa, exp) = sci.split_once('e').unwrap_or((&sci, "0"));
    let mut digits: String = mantissa.chars().filter(|c| *c != '.').collect();
    let e: i32 = exp.parse().unwrap_or(0);
    tie_to_even(x.abs(), &mut digits, e);
    let k = digits.len() as i32;
    // The decimal point sits after `n` digits: x = 0.digits × 10^n.
    let n = e + 1;
    if k <= n && n <= 21 {
        out.push_str(&digits);
        out.extend(std::iter::repeat_n('0', (n - k) as usize));
    } else if 0 < n && n <= 21 {
        out.push_str(&digits[..n as usize]);
        out.push('.');
        out.push_str(&digits[n as usize..]);
    } else if -6 < n && n <= 0 {
        out.push_str("0.");
        out.extend(std::iter::repeat_n('0', (-n) as usize));
        out.push_str(&digits);
    } else {
        out.push_str(&digits[..1]);
        if k > 1 {
            out.push('.');
            out.push_str(&digits[1..]);
        }
        out.push('e');
        out.push(if n - 1 < 0 { '-' } else { '+' });
        out.push_str(&(n - 1).abs().to_string());
    }
}

/// Where two shortest digit strings are exactly as close to `x` (its exact decimal expansion has
/// one digit more, a 5), JavaScript takes the even one and Rust the upper one. Such a tie needs an
/// exact expansion of at most 18 significant digits, so it is checked in integers: `x` is
/// `m × 2^e` with `m` odd, whose expansion is `m × 2^e` for `e >= 0` and `m × 5^-e` (shifted)
/// otherwise.
fn tie_to_even(x: f64, digits: &mut String, exp10: i32) {
    const LIMIT: u128 = 1_000_000_000_000_000_000; // 10^18
    let bits = x.to_bits();
    let field = ((bits >> 52) & 0x7ff) as i32;
    let mut m = bits & ((1 << 52) - 1);
    let mut e = if field == 0 { -1074 } else { field - 1075 };
    if field != 0 {
        m |= 1 << 52;
    }
    if m == 0 {
        return;
    }
    while m & 1 == 0 {
        m >>= 1;
        e += 1;
    }
    let mut n: u128 = m as u128;
    if e >= 0 {
        if 128 - n.leading_zeros() as i32 + e > 127 {
            return;
        }
        n <<= e;
        while n.is_multiple_of(10) {
            n /= 10;
        }
    } else {
        for _ in 0..-e {
            n *= 5;
            if n >= LIMIT {
                return;
            }
        }
    }
    let k = digits.len() as u32;
    if n >= LIMIT || n % 10 != 5 || n.ilog10() != k {
        return;
    }
    let lo = n / 10;
    let even = if lo.is_multiple_of(2) { lo } else { lo + 1 };
    let candidate = even.to_string();
    if candidate.len() != digits.len() || candidate == *digits {
        return;
    }
    // Only if it reads back as `x` (it does but next to a power of two, where the gap below is
    // half the gap above).
    let text = format!("{candidate}e{}", exp10 - (k as i32 - 1));
    if text.parse::<f64>() == Ok(x) {
        *digits = candidate;
    }
}

/// A string as `JSON.stringify` writes it (the same escapes as serde_json's).
pub fn string(s: &str, out: &mut String) {
    out.push_str(&serde_json::to_string(s).unwrap_or_default());
}

/// Any JSON value. Numbers go through `f64` as in JavaScript, so an integer beyond 2^53 is
/// written as JavaScript would read and write it. Objects keep serde_json's key order.
pub fn value(v: &Value, out: &mut String) {
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => number(n.as_f64().unwrap_or(f64::NAN), out),
        Value::String(s) => string(s, out),
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                value(x, out);
            }
            out.push(']');
        }
        Value::Object(o) => {
            out.push('{');
            for (i, (k, x)) in o.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                string(k, out);
                out.push(':');
                value(x, out);
            }
            out.push('}');
        }
    }
}

/// An object whose keys keep the order they were added in, as a JavaScript object literal's do.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Obj(pub Vec<(&'static str, Value)>);

impl Obj {
    pub fn set(&mut self, key: &'static str, v: impl Into<Value>) {
        let v = v.into();
        // A spread that sets a key again keeps its first position, as in JavaScript.
        match self.0.iter_mut().find(|(k, _)| *k == key) {
            Some(slot) => slot.1 = v,
            None => self.0.push((key, v)),
        }
    }

    pub fn get(&self, key: &str) -> Option<&Value> {
        self.0.iter().find(|(k, _)| *k == key).map(|(_, v)| v)
    }

    pub fn write(&self, out: &mut String) {
        out.push('{');
        for (i, (k, v)) in self.0.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            string(k, out);
            out.push(':');
            value(v, out);
        }
        out.push('}');
    }
}
