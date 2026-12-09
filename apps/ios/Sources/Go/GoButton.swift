import CoreGraphics
import Foundation
import Observation

/// Where openodeon Go's preview button rests: against one side of the screen, some way
/// down it. A drag ends on the nearer side, so the button never stays over the middle of a page.
struct GoButtonPlacement: Equatable, Sendable {
    enum Side: String, Sendable {
        case left, right
    }

    var side: Side = .right
    /// 0 at the top of the room the button has, 1 at the bottom.
    var height: Double = 0.7

    /// The button's centre in a room of `size`, kept `margin` away from its edges.
    func center(in size: CGSize, diameter: CGFloat, margin: CGFloat) -> CGPoint {
        let inset = margin + diameter / 2
        let travel = max(0, size.height - 2 * inset)
        return CGPoint(x: side == .left ? inset : max(inset, size.width - inset), y: inset + travel * height)
    }

    /// The resting place nearest to where a drag let go.
    static func nearest(to point: CGPoint, in size: CGSize, diameter: CGFloat, margin: CGFloat) -> GoButtonPlacement {
        let inset = margin + diameter / 2
        let travel = size.height - 2 * inset
        let height = travel > 0 ? min(1, max(0, (point.y - inset) / travel)) : 0
        return GoButtonPlacement(side: point.x < size.width / 2 ? .left : .right, height: height)
    }
}

/// What the person chose about the preview button, kept across launches: where it rests, and
/// whether it shows at all. It is hidden until the person shows it; hidden, a shake opens the menu.
@MainActor
@Observable
final class GoButton {
    static let hiddenKey = "odeon.go.button.hidden"
    static let sideKey = "odeon.go.button.side"
    static let heightKey = "odeon.go.button.height"
    /// `-OdeonGoButton YES` shows the button at launch in a Debug build (development): a flow
    /// cannot shake the simulator, so it reaches the menu through the button.
    static let launchArgument = "OdeonGoButton"

    var hidden: Bool {
        didSet { defaults.set(hidden, forKey: Self.hiddenKey) }
    }

    var placement: GoButtonPlacement {
        didSet {
            defaults.set(placement.side.rawValue, forKey: Self.sideKey)
            defaults.set(placement.height, forKey: Self.heightKey)
        }
    }

    @ObservationIgnored private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        hidden = defaults.object(forKey: Self.hiddenKey) as? Bool ?? true
        #if DEBUG
        if defaults.bool(forKey: Self.launchArgument) { hidden = false }
        #endif
        var placement = GoButtonPlacement()
        if let side = defaults.string(forKey: Self.sideKey).flatMap(GoButtonPlacement.Side.init) { placement.side = side }
        if let height = defaults.object(forKey: Self.heightKey) as? Double { placement.height = min(1, max(0, height)) }
        self.placement = placement
    }
}
