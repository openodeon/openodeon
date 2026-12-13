import SwiftUI

/// Markdown as the web renders it, natively: headings, paragraphs, bullet and numbered
/// lists, quotes, `***` rules and images on their own line, with bold, italic, code and links
/// inline. Link destinations resolve like a link target: `participant:<id>`, `place:<id>`,
/// `article:<id>` and `session:<id>` open the detail screen; http(s) opens the in-app browser;
/// `mailto:` and `tel:` go to the system; `page:<id>` opens the page's address on the website
/// (`event.pageUrls`) in the in-app browser. Anything else, and a page without an address, leave
/// their text. `![alt](media:<id>)` is the media item; an image may otherwise only come from
/// https.
struct MarkdownText: View {
    enum Part: Equatable {
        case heading(level: Int, text: String)
        case paragraph(String)
        case bullets([String])
        case numbered([String])
        case quote(String)
        case image(alt: String, src: String)
        case rule
    }

    let markdown: String
    var color: Color?
    var alignment: HorizontalAlignment = .leading
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.content) private var content

    var body: some View {
        VStack(alignment: alignment, spacing: theme.spacing(10)) {
            ForEach(Array(Self.parse(markdown).enumerated()), id: \.offset) { _, part in
                partView(part)
            }
        }
        .frame(maxWidth: .infinity, alignment: Alignment(horizontal: alignment, vertical: .center))
        .multilineTextAlignment(alignment == .center ? .center : .leading)
        .environment(\.openURL, OpenURLAction { url in
            Self.open(url, actions: actions)
            return .handled
        })
    }

    private var bodyColor: Color { color ?? theme.colors.text.opacity(0.9) }

    @ViewBuilder private func partView(_ part: Part) -> some View {
        switch part {
        case .heading(let level, let s):
            let style: Font.TextStyle = level <= 1 ? .title2 : level == 2 ? .title3 : .headline
            Text(theme.strong(Self.inline(pageUrls: content.pageUrls, s), style))
                .font(level <= 2 ? theme.font(style, .bold) : theme.font(style))
                .foregroundStyle(color ?? theme.colors.text)
                .accessibilityAddTraits(.isHeader)
                .padding(.top, 4)
        case .paragraph(let s):
            Text(theme.strong(Self.inline(pageUrls: content.pageUrls, s), .body)).font(theme.font(.body)).foregroundStyle(bodyColor).lineSpacing(3)
        case .bullets(let items), .numbered(let items):
            let numbered = if case .numbered = part { true } else { false }
            VStack(alignment: .leading, spacing: theme.spacing(6)) {
                ForEach(Array(items.enumerated()), id: \.offset) { i, item in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        if numbered {
                            Text(verbatim: "\(i + 1).").font(theme.font(.body).monospacedDigit()).foregroundStyle(theme.colors.muted)
                        } else {
                            Circle().fill(theme.colors.primaryIcon).frame(width: 6, height: 6)
                                .alignmentGuide(.firstTextBaseline) { $0[.bottom] + 1 }
                                .accessibilityHidden(true)
                        }
                        Text(theme.strong(Self.inline(pageUrls: content.pageUrls, item), .body)).font(theme.font(.body)).foregroundStyle(bodyColor)
                    }
                }
            }
        case .quote(let s):
            Text(theme.strong(Self.inline(pageUrls: content.pageUrls, s), .body)).font(theme.font(.body).italic()).foregroundStyle(theme.colors.muted)
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Capsule().fill(theme.colors.primaryIcon.opacity(0.5)).frame(width: 3) }
        case .image(let alt, let src):
            if src.hasPrefix("media:") {
                MediaImage(mediaId: String(src.dropFirst(6)).lowercased(), fit: .fit)
                    .aspectRatio(16 / 10, contentMode: .fit)
                    .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                    .accessibilityLabel(alt)
                    .opensPicture(String(src.dropFirst(6)).lowercased(), alt: alt)
            } else if let url = URL(string: src), url.scheme == "https" {
                URLImage(url: url)
                    .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                    .accessibilityLabel(alt)
                    .accessibilityHidden(alt.isEmpty)
                    .opensPictureURL(url, alt: alt)
            }
        case .rule:
            Divider().overlay(theme.colors.border)
        }
    }

    @MainActor static func open(_ url: URL, actions: AppActions) {
        let scheme = url.scheme?.lowercased() ?? ""
        let id = url.absoluteString.split(separator: ":", maxSplits: 1).last.map(String.init) ?? ""
        switch scheme {
        case "participant": actions.navigate(.participant(id))
        case "place": actions.navigate(.place(id))
        case "article": actions.navigate(.article(id))
        case "session": actions.navigate(.session(id))
        case "activity": actions.navigate(.activity(id))
        case "http", "https": actions.browse(url)
        case "mailto", "tel": actions.openExternal(url)
        default: break
        }
    }

    nonisolated static func parse(_ md: String) -> [Part] {
        var parts: [Part] = []
        var para: [String] = []
        var list: [String] = []
        var listNumbered = false
        var quote: [String] = []
        func flush() {
            if !para.isEmpty { parts.append(.paragraph(para.joined(separator: " "))); para = [] }
            if !list.isEmpty { parts.append(listNumbered ? .numbered(list) : .bullets(list)); list = [] }
            if !quote.isEmpty { parts.append(.quote(quote.joined(separator: " "))); quote = [] }
        }
        for raw in md.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.isEmpty { flush(); continue }
            if line.hasPrefix("#") {
                let level = line.prefix { $0 == "#" }.count
                if level <= 6, line.dropFirst(level).hasPrefix(" ") {
                    flush()
                    parts.append(.heading(level: level, text: line.dropFirst(level).trimmingCharacters(in: .whitespaces)))
                    continue
                }
            }
            if ["***", "---", "___"].contains(line) { flush(); parts.append(.rule); continue }
            if let image = imageLine(line) { flush(); parts.append(image); continue }
            if line.hasPrefix("> ") || line == ">" {
                if !para.isEmpty || !list.isEmpty { flush() }
                quote.append(String(line.dropFirst(min(2, line.count))))
                continue
            }
            if line.hasPrefix("- ") || line.hasPrefix("* ") || line.hasPrefix("+ ") {
                if !para.isEmpty || !quote.isEmpty || (listNumbered && !list.isEmpty) { flush() }
                listNumbered = false
                list.append(String(line.dropFirst(2)))
                continue
            }
            if let dot = line.firstIndex(where: { $0 == "." || $0 == ")" }), dot > line.startIndex,
               line[..<dot].allSatisfy(\.isNumber), line[line.index(after: dot)...].hasPrefix(" ") {
                if !para.isEmpty || !quote.isEmpty || (!listNumbered && !list.isEmpty) { flush() }
                listNumbered = true
                list.append(line[line.index(after: dot)...].trimmingCharacters(in: .whitespaces))
                continue
            }
            if !list.isEmpty || !quote.isEmpty { flush() }
            para.append(line)
        }
        flush()
        return parts
    }

    /// `![alt](src)` alone on a line, with an optional `"title"` after the address that is dropped.
    nonisolated static func imageLine(_ line: String) -> Part? {
        guard line.hasPrefix("!["), line.hasSuffix(")"), let close = line.range(of: "](") else { return nil }
        let alt = String(line[line.index(line.startIndex, offsetBy: 2)..<close.lowerBound])
        let inside = line[close.upperBound..<line.index(before: line.endIndex)]
        let src = String(inside.prefix { !$0.isWhitespace })
        return .image(alt: alt, src: src)
    }

    /// Inline markdown; links whose destination leads nowhere keep their text only.
    nonisolated static func inline(pageUrls: [String: URL] = [:], _ s: String) -> AttributedString {
        var out = (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
        for run in out.runs {
            guard let url = run.link else { continue }
            let scheme = url.scheme?.lowercased() ?? ""
            if scheme == "page" {
                let id = url.absoluteString.split(separator: ":", maxSplits: 1).last.map(String.init) ?? ""
                out[run.range].link = pageUrls[id]
            } else if !["participant", "place", "article", "session", "activity", "http", "https", "mailto", "tel"].contains(scheme) {
                out[run.range].link = nil
            }
        }
        return out
    }

    /// Plain text of the first `limit` characters, for excerpts.
    nonisolated static func excerpt(_ s: String, limit: Int) -> String {
        let plain = String(inline(s.replacingOccurrences(of: "\n", with: " ")).characters)
            .replacingOccurrences(of: "#", with: "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
        guard plain.count > limit else { return plain }
        let cut = plain.prefix(limit)
        return (cut.lastIndex(of: " ").map { String(cut[..<$0]) } ?? String(cut)) + "…"
    }
}
