import CoreText
import OpenodeonCore
import SwiftUI
import XCTest
@testable import Openodeon

/// The theme's font families: which role a text style takes, the weight a file can draw, the
/// files the app carries, and the system font where the theme names no family.
final class ThemeFontTests: XCTestCase {
    private func tokens(_ fonts: ThemeFonts?, textSize: DynamicTypeSize = .large) -> ThemeTokens {
        var theme = ThemeEngine.defaultTheme
        theme.fonts = fonts
        return ThemeEngine.tokens(for: theme, reduceMotion: false, textSize: textSize)
    }

    func testTitlesAreHeadingsAndTheRestIsText() {
        for style in [Font.TextStyle.largeTitle, .title, .title2, .title3] {
            XCTAssertEqual(ThemeFontSet.role(of: style), .display, "\(style)")
        }
        for style in [Font.TextStyle.headline, .body, .callout, .subheadline, .footnote, .caption, .caption2] {
            XCTAssertEqual(ThemeFontSet.role(of: style), .body, "\(style)")
        }
    }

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

    func testAWeightIsHeldToTheFilesRange() throws {
        let grotesk = try XCTUnwrap(ThemeFontFace.named(.spaceGrotesk))
        XCTAssertEqual(grotesk.axisValue(.regular), 400)
        XCTAssertEqual(grotesk.axisValue(.heavy), 700)
        XCTAssertEqual(grotesk.axisValue(.ultraLight), 300)
        XCTAssertEqual(try XCTUnwrap(ThemeFontFace.named(.playfairDisplay)).axisValue(.light), 400)
        XCTAssertEqual(try XCTUnwrap(ThemeFontFace.named(.fraunces)).axisValue(.regular), 400)
        XCTAssertNil(try XCTUnwrap(ThemeFontFace.named(.archivoBlack)).axisValue(.bold), "one cut, drawn as it is")

        // The axis is set, whatever the file's own default: Fraunces' is 900.
        let weight = NSNumber(value: 0x7767_6874)
        for (asked, value) in [(Font.Weight.regular, 400.0), (.bold, 700.0)] {
            let font = try XCTUnwrap(ThemeFontFace.named(.fraunces)?.font(size: 20, weight: asked))
            let variation = CTFontCopyVariation(font) as? [NSNumber: NSNumber]
            XCTAssertEqual(variation?[weight]?.doubleValue, value)
        }
    }

    func testARoleWithoutAFamilyIsTheSystemFont() {
        let none = tokens(nil)
        XCTAssertEqual(none.font(.subheadline, .semibold), Font.subheadline.weight(.semibold))
        XCTAssertEqual(none.font(.title3), Font.title3)
        XCTAssertEqual(none.font(.headline), Font.headline)
        XCTAssertEqual(none.font(size: 32, weight: .bold, design: .rounded, .display), Font.system(size: 32, weight: .bold, design: .rounded))

        let headings = tokens(ThemeFonts(display: .unbounded))
        XCTAssertEqual(headings.font(.body), Font.system(.body, design: .default), "text keeps the system font, in the theme's design")
        XCTAssertEqual(headings.font(.footnote, .semibold), Font.system(.footnote, design: .default, weight: .semibold))
        XCTAssertNotEqual(headings.font(.title2, .bold), Font.title2.weight(.bold))
        XCTAssertNotEqual(headings.font(.headline, .bold, .display), Font.headline.weight(.bold), "a view names the role")

        let unknown = tokens(ThemeFonts(display: .unknown("comicSans"), body: .inter))
        XCTAssertEqual(unknown.font(.title), Font.system(.title, design: .default), "a family this build does not know")
        XCTAssertNotEqual(unknown.font(.footnote), Font.footnote)
    }

    func testAFamilyFollowsTheTextSize() {
        XCTAssertEqual(tokens(ThemeFonts(body: .inter)).fonts.size(of: .body), 17)
        XCTAssertEqual(tokens(ThemeFonts(body: .inter)).fonts.size(of: .title2), 22)
        XCTAssertGreaterThan(tokens(ThemeFonts(body: .inter), textSize: .xxxLarge).fonts.size(of: .body), 17)
        XCTAssertLessThan(tokens(ThemeFonts(body: .inter), textSize: .small).fonts.size(of: .footnote), 13)
    }

    // MARK: A theme's own font file

    /// A file of the app's `fonts` folder, copied where an uploaded one would be kept.
    private func upload(_ name: String, to directory: URL) throws -> URL {
        let source = try XCTUnwrap(Bundle.main.url(forResource: name, withExtension: "ttf", subdirectory: "fonts"))
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let copy = directory.appending(path: "\(name)-\(UUID().uuidString).ttf")
        try FileManager.default.copyItem(at: source, to: copy)
        return copy
    }

