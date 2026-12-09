import Foundation

/// Picks the content locale: the device languages, in order, matched against the event's enabled
/// locales. For each language: the exact tag, then its shorter prefixes (`pt-BR` → `pt`), then
/// another region of the same language (`pt-PT` for `pt-BR`). Nothing matches: the event's default.
enum LocaleMatch {
    static func pick(preferred: [String], enabled: [String], defaultLocale: String) -> String {
        let lower = enabled.map { $0.lowercased() }
        func find(_ tag: String) -> String? {
            lower.firstIndex(of: tag.lowercased()).map { enabled[$0] }
        }
        for language in preferred {
            // iOS writes `en_US` in some places; BCP 47 uses `-`.
            let parts = language.replacingOccurrences(of: "_", with: "-").split(separator: "-").map(String.init)
            guard let base = parts.first else { continue }
            for n in stride(from: parts.count, to: 0, by: -1) {
                if let hit = find(parts.prefix(n).joined(separator: "-")) { return hit }
            }
            if let i = lower.firstIndex(where: { $0.split(separator: "-").first.map(String.init) == base.lowercased() }) {
                return enabled[i]
            }
        }
        return defaultLocale
    }
}
