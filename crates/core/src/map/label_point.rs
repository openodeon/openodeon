//! Where an area's icon and label sit: `ringLabelPoint` of `packages/map-style/src/label-point.ts`,
//! operation for operation, so every platform computes the same last digit.
//!
//! 1. The ring's area centroid (the shoelace formula, relative to its first point). A ring of zero
//!    area takes the mean of its points, the closing one left out.
//! 2. If the centroid is inside the ring (even-odd rule), that is the point.
//! 3. Otherwise (an L, a C), the middle of the widest stretch inside the ring along the centroid's
//!    latitude; the first widest stretch from the west wins a tie.
//!
//! The result is rounded as stored coordinates are ([`round_coordinate`]).

use super::js::js_round;

/// `[longitude, latitude]`.
pub type Position = [f64; 2];

/// `roundCoordinate`: `n` rounded to 7 decimals as JavaScript's `Math.round(n * 1e7) / 1e7`,
/// never `-0`.
pub fn round_coordinate(n: f64) -> f64 {
    let r = js_round(n * 1e7) / 1e7;
    if r == 0.0 { 0.0 } else { r }
}

fn inside(ring: &[Position], x: f64, y: f64) -> bool {
    let mut odd = false;
    let mut j = ring.len() - 1;
    for i in 0..ring.len() {
        let [xi, yi] = ring[i];
        let [xj, yj] = ring[j];
        if (yi > y) != (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi {
            odd = !odd;
        }
        j = i;
    }
    odd
}

/// The label point of a closed ring (its last point repeats its first). `None` for a ring of
/// fewer than two positions, where the TypeScript throws.
pub fn ring_label_point(ring: &[Position]) -> Option<Position> {
    if ring.len() < 2 {
        return None;
    }
    let points = &ring[..ring.len() - 1];
    let [x0, y0] = points[0];
    let n = points.len();
    let (mut area, mut cx, mut cy) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let a = points[i];
        let b = points[(i + 1) % n];
        let ax = a[0] - x0;
        let ay = a[1] - y0;
        let bx = b[0] - x0;
        let by = b[1] - y0;
        let f = ax * by - bx * ay;
        area += f;
        cx += (ax + bx) * f;
        cy += (ay + by) * f;
    }
    let mut x: f64;
    let y: f64;
    if area == 0.0 {
        x = points.iter().fold(0.0, |s, p| s + p[0]) / n as f64;
        y = points.iter().fold(0.0, |s, p| s + p[1]) / n as f64;
    } else {
        x = x0 + cx / (3.0 * area);
        y = y0 + cy / (3.0 * area);
    }
    if area != 0.0 && !inside(points, x, y) {
        let mut xs: Vec<f64> = Vec::new();
        for i in 0..n {
            let a = points[i];
            let b = points[(i + 1) % n];
            if (a[1] <= y) != (b[1] <= y) {
                xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
            }
        }
        // `xs.sort((p, q) => p - q)`; no NaN can get here from finite input.
        xs.sort_by(|p, q| p.partial_cmp(q).unwrap_or(std::cmp::Ordering::Equal));
        let mut best = -1.0;
        let mut i = 0;
        while i + 1 < xs.len() {
            let width = xs[i + 1] - xs[i];
            if width > best {
                best = width;
                x = (xs[i] + xs[i + 1]) / 2.0;
            }
            i += 2;
        }
    }
    Some([round_coordinate(x), round_coordinate(y)])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounds_as_stored_coordinates_are() {
        assert_eq!(round_coordinate(4.83311111111), 4.8331111);
        assert_eq!(round_coordinate(45.75712345678), 45.7571235);
        assert_eq!(round_coordinate(-0.00000001), 0.0);
        assert!(round_coordinate(-0.00000001).is_sign_positive());
    }

    #[test]
    fn a_degenerate_ring_has_no_point() {
        assert_eq!(ring_label_point(&[]), None);
        assert_eq!(ring_label_point(&[[1.0, 2.0]]), None);
        assert_eq!(
            ring_label_point(&[[1.0, 2.0], [1.0, 2.0]]),
            Some([1.0, 2.0])
        );
    }
}
