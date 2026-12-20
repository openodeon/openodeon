import SwiftUI
import UIKit

/// The launch screen: the launch image inside a centred square of 136 points, on the launch
/// background, over the whole screen. The system's launch screen of a tenant build
/// (scripts/apply-tenant.sh) and Android's (`ui/LaunchScreen.kt`) draw the same; the size is the
/// largest Android's own splash screen shows whole.
struct LaunchScreenView: View {
    let image: UIImage?
    let background: Color

    /// The side of the image's square, in points.
    static let imageSide: CGFloat = 136

    var body: some View {
        GeometryReader { proxy in
            let side = Self.imageSide
            ZStack {
                background
                if let image {
                    Image(uiImage: image)
                        .resizable()
                        .scaledToFit()
                        .frame(width: side, height: side)
                        .transition(.opacity)
                        .accessibilityHidden(true)
                }
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .ignoresSafeArea()
    }
}

/// The launch screen the build was made with: the tenant's launch image (the asset `Splash`) and
/// launch background (the Info.plist's `OdeonLaunchBackground`, `#RRGGBB`), which the system
/// showed before the app's first frame (scripts/apply-tenant.sh). The event's app keeps it up
/// until its content shows, and one with a launch image for `shown` at least. Nil in a build
/// without either.
enum BuiltLaunchScreen {
    static let imageName = "Splash"
    /// How long a launch screen with a launch image stays at least, from the app's first frame:
    /// the content is ready within a few frames, too soon for the image to be seen. A launch
    /// background alone has nothing to look at and goes when the content is ready.
    static let shown: Duration = .seconds(1)
    static let backgroundKey = "OdeonLaunchBackground"

    @MainActor
    static func view(bundle: Bundle = .main) -> LaunchScreenView? {
        let image = UIImage(named: imageName, in: bundle, with: nil)
        let color = (bundle.object(forInfoDictionaryKey: backgroundKey) as? String).flatMap(Color.init(hex:))
        guard image != nil || color != nil else { return nil }
        return LaunchScreenView(image: image, background: color ?? Color(.systemBackground))
    }
}
