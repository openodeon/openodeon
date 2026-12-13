import CryptoKit
import Foundation
import Observation
import OpenodeonCore

/// The theme's own font files (`ThemeFonts.displayFileId`, `bodyFileId`: media items of type
/// `font/ttf` or `font/otf`), on the device. A file is fetched once from its media item's address
/// (the original, which changes when the file does), kept in Application Support, where the
/// system does not purge it, so the theme draws offline and at the next launch from its first
/// frame, and removed once the theme names it no more. Until a file is here its role is drawn in
/// the theme's family or the system font. One that could not be fetched is asked for again after
/// each round of sync; one the system does not read as a font is not kept, and its address is not
/// asked again while the app runs.
@MainActor
@Observable
final class ThemeFontFiles {
    static let shared = ThemeFontFiles()

    /// The types of a theme's font file (the schema's `THEME_FONT_FILE_TYPES`), with the
    /// extension each is kept under.
    static let types = ["font/ttf": "ttf", "font/otf": "otf"]

    /// The files the app holds for the theme in use: media id to the file on disk.
    private(set) var files: [String: URL] = [:]

    @ObservationIgnored let directory: URL
    @ObservationIgnored private let fetch: @Sendable (URL) async -> Data?
    /// The addresses being fetched.
    @ObservationIgnored private var fetching: Set<URL> = []
    /// The addresses whose answer was no font the system reads.
    @ObservationIgnored private var refused: Set<URL> = []
    /// What the theme in use names: media id to its file's address and where it is kept.
    @ObservationIgnored private var wanted: [String: (remote: URL, local: URL)] = [:]

    init(directory: URL? = nil, fetch: (@Sendable (URL) async -> Data?)? = nil) {
        self.directory = directory
            ?? URL.applicationSupportDirectory.appending(path: "ThemeFonts", directoryHint: .isDirectory)
        self.fetch = fetch ?? Self.download
    }

    /// The font file of a media item as a theme may name it: its address and where it is kept
    /// (named by the address, so another file under the same media item is another file here).
    /// Nil for an item that is no font or has no address.
    func place(of media: MediaUpsert?) -> (remote: URL, local: URL)? {
        guard let media, let ext = Self.types[media.contentType], let address = media.url, let remote = URL(string: address) else { return nil }
        let name = SHA256.hash(data: Data(remote.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
        return (remote, directory.appending(path: "\(name).\(ext)"))
    }

    /// Makes the files `fonts` names the ones in use: those on disk at once, the others once
    /// fetched, and every other file here removed. `media` is the content the app holds.
    func use(_ fonts: ThemeFonts?, media: [String: MediaUpsert]) {
        var next: [String: (remote: URL, local: URL)] = [:]
        let named = [fonts?.displayFileId, fonts?.bodyFileId].compactMap { $0 }
        for id in named {
            guard next[id] == nil, let place = place(of: media[id]) else { continue }
            next[id] = place
        }
        wanted = next
        let held = next.mapValues(\.local).filter { FileManager.default.fileExists(atPath: $0.value.path) }
        if held != files { files = held }
        // Content that does not hold an item the theme names is not all there yet (a first sync
        // under way): what is on disk stays until it is.
        if named.allSatisfy({ media[$0] != nil }) { prune() }
        fetchMissing()
    }

    /// Asks for the files of the theme in use that are not on disk, but for those being fetched
    /// and those refused. Called with each theme and after each round of sync, so a file that
    /// could not be fetched is tried again.
    func fetchMissing() {
        for place in wanted.values
        where !fetching.contains(place.remote) && !refused.contains(place.remote)
            && !FileManager.default.fileExists(atPath: place.local.path) {
            fetching.insert(place.remote)
            Task { await self.bring(place.remote, to: place.local) }
        }
    }

    private func bring(_ remote: URL, to local: URL) async {
        let data = await fetch(remote)
        let directory = self.directory
        // Read as a font and written off the main actor.
        let kept: Bool? = await Task.detached { () -> Bool? in
            guard let data else { return nil }
            guard ThemeFontFace.reads(data) else { return false }
            do {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                try data.write(to: local, options: .atomic)
                return true
            } catch {
                return nil
            }
        }.value
        fetching.remove(remote)
        if kept == false { refused.insert(remote) }
        guard kept == true else { return }
        // The theme may have moved on while the file came.
        for (id, place) in wanted where place.local == local { files[id] = local }
        prune()
    }

    /// Removes the files no theme in use names.
    private func prune() {
        let keep = Set(wanted.values.map(\.local.lastPathComponent))
        let all = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        for file in all where !keep.contains(file.lastPathComponent) {
            try? FileManager.default.removeItem(at: file)
        }
    }

    /// The bytes at `url`, as the app reads a media file; nil when the server does not answer with
    /// them. A font is at most 5 MiB (the server's `FONT_MAX_BYTES`): a larger answer is not kept.
    private static let download: @Sendable (URL) async -> Data? = { url in
        var request = URLRequest(url: url)
        request.timeoutInterval = 30
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) ?? false,
              data.count <= 5 << 20
        else { return nil }
        return data
    }
}
