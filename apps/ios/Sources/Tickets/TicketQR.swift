import CoreImage
import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit

/// A ticket's QR code drawn on the phone from its `secret`, so it shows without a connection
/// (G3). Core Image's generator at error correction L, as the web and the mail draw it; black
/// modules on opaque white with a quiet zone of exactly 4 modules (G2), whatever the theme.
enum TicketQR {
    static let quietZone = 4

    /// `scale` pixels per module, quiet zone included; nil when the text does not fit a QR code.
    static func image(_ secret: String, scale: Int = 1) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(secret.utf8)
        filter.correctionLevel = "L"
        guard let output = filter.outputImage,
              let raw = CIContext(options: [.useSoftwareRenderer: true]).createCGImage(output, from: output.extent) else { return nil }
        // Core Image adds a margin of its own: find the modules, then put the quiet zone around them.
        let w = raw.width, h = raw.height
        guard let dark = darkModules(raw) else { return nil }
        var first = w, last = -1
        for y in 0..<h { for x in 0..<w where dark[y * w + x] { first = min(first, x, y); last = max(last, x, y) } }
        guard last >= first else { return nil }
        let modules = last - first + 1
        let scale = max(1, scale)
        let size = (modules + 2 * quietZone) * scale
        var pixels = [UInt8](repeating: 255, count: size * size)
        for y in 0..<modules {
            for x in 0..<modules where dark[(y + first) * w + (x + first)] {
                for dy in 0..<scale {
                    let row = ((y + quietZone) * scale + dy) * size + (x + quietZone) * scale
                    for dx in 0..<scale { pixels[row + dx] = 0 }
                }
            }
        }
        guard let provider = CGDataProvider(data: Data(pixels) as CFData) else { return nil }
        return CGImage(width: size, height: size, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: size,
                       space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
                       provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
    }

    /// Whether each pixel is dark, read through an 8-bit gray context.
    private static func darkModules(_ image: CGImage) -> [Bool]? {
        let w = image.width, h = image.height
        var gray = [UInt8](repeating: 255, count: w * h)
        let ok = gray.withUnsafeMutableBytes { buffer -> Bool in
            guard let ctx = CGContext(data: buffer.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return false }
            ctx.interpolationQuality = .none
            ctx.draw(image, in: CGRect(x: 0, y: 0, width: w, height: h))
            return true
        }
        return ok ? gray.map { $0 < 128 } : nil
    }
}

/// The code on its white card, square, as large as the space allows, modules kept sharp.
struct TicketQRView: View {
    let secret: String
    @State private var image: CGImage?

    var body: some View {
        Group {
            if let image {
                Image(decorative: image, scale: 1)
                    .interpolation(.none)
                    .resizable()
                    .aspectRatio(1, contentMode: .fit)
            } else {
                Color.white.aspectRatio(1, contentMode: .fit)
            }
        }
        .background(Color.white)
        .clipShape(.rect(cornerRadius: 12, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.black.opacity(0.12), lineWidth: 1) }
        .environment(\.colorScheme, .light)
        // Drawn large, so no resampling softens the modules.
        .onAppear { if image == nil { image = TicketQR.image(secret, scale: 12) } }
        .onChange(of: secret) { _, s in image = TicketQR.image(s, scale: 12) }
    }
}

/// The screen at full brightness while a code shows, put back as it was when the screen goes or
/// the app leaves the foreground.
@MainActor
final class ScreenBrightness {
    static let shared = ScreenBrightness()
    private var saved: CGFloat?
    private var holders = 0

    private var screen: UIScreen? {
        (UIApplication.shared.connectedScenes.first { $0.activationState == .foregroundActive } as? UIWindowScene)?.screen
            ?? (UIApplication.shared.connectedScenes.first as? UIWindowScene)?.screen
    }

    func raise() {
        holders += 1
        guard holders == 1, let screen else { return }
        saved = screen.brightness
        screen.brightness = 1
    }

    func restore() {
        holders = max(0, holders - 1)
        guard holders == 0, let saved, let screen else { return }
        screen.brightness = saved
        self.saved = nil
    }
}
