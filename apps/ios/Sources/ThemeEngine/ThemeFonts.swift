import CoreText
import OpenodeonCore
import SwiftUI

/// A font a theme draws with: a family it names (the schema's `THEME_FONTS`), as the file the app
/// carries in its `fonts` folder (`apps/fonts`: Latin, SIL Open Font License, each licence beside
/// its file), or its own font file from the media library, as `ThemeFontFiles` holds it on disk.
struct ThemeFontFace: Equatable, Sendable {
    /// Where the file is: its name without `.ttf` in the app's `fonts` folder, or a file on disk.
    enum Source: Equatable, Sendable {
        case bundled(String)
        case file(URL)
    }

    var source: Source
    /// The PostScript name of the file's font.
    var postScriptName: String
    /// The range of the file's `wght` axis; nil for a file of one cut, drawn as it is whatever
    /// weight is asked.
    var weights: ClosedRange<Double>?

    private init(file: String, postScriptName: String, weights: ClosedRange<Double>?) {
        self.init(source: .bundled(file), postScriptName: postScriptName, weights: weights)
    }

    /// The face of a family; nil for one this build does not know.
    static func named(_ font: ThemeFont) -> ThemeFontFace? {
        switch font {
        case .inter: ThemeFontFace(file: "inter", postScriptName: "Inter-Regular", weights: 100...900)
        case .spaceGrotesk: ThemeFontFace(file: "space-grotesk", postScriptName: "SpaceGrotesk-Light", weights: 300...700)
        case .dmSans: ThemeFontFace(file: "dm-sans", postScriptName: "DMSans9pt-Regular", weights: 100...1000)
        case .unbounded: ThemeFontFace(file: "unbounded", postScriptName: "Unbounded-Regular", weights: 200...900)
        case .archivoBlack: ThemeFontFace(file: "archivo-black", postScriptName: "ArchivoBlack-Regular", weights: nil)
        case .bebasNeue: ThemeFontFace(file: "bebas-neue", postScriptName: "BebasNeue-Regular", weights: nil)
        case .fraunces: ThemeFontFace(file: "fraunces", postScriptName: "Fraunces-Regular", weights: 100...900)
        case .playfairDisplay: ThemeFontFace(file: "playfair-display", postScriptName: "PlayfairDisplay-Regular", weights: 400...900)
        case .unknown: nil
        }
    }

    /// The face of a font file on disk (a theme's own, TrueType or OpenType): its name and the
    /// range of its `wght` axis are read from the file. Nil when no font can be read from it.
    init?(file url: URL) {
        guard let face = Self.files.font(at: url)?.face else { return nil }
        self = face
    }

    /// Whether `data` is a font file the system reads: what `ThemeFontFiles` asks before it keeps one.
    static func reads(_ data: Data) -> Bool {
        CGDataProvider(data: data as CFData).flatMap(CGFont.init) != nil
    }

    /// The font of each file read, so a theme applied again reads none twice. A file never changes
    /// under its name (`ThemeFontFiles` names it by its address).
    private static let files = Files()

    private final class Files: @unchecked Sendable {
        private let lock = NSLock()
        private var fonts: [URL: (face: ThemeFontFace, graphics: CGFont)?] = [:]

        /// The file's own font, not one of the named instances a variable file also lists; nil
        /// when none can be read. The file is mapped, so the font outlives a file removed since.
        func font(at url: URL) -> (face: ThemeFontFace, graphics: CGFont)? {
            lock.lock()
            defer { lock.unlock() }
            if let known = fonts[url] { return known }
            var read: (face: ThemeFontFace, graphics: CGFont)?
            if let data = try? Data(contentsOf: url, options: .mappedIfSafe),
               let provider = CGDataProvider(data: data as CFData), let graphics = CGFont(provider),
               let name = graphics.postScriptName as String?, !name.isEmpty {
                read = (ThemeFontFace(source: .file(url), postScriptName: name, weights: ThemeFontFace.weights(of: graphics)), graphics)
            }
            fonts[url] = .some(read)
            return read
        }
    }

    private init(source: Source, postScriptName: String, weights: ClosedRange<Double>?) {
        self.source = source
        self.postScriptName = postScriptName
        self.weights = weights
    }

