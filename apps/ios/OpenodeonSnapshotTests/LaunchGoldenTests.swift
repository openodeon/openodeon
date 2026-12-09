import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden image of the launch screen: a wide launch image inside the centred square of 136
/// points, on the launch background. Pinned simulator as BlockGoldenTests.
@MainActor
final class LaunchGoldenTests: XCTestCase {
    func testTheLaunchImageSitsInACentredSquareOnTheBackground() {
        let image = UIGraphicsImageRenderer(size: CGSize(width: 400, height: 200)).image { context in
            UIColor.white.setFill()
            UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: 400, height: 200), cornerRadius: 40).fill()
            UIColor(red: 0.08, green: 0.43, blue: 0.71, alpha: 1).setFill()
            context.cgContext.fillEllipse(in: CGRect(x: 130, y: 30, width: 140, height: 140))
        }
        let view = LaunchScreenView(image: image, background: Color(hex: "#146EB4") ?? .black)
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: view.frame(width: 393, height: 852),
                           as: .image(precision: 1, perceptualPrecision: 0.98, layout: .fixed(width: 393, height: 852), traits: UITraitCollection(displayScale: 1)),
                           named: "image-on-background", testName: "launch")
        }
    }
}
