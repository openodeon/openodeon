import UIKit

/// A media item's `thumbhash` (CONTRACT.md, Media) as a picture: about 25 bytes that hold an
/// image's proportions, its colours and where they lie, drawn where the image goes until it has
/// loaded. The format is Evan Wallace's (https://evanw.github.io/thumbhash/).
enum ThumbHash {
    /// `NSCache` is safe from any thread, which the compiler cannot know.
    private nonisolated(unsafe) static let images = NSCache<NSString, UIImage>()

    /// The picture of a hash in base64, about 32 pixels on its longer side, or nil for no hash or
    /// one that does not read. Decoded once per hash.
    static func image(_ base64: String?) -> UIImage? {
        guard let base64, !base64.isEmpty else { return nil }
        if let held = images.object(forKey: base64 as NSString) { return held }
        guard let hash = Data(base64Encoded: base64), let pixels = rgba([UInt8](hash)) else { return nil }
        // Straight alpha to premultiplied, which is what a bitmap context draws.
        var data = pixels.rgba
        for i in stride(from: 0, to: data.count, by: 4) {
            let a = UInt16(data[i + 3])
            if a < 255 {
                data[i] = UInt8(UInt16(data[i]) * a / 255)
                data[i + 1] = UInt8(UInt16(data[i + 1]) * a / 255)
                data[i + 2] = UInt8(UInt16(data[i + 2]) * a / 255)
            }
        }
        guard let provider = CGDataProvider(data: Data(data) as CFData),
              let cg = CGImage(width: pixels.width, height: pixels.height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: pixels.width * 4,
                               space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
                               bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
                               provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
        else { return nil }
        let image = UIImage(cgImage: cg)
        images.setObject(image, forKey: base64 as NSString)
        return image
    }

    /// The pixels of a hash, straight RGBA, 32 on the longer side. Nil for bytes too short to be one.
    static func rgba(_ hash: [UInt8]) -> (width: Int, height: Int, rgba: [UInt8])? {
        guard hash.count >= 5 else { return nil }
        let header24 = Int(hash[0]) | Int(hash[1]) << 8 | Int(hash[2]) << 16
        let header16 = Int(hash[3]) | Int(hash[4]) << 8
        let lDC = Double(header24 & 63) / 63
        let pDC = Double((header24 >> 6) & 63) / 31.5 - 1
        let qDC = Double((header24 >> 12) & 63) / 31.5 - 1
        let lScale = Double((header24 >> 18) & 31) / 31
        let hasAlpha = header24 >> 23 != 0
        let pScale = Double((header16 >> 3) & 63) / 63
        let qScale = Double((header16 >> 9) & 63) / 63
        let isLandscape = header16 >> 15 != 0
        let lMax = hasAlpha ? 5 : 7
        let lx = max(3, isLandscape ? lMax : header16 & 7)
        let ly = max(3, isLandscape ? header16 & 7 : lMax)
        guard !hasAlpha || hash.count >= 6 else { return nil }
        let aDC = hasAlpha ? Double(hash[5] & 15) / 15 : 1
        let aScale = hasAlpha ? Double(hash[5] >> 4) / 15 : 0

        // The other terms, four bits each; a hash cut short reads as zeros.
        let acStart = hasAlpha ? 6 : 5
        var acIndex = 0
        func channel(_ nx: Int, _ ny: Int, _ scale: Double) -> [Double] {
            var ac: [Double] = []
            for cy in 0..<ny {
                var cx = cy > 0 ? 0 : 1
                while cx * ny < nx * (ny - cy) {
                    let at = acStart + (acIndex >> 1)
                    let nibble = at < hash.count ? (Int(hash[at]) >> ((acIndex & 1) << 2)) & 15 : 0
                    ac.append((Double(nibble) / 7.5 - 1) * scale)
                    acIndex += 1
                    cx += 1
                }
            }
            return ac
        }
        // Colour is boosted to make up for what the four bits lose.
        let lAC = channel(lx, ly, lScale)
        let pAC = channel(3, 3, pScale * 1.25)
        let qAC = channel(3, 3, qScale * 1.25)
        let aAC = hasAlpha ? channel(5, 5, aScale) : []

        // The proportions the hash keeps: its luminance terms by side.
        let rx = isLandscape ? lMax : header16 & 7
        let ry = isLandscape ? header16 & 7 : lMax
        guard rx > 0, ry > 0 else { return nil }
        let ratio = Double(rx) / Double(ry)
        let w = Int((ratio > 1 ? 32 : 32 * ratio).rounded())
        let h = Int((ratio > 1 ? 32 / ratio : 32).rounded())
        var out = [UInt8](repeating: 0, count: w * h * 4)
        let nx = max(lx, hasAlpha ? 5 : 3), ny = max(ly, hasAlpha ? 5 : 3)
        var fx = [Double](repeating: 0, count: nx), fy = [Double](repeating: 0, count: ny)
        var i = 0
        for y in 0..<h {
            for x in 0..<w {
                var l = lDC, p = pDC, q = qDC, a = aDC
                for cx in 0..<nx { fx[cx] = cos(Double.pi / Double(w) * (Double(x) + 0.5) * Double(cx)) }
                for cy in 0..<ny { fy[cy] = cos(Double.pi / Double(h) * (Double(y) + 0.5) * Double(cy)) }

                var j = 0
                for cy in 0..<ly {
                    var cx = cy > 0 ? 0 : 1
                    let fy2 = fy[cy] * 2
                    while cx * ly < lx * (ly - cy) {
                        l += lAC[j] * fx[cx] * fy2
                        j += 1
                        cx += 1
                    }
                }
                j = 0
                for cy in 0..<3 {
                    let fy2 = fy[cy] * 2
                    for cx in (cy > 0 ? 0 : 1)..<(3 - cy) {
                        let f = fx[cx] * fy2
                        p += pAC[j] * f
                        q += qAC[j] * f
                        j += 1
                    }
                }
                if hasAlpha {
                    j = 0
                    for cy in 0..<5 {
                        let fy2 = fy[cy] * 2
                        for cx in (cy > 0 ? 0 : 1)..<(5 - cy) {
                            a += aAC[j] * fx[cx] * fy2
                            j += 1
                        }
                    }
                }

                let b = l - 2 / 3 * p
                let r = (3 * l - b + q) / 2
                let g = r - q
                out[i] = UInt8(max(0, 255 * min(1, r)))
                out[i + 1] = UInt8(max(0, 255 * min(1, g)))
                out[i + 2] = UInt8(max(0, 255 * min(1, b)))
                out[i + 3] = UInt8(max(0, 255 * min(1, a)))
                i += 4
            }
        }
        return (w, h, out)
    }
}
