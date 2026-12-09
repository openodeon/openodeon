import Foundation

/// The draft's launch screen as openodeon Go previews it: the app document's launch image on its
/// launch background, else on the theme's. Go shows it when a draft that sets either opens, and
/// again from the preview menu.
struct GoLaunch: Equatable {
    /// The launch image's media id, when the draft names one.
    let imageId: String?
    /// The image's item, once the store has it: with the first sync round on a new preview.
    let image: MediaUpsert?
    /// `#RRGGBB`.
    let background: String
    /// The draft sets an image or a background: there is something to show when it opens.
    let customised: Bool

    /// How long the image's item and file are waited for before the screen goes without it.
    static let imageWait: Duration = .seconds(4)
    /// How long the launch screen stays once it is whole.
    static let shown: Duration = .milliseconds(1600)
    /// The width the image is asked at, in points: `LaunchScreenView.imageSide`.
    static let imagePoints: CGFloat = 136

    init(app: SnapshotApp?, media: [String: MediaUpsert]) {
        imageId = app?.splashId
        image = app?.splashId.flatMap { media[$0] }
        background = app?.splashColor ?? app?.theme.colors.background ?? ThemeEngine.shell.background ?? "#FFFFFF"
        customised = app?.splashId != nil || app?.splashColor != nil
    }
}
