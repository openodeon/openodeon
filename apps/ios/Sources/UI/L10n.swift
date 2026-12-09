import Foundation
import SwiftUI

/// Interface strings from Localizable.xcstrings, which codegen writes from the `app` PO catalog, in
/// the app's content locale, with the organizer's overrides from the snapshot (`strings`) on top.
///
/// Keys are catalog ids (`app.search.title`) and must be written as literals: the i18n check finds
/// them in the source. Arguments are passed as `(name, value)` in the order they first appear in
/// the English message, which is the order the compiled formats number them in; the names are what
/// an override (an ICU message) refers to.
/// The clock times are written on, when the person picked one in settings.
enum TimeFormat: String, Sendable, CaseIterable {
    case h12 = "12"
    case h24 = "24"

    var hourCycle: Locale.HourCycle { self == .h12 ? .oneToTwelve : .zeroToTwentyThree }
}

struct Strings: Sendable {
    /// The interface language, also used to format dates and numbers.
    let locale: Locale
    let overrides: [String: String]
    private let bundle: Bundle

    /// `region`: the device's, for dates and numbers (`en` content on a British phone shows 24-hour
    /// times), unless the locale names its own. `timeFormat`: the clock picked in settings, which
    /// times are written on whatever the locale's own is.
    init(localeIdentifier: String, overrides: [String: String] = [:], region: String? = nil, timeFormat: TimeFormat? = nil, main: Bundle = .main) {
        let hasRegion = localeIdentifier.replacingOccurrences(of: "_", with: "-").split(separator: "-").count > 1
        let base = Locale(identifier: region.flatMap { hasRegion ? nil : "\(localeIdentifier)_\($0)" } ?? localeIdentifier)
        if let timeFormat {
            var components = Locale.Components(locale: base)
            components.hourCycle = timeFormat.hourCycle
            locale = Locale(components: components)
        } else {
            locale = base
        }
        self.overrides = overrides
        bundle = Self.bundle(for: localeIdentifier, in: main)
    }

    func callAsFunction(_ id: String, _ args: (String, String)...) -> String {
        if let override = overrides[id] {
            return ICUMessage.format(override, values: Dictionary(args, uniquingKeysWith: { a, _ in a }), count: nil, locale: locale)
        }
        let format = bundle.localizedString(forKey: id, value: nil, table: nil)
        guard !args.isEmpty else { return format }
        return String(format: format, locale: locale, arguments: args.map { $0.1 as NSString })
    }

    /// A message whose only argument is a plural count.
    func plural(_ id: String, _ count: Int) -> String {
        if let override = overrides[id] {
            return ICUMessage.format(override, values: [:], count: count, locale: locale)
        }
        // The localized format keeps its plural rules (stringsdict) through `String(format:)`.
        return String(format: bundle.localizedString(forKey: id, value: nil, table: nil), locale: locale, arguments: [count])
    }

    /// The `.lproj` of the locale, else of its language, else English.
    static func bundle(for identifier: String, in main: Bundle) -> Bundle {
        let parts = identifier.replacingOccurrences(of: "_", with: "-").split(separator: "-").map(String.init)
        var candidates: [String] = []
        for n in stride(from: parts.count, to: 0, by: -1) {
            candidates.append(parts.prefix(n).joined(separator: "-"))
        }
        candidates.append("en")
        for name in candidates {
            if let path = main.path(forResource: name, ofType: "lproj") ?? main.path(forResource: name.lowercased(), ofType: "lproj"),
               let b = Bundle(path: path) {
                return b
            }
        }
        return main
    }
}

/// The ICU MessageFormat subset the catalogs use (`{name}` and one `{name, plural, ...}` with `#`),
/// for organizer overrides, which arrive as ICU text rather than compiled formats.
enum ICUMessage {
    static func format(_ message: String, values: [String: String], count: Int?, locale: Locale) -> String {
        var out = ""
        var i = message.startIndex
        while i < message.endIndex {
            let c = message[i]
            if c == "{", let close = matchingBrace(message, from: i) {
                let inner = String(message[message.index(after: i)..<close])
                out += argument(inner, values: values, count: count, locale: locale)
                i = message.index(after: close)
            } else {
                out.append(c)
                i = message.index(after: i)
            }
        }
        return out
    }

    private static func argument(_ inner: String, values: [String: String], count: Int?, locale: Locale) -> String {
        let parts = inner.split(separator: ",", maxSplits: 2, omittingEmptySubsequences: false)
            .map { $0.trimmingCharacters(in: .whitespaces) }
        if parts.count == 3, parts[1] == "plural" {
            let n = count ?? Int(values[parts[0]] ?? "") ?? 0
            let cases = pluralCases(parts[2])
            let category = pluralCategory(n, locale: locale)
            let text = cases[category] ?? cases["other"] ?? ""
            return format(text, values: values, count: count, locale: locale)
                .replacingOccurrences(of: "#", with: n.formatted(.number.locale(locale)))
        }
        return values[parts[0]] ?? ""
    }

    /// `one {# set} other {# sets}` to `["one": "# set", "other": "# sets"]`.
    private static func pluralCases(_ body: String) -> [String: String] {
        var out: [String: String] = [:]
        var i = body.startIndex
        while i < body.endIndex {
            guard let open = body[i...].firstIndex(of: "{"), let close = matchingBrace(body, from: open) else { break }
            let key = body[i..<open].trimmingCharacters(in: .whitespaces)
            out[key] = String(body[body.index(after: open)..<close])
            i = body.index(after: close)
        }
        return out
    }

    private static func matchingBrace(_ s: String, from open: String.Index) -> String.Index? {
        var depth = 0
        var i = open
        while i < s.endIndex {
            if s[i] == "{" { depth += 1 }
            if s[i] == "}" {
                depth -= 1
                if depth == 0 { return i }
            }
            i = s.index(after: i)
        }
        return nil
    }

    /// CLDR's `one` for the launch languages: French and Portuguese count 0 as one.
    static func pluralCategory(_ n: Int, locale: Locale) -> String {
        let language = locale.language.languageCode?.identifier ?? "en"
        if ["fr", "pt"].contains(language) { return n == 0 || n == 1 ? "one" : "other" }
        return n == 1 ? "one" : "other"
    }
}

extension EnvironmentValues {
    @Entry var strings = Strings(localeIdentifier: "en")
}