    private func scratch() -> URL {
        let directory = FileManager.default.temporaryDirectory.appending(path: "theme-fonts-\(UUID().uuidString)")
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        return directory
    }

    private func item(_ id: String, type: String = "font/ttf", url: String? = "https://media.test/o/m/sig") -> MediaUpsert {
        MediaUpsert(id: id, fileId: "f", contentType: type, size: 1, schemaVersion: 1, url: url, updatedAt: "2026-01-01T00:00:00Z")
    }

    func testAFileIsReadForItsNameAndItsWeights() throws {
        let directory = scratch()
        let variable = try XCTUnwrap(ThemeFontFace(file: try upload("inter", to: directory)))
        XCTAssertEqual(variable.postScriptName, "Inter-Regular")
        XCTAssertEqual(variable.weights, 100...900, "the axis is read from the file")
        XCTAssertEqual(variable.axisValue(.bold), 700)
        let grotesk = try XCTUnwrap(ThemeFontFace(file: try upload("space-grotesk", to: directory)))
        XCTAssertEqual(grotesk.axisValue(.heavy), 700, "held to the file's range")

        let oneCut = try XCTUnwrap(ThemeFontFace(file: try upload("archivo-black", to: directory)))
        XCTAssertNil(oneCut.weights)
        XCTAssertNil(oneCut.axisValue(.bold), "one cut, drawn as it is")
        let bold = try XCTUnwrap(oneCut.font(size: 20, weight: .bold))
        let regular = try XCTUnwrap(oneCut.font(size: 20, weight: .regular))
        XCTAssertEqual(CTFontCopyPostScriptName(bold) as String, CTFontCopyPostScriptName(regular) as String)
        XCTAssertFalse(CTFontGetSymbolicTraits(bold).contains(.traitBold) != CTFontGetSymbolicTraits(regular).contains(.traitBold), "never emboldened")

        let junk = directory.appending(path: "junk.ttf")
        try Data("not a font".utf8).write(to: junk)
        XCTAssertNil(ThemeFontFace(file: junk))
    }

    /// The advance of the letter A in `font`, which tells two typefaces apart.
    private func advanceOfA(_ font: CTFont) -> CGFloat {
        var glyphs = [CGGlyph](repeating: 0, count: 1)
        XCTAssertTrue(CTFontGetGlyphsForCharacters(font, [UniChar(0x41)], &glyphs, 1))
        return CTFontGetAdvancesForGlyphs(font, .horizontal, glyphs, nil, 1)
    }

    func testAFileIsDrawnAtTheSizeAndWeightAsked() throws {
        let directory = scratch()
        let weight = NSNumber(value: 0x7767_6874)
        let grotesk = try XCTUnwrap(ThemeFontFace(file: try upload("space-grotesk", to: directory)))
        for (asked, value) in [(Font.Weight.regular, 400.0), (.bold, 700.0), (.black, 700.0), (.ultraLight, 300.0)] {
            let font = try XCTUnwrap(grotesk.font(size: 21, weight: asked))
            XCTAssertEqual(CTFontGetSize(font), 21)
            // An axis at the file's default, Space Grotesk's 300, is not listed.
            XCTAssertEqual((CTFontCopyVariation(font) as? [NSNumber: NSNumber])?[weight]?.doubleValue ?? 300, value, "\(asked)")
            XCTAssertTrue((CTFontCopyFamilyName(font) as String).hasPrefix("Space Grotesk"))
        }
        XCTAssertNotEqual(advanceOfA(try XCTUnwrap(grotesk.font(size: 21, weight: .bold))), advanceOfA(try XCTUnwrap(grotesk.font(size: 21, weight: .regular))), "the axis draws")

        // Scaled with the text size, as a family is.
        var theme = ThemeEngine.defaultTheme
        theme.fonts = ThemeFonts(bodyFileId: "m1")
        let file = try upload("inter", to: directory)
        let large = ThemeEngine.tokens(for: theme, reduceMotion: false, textSize: .xxxLarge, fontFiles: ["m1": file])
        XCTAssertGreaterThan(large.fonts.size(of: .body), 17)
        XCTAssertNotEqual(large.font(.body), ThemeEngine.tokens(for: theme, reduceMotion: false, fontFiles: ["m1": file]).font(.body))
    }