    /// The range of a font's `wght` axis; nil without one.
    private static func weights(of graphics: CGFont) -> ClosedRange<Double>? {
        let font = CTFontCreateWithGraphicsFont(graphics, 12, nil, nil)
        return (CTFontCopyVariationAxes(font) as? [[CFString: Any]])?
            .first { ($0[kCTFontVariationAxisIdentifierKey] as? NSNumber) == Self.weightAxis }
            .flatMap { axis in
                guard let low = (axis[kCTFontVariationAxisMinimumValueKey] as? NSNumber)?.doubleValue,
                      let high = (axis[kCTFontVariationAxisMaximumValueKey] as? NSNumber)?.doubleValue,
                      low < high else { return nil }
                return low...high
            }
    }

    /// The value of the `wght` axis that draws `weight`, held to the file's range; nil for one cut.
    func axisValue(_ weight: Font.Weight) -> Double? {
        guard let weights else { return nil }
        return min(max(Self.cssWeight(weight), weights.lowerBound), weights.upperBound)
    }

    /// A weight on the 100 to 900 scale of the `wght` axis.
    static func cssWeight(_ weight: Font.Weight) -> Double {
        switch weight {
        case .ultraLight: 100
        case .thin: 200
        case .light: 300
        case .medium: 500
        case .semibold: 600
        case .bold: 700
        case .heavy: 800
        case .black: 900
        default: 400
        }
    }

    /// The font at `size` points and `weight`; nil when the file is missing or unreadable.
    /// Characters the file lacks are drawn in the system font. A family's file is registered for
    /// the process the first time it is asked for and found by its name. A theme's own file is
    /// drawn from the file itself and never registered: its name may be that of another file, or
    /// of a family the app carries.
    func font(size: CGFloat, weight: Font.Weight) -> CTFont? {
        switch source {
        case .file(let url):
            guard let graphics = Self.files.font(at: url)?.graphics else { return nil }
            let font = CTFontCreateWithGraphicsFont(graphics, size, nil, nil)
            guard let value = axisValue(weight) else { return font }
            let variation = [kCTFontVariationAttribute: [Self.weightAxis: value]] as CFDictionary
            return CTFontCreateCopyWithAttributes(font, size, nil, CTFontDescriptorCreateWithAttributes(variation))
        case .bundled(let file):
            guard Registry.shared.register(file) else { return nil }
            var attributes: [CFString: Any] = [kCTFontNameAttribute: postScriptName]
            if let value = axisValue(weight) {
                attributes[kCTFontVariationAttribute] = [Self.weightAxis: value]
            }
            let font = CTFontCreateWithFontDescriptor(CTFontDescriptorCreateWithAttributes(attributes as CFDictionary), size, nil)
            // A name CoreText does not know gives another font, never nil.
            return (CTFontCopyPostScriptName(font) as String).hasPrefix(postScriptName.prefix { $0 != "-" }) ? font : nil
        }
    }

    /// The `wght` axis' tag.
    private static let weightAxis = NSNumber(value: 0x7767_6874)

    /// The families' files registered so far, and those that could not be.
    private final class Registry: @unchecked Sendable {
        static let shared = Registry()
        private let lock = NSLock()
        private var done: [String: Bool] = [:]

        func register(_ file: String) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            if let known = done[file] { return known }
            var registered = false
            if let url = Bundle.main.url(forResource: file, withExtension: "ttf", subdirectory: "fonts") {
                var error: Unmanaged<CFError>?
                registered = CTFontManagerRegisterFontsForURL(url as CFURL, .process, &error)
                if let error {
                    // Registered before by another route is as good as registered.
                    registered = registered || CFErrorGetCode(error.takeRetainedValue()) == CTFontManagerError.alreadyRegistered.rawValue
                }
            }
            done[file] = registered
            return registered
        }
    }
}

/// The theme's two fonts and the text size the app is shown at. `display` draws the titles
/// (`largeTitle`, `title`, `title2`, `title3`), `body` everything else. A role's font is the
/// theme's own file when the app holds it (`files`: media id to the file on disk), else the family
/// it names; a role without either is the system font, in the theme's design.
struct ThemeFontSet: Equatable, Sendable {
    enum Role: Equatable, Sendable { case display, body }

    var display: ThemeFontFace?
    var body: ThemeFontFace?
    var textSize: DynamicTypeSize = .large

    init() {}

