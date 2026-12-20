import CoreText
import OpenodeonCore
import XCTest
@testable import Openodeon

/// The theme's font families: the app carries a file for each and draws with it.
final class ThemeFontTests: XCTestCase {
    func testEveryFamilyIsCarriedAndDrawn() throws {
        let system = CTFontCopyFamilyName(CTFontCreateUIFontForLanguage(.system, 17, nil) ?? CTFontCreateWithName("Helvetica" as CFString, 17, nil)) as String
        let families: [ThemeFont: String] = [
            .inter: "Inter", .spaceGrotesk: "Space Grotesk", .dmSans: "DM Sans", .unbounded: "Unbounded", .archivoBlack: "Archivo Black",
            .bebasNeue: "Bebas Neue", .fraunces: "Fraunces", .playfairDisplay: "Playfair Display",
        ]
        XCTAssertEqual(Set(families.keys), Set(ThemeFont.known), "every family of the schema's list")
        for (id, family) in families {
            let face = try XCTUnwrap(ThemeFontFace.named(id), "\(id)")
            let font = try XCTUnwrap(face.font(size: 17, weight: .bold), "\(id): the file is in the app and registers")
            let name = CTFontCopyFamilyName(font) as String
            XCTAssertTrue(name.hasPrefix(family), "\(id) is drawn in \(name)")
            XCTAssertNotEqual(name, system)
            XCTAssertEqual(CTFontGetSize(font), 17)
            // The Latin files draw Latin text themselves.
            var glyphs = [CGGlyph](repeating: 0, count: 1)
            XCTAssertTrue(CTFontGetGlyphsForCharacters(font, [UniChar(0x41)], &glyphs, 1), "\(id) has an A")
        }
        XCTAssertNil(ThemeFontFace.named(.unknown("comicSans")))
    }
}