    func testTwoFilesOfOneNameAreTwoFonts() throws {
        let directory = scratch()
        // Bebas Neue under Unbounded's name: the two names are as long, so the bytes are swapped in place.
        let bebas = try XCTUnwrap(Bundle.main.url(forResource: "bebas-neue", withExtension: "ttf", subdirectory: "fonts"))
        var bytes = try Data(contentsOf: bebas)
        var swapped = 0
        for encoding in [String.Encoding.ascii, .utf16BigEndian] {
            let from = try XCTUnwrap("BebasNeue-Regular".data(using: encoding)), to = try XCTUnwrap("Unbounded-Regular".data(using: encoding))
            var start = bytes.startIndex
            while let found = bytes.range(of: from, in: start..<bytes.endIndex) {
                bytes.replaceSubrange(found, with: to)
                start = found.upperBound
                swapped += 1
            }
        }
        XCTAssertGreaterThan(swapped, 0)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let renamedFile = directory.appending(path: "renamed.ttf")
        try bytes.write(to: renamedFile)

        // The family the app carries is registered under that name, and a file of the theme has it too.
        let family = try XCTUnwrap(ThemeFontFace.named(.unbounded)?.font(size: 40, weight: .regular))
        let own = try XCTUnwrap(ThemeFontFace(file: try upload("unbounded", to: directory)))
        let renamed = try XCTUnwrap(ThemeFontFace(file: renamedFile))
        XCTAssertEqual(own.postScriptName, "Unbounded-Regular")
        XCTAssertEqual(renamed.postScriptName, "Unbounded-Regular", "one name")
        XCTAssertNotEqual(own, renamed)

        let genuine = try XCTUnwrap(ThemeFontFace(file: try upload("bebas-neue", to: directory))?.font(size: 40, weight: .regular))
        let drawn = try XCTUnwrap(renamed.font(size: 40, weight: .regular))
        XCTAssertEqual(advanceOfA(drawn), advanceOfA(genuine), "each file draws its own glyphs")
        XCTAssertNotEqual(advanceOfA(drawn), advanceOfA(family))
        XCTAssertEqual(advanceOfA(try XCTUnwrap(own.font(size: 40, weight: .regular))), advanceOfA(family))
        // Asked again, and through a copy as SwiftUI makes them, it is still the file's.
        XCTAssertEqual(advanceOfA(try XCTUnwrap(renamed.font(size: 40, weight: .bold))), advanceOfA(genuine))
        XCTAssertEqual(advanceOfA(CTFontCreateCopyWithAttributes(drawn, 40, nil, nil)), advanceOfA(genuine))

        // A file removed since (a theme that moved on) still draws what was read.
        try FileManager.default.removeItem(at: renamedFile)
        XCTAssertEqual(advanceOfA(try XCTUnwrap(renamed.font(size: 40, weight: .regular))), advanceOfA(genuine))
    }

    func testAFileWinsOverTheFamilyOfItsRoleWhenTheAppHoldsIt() throws {
        let file = try upload("archivo-black", to: scratch())
        var theme = ThemeEngine.defaultTheme
        theme.fonts = ThemeFonts(display: .unbounded, body: .inter, displayFileId: "m1", bodyFileId: "m2")
        let held = ThemeEngine.tokens(for: theme, reduceMotion: false, fontFiles: ["m1": file])
        XCTAssertEqual(held.fonts.display?.source, .file(file))
        XCTAssertEqual(held.fonts.display?.postScriptName, "ArchivoBlack-Regular")
        XCTAssertEqual(held.fonts.body, ThemeFontFace.named(.inter), "a file the app does not hold yet leaves the family")
        let none = ThemeEngine.tokens(for: theme, reduceMotion: false)
        XCTAssertEqual(none.fonts.display, ThemeFontFace.named(.unbounded))

        theme.fonts = ThemeFonts(displayFileId: "m1")
        XCTAssertNil(ThemeEngine.tokens(for: theme, reduceMotion: false).fonts.display, "no file and no family: the system font")
        XCTAssertEqual(ThemeEngine.tokens(for: theme, reduceMotion: false).font(.title), Font.title)
        XCTAssertNotEqual(ThemeEngine.tokens(for: theme, reduceMotion: false, fontFiles: ["m1": file]).font(.title), Font.title)
    }