    init(_ fonts: ThemeFonts?, files: [String: URL] = [:], textSize: DynamicTypeSize) {
        func face(_ fileId: String?, _ family: ThemeFont?) -> ThemeFontFace? {
            fileId.flatMap { files[$0] }.flatMap(ThemeFontFace.init(file:)) ?? family.flatMap(ThemeFontFace.named)
        }
        display = face(fonts?.displayFileId, fonts?.display)
        body = face(fonts?.bodyFileId, fonts?.body)
        self.textSize = textSize
    }

    static func role(of style: Font.TextStyle) -> Role {
        switch style {
        case .largeTitle, .title, .title2, .title3: .display
        default: .body
        }
    }

    /// Whether the theme names a family for either role.
    var hasFamily: Bool { display != nil || body != nil }

    func face(_ role: Role) -> ThemeFontFace? {
        switch role {
        case .display: display
        case .body: body
        }
    }

    /// The size of a text style in points, at the text size the app is shown at.
    func size(of style: Font.TextStyle) -> CGFloat {
        let (base, uiStyle) = Self.metrics(style)
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(textSize))
        return UIFontMetrics(forTextStyle: uiStyle).scaledValue(for: base, compatibleWith: traits)
    }

    /// A text style's size at the default text size, and its UIKit name.
    static func metrics(_ style: Font.TextStyle) -> (CGFloat, UIFont.TextStyle) {
        switch style {
        case .largeTitle: (34, .largeTitle)
        case .title: (28, .title1)
        case .title2: (22, .title2)
        case .title3: (20, .title3)
        case .headline: (17, .headline)
        case .callout: (16, .callout)
        case .subheadline: (15, .subheadline)
        case .footnote: (13, .footnote)
        case .caption: (12, .caption1)
        case .caption2: (11, .caption2)
        default: (17, .body)
        }
    }
}

extension ThemeTokens {
    /// The tokens with the families scaled to `textSize` instead of the app's.
    func scaled(to textSize: DynamicTypeSize) -> ThemeTokens {
        var tokens = self
        tokens.fonts.textSize = textSize
        return tokens
    }

    /// The font of a text style: the theme's family for the style's role (or for `role`, where a
    /// view names one: the event's name in a bar is a title at `headline`'s size) at the style's
    /// size, scaled with the text size, else the system's. `headline` is semibold unless told
    /// otherwise, the others regular.
    func font(_ style: Font.TextStyle, _ weight: Font.Weight? = nil, _ role: ThemeFontSet.Role? = nil) -> Font {
        if let face = fonts.face(role ?? ThemeFontSet.role(of: style)),
           let font = face.font(size: fonts.size(of: style), weight: weight ?? (style == .headline ? .semibold : .regular)) {
            return Font(font)
        }
        // Without a family the design is the environment's (`odeonTheme`). With one the environment
        // has none, as a design there replaces a family by the system font, so the font carries it.
        guard fonts.hasFamily else {
            let system = Self.system(style)
            return weight.map { system.weight($0) } ?? system
        }
        return .system(style, design: fontDesign, weight: weight)
    }

    /// `text` with its strong runs in the bold of the family that draws `style`: a family's file is
    /// never made bold by the system. Unchanged where the system font draws it. A family has no
    /// italic, so emphasis stays upright.
    func strong(_ text: AttributedString, _ style: Font.TextStyle) -> AttributedString {
        guard fonts.face(ThemeFontSet.role(of: style)) != nil else { return text }
        var out = text
        for run in out.runs where run.inlinePresentationIntent?.contains(.stronglyEmphasized) == true {
            out[run.range].font = font(style, .bold)
        }
        return out
    }

    private static func system(_ style: Font.TextStyle) -> Font {
        switch style {
        case .largeTitle: .largeTitle
        case .title: .title
        case .title2: .title2
        case .title3: .title3
        case .headline: .headline
        case .callout: .callout
        case .subheadline: .subheadline
        case .footnote: .footnote
        case .caption: .caption
        case .caption2: .caption2
        default: .body
        }
    }

    /// A font of a fixed size, for text a view sizes itself: the family of `role`, else the
    /// system's, in `design` when the view asks for one.
    func font(size: CGFloat, weight: Font.Weight = .regular, design: Font.Design? = nil, _ role: ThemeFontSet.Role) -> Font {
        if let font = fonts.face(role)?.font(size: size, weight: weight) { return Font(font) }
        return .system(size: size, weight: weight, design: design ?? (fonts.hasFamily ? fontDesign : nil))
    }
}