    @MainActor
    func testFilesAreFetchedOnceKeptAndPruned() async throws {
        let directory = scratch()
        let bytes = try Data(contentsOf: try XCTUnwrap(Bundle.main.url(forResource: "bebas-neue", withExtension: "ttf", subdirectory: "fonts")))
        let asked = Asked()
        let fetch: @Sendable (URL) async -> Data? = { url in
            await asked.add(url)
            return url.absoluteString.contains("gone") ? nil : bytes
        }
        let fonts = ThemeFonts(displayFileId: "m1", bodyFileId: "m2")
        let media = ["m1": item("m1"), "m2": item("m2", type: "image/png", url: "https://media.test/o/m2/sig"), "m3": item("m3", url: nil)]

        let store = ThemeFontFiles(directory: directory, fetch: fetch)
        XCTAssertNil(store.place(of: media["m2"]), "no font")
        XCTAssertNil(store.place(of: media["m3"]), "no address")
        store.use(fonts, media: media)
        XCTAssertEqual(store.files, [:], "not there yet")
        store.use(fonts, media: media)
        let local = try XCTUnwrap(store.place(of: media["m1"])?.local)
        try await waitFor { store.files["m1"] == local }
        let first = await asked.urls
        XCTAssertEqual(first, [URL(string: "https://media.test/o/m/sig")!], "one request, and none for what is no font")
        XCTAssertEqual(try Data(contentsOf: local), bytes)
        XCTAssertEqual(store.files.count, 1)

        // Another run of the app: the file is there at once, with no request.
        let again = ThemeFontFiles(directory: directory, fetch: fetch)
        again.use(fonts, media: media)
        XCTAssertEqual(again.files, ["m1": local])
        let second = await asked.urls
        XCTAssertEqual(second.count, 1)

        // The media item's file changed: another address, another file, and the old one goes.
        let changed = ["m1": item("m1", url: "https://media.test/o/m/sig2")]
        again.use(fonts, media: changed)
        XCTAssertEqual(again.files, [:], "the theme's family or the system font until it is here")
        let next = try XCTUnwrap(again.place(of: changed["m1"])?.local)
        try await waitFor { again.files["m1"] == next }
        XCTAssertFalse(FileManager.default.fileExists(atPath: local.path))

        // Content that does not hold the item yet keeps what is on disk; a theme without files removes it.
        again.use(fonts, media: [:])
        XCTAssertTrue(FileManager.default.fileExists(atPath: next.path))
        again.use(ThemeFonts(display: .inter), media: changed)
        XCTAssertEqual(again.files, [:])
        XCTAssertFalse(FileManager.default.fileExists(atPath: next.path))

        // A file that cannot be fetched is absent, and asked for again the next time.
        let gone = ["m1": item("m1", url: "https://media.test/gone")]
        again.use(fonts, media: gone)
        try await waitFor { await asked.urls.count == 3 }
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(again.files, [:])
        again.use(fonts, media: gone)
        try await waitFor { await asked.urls.count == 4 }
    }

    @MainActor
    func testWhatIsNoFontIsNotKeptAndAskedOnceAndAFailedFetchIsAskedAgainWithoutNewContent() async throws {
        let directory = scratch()
        let bytes = try Data(contentsOf: try XCTUnwrap(Bundle.main.url(forResource: "bebas-neue", withExtension: "ttf", subdirectory: "fonts")))
        let asked = Asked()
        let answers = Answers()
        let fetch: @Sendable (URL) async -> Data? = { url in
            await asked.add(url)
            return await answers.next()
        }
        let store = ThemeFontFiles(directory: directory, fetch: fetch)
        let fonts = ThemeFonts(displayFileId: "m1")
        let media = ["m1": item("m1")]
        let local = try XCTUnwrap(store.place(of: media["m1"])?.local)

        // No answer: asked again after a round of sync, with the content as it was.
        await answers.set([nil, bytes])
        store.use(fonts, media: media)
        try await waitFor { await asked.urls.count == 1 }
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(store.files, [:])
        store.fetchMissing()
        try await waitFor { store.files["m1"] == local }
        store.fetchMissing()
        try await Task.sleep(for: .milliseconds(50))
        let held = await asked.urls.count
        XCTAssertEqual(held, 2, "a file that is here is not asked for")

        // An answer that is no font: not kept, and its address is not asked again.
        let junk = ["m1": item("m1", url: "https://media.test/o/m/junk")]
        let refused = try XCTUnwrap(store.place(of: junk["m1"])?.local)
        await answers.set([Data("<html>not a font</html>".utf8), bytes])
        store.use(fonts, media: junk)
        try await waitFor { await asked.urls.count == 3 }
        try await Task.sleep(for: .milliseconds(50))
        store.use(fonts, media: junk)
        store.fetchMissing()
        try await Task.sleep(for: .milliseconds(50))
        let after = await asked.urls.count
        XCTAssertEqual(after, 3)
        XCTAssertEqual(store.files, [:])
        XCTAssertFalse(FileManager.default.fileExists(atPath: refused.path))
        XCTAssertFalse(ThemeFontFace.reads(Data()))
        XCTAssertTrue(ThemeFontFace.reads(bytes))
    }

    private actor Answers {
        private var answers: [Data?] = []
        func set(_ next: [Data?]) { answers = next }
        func next() -> Data? { answers.isEmpty ? nil : answers.removeFirst() }
    }

    private actor Asked {
        var urls: [URL] = []
        func add(_ url: URL) { urls.append(url) }
    }

    @MainActor
    private func waitFor(_ done: @MainActor () async -> Bool) async throws {
        for _ in 0..<200 {
            if await done() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("timed out")
    }
}

