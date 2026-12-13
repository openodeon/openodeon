import SwiftUI

// MARK: news@1

/// Articles, newest first by default: rows with the date (`list`) or cards with the cover (`grid`).
/// `paginate` shows them a page at a time with a button for more.
struct NewsBlockView: View {
    let block: NewsBlock
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @State private var pages = 1

    static let pageSize = 10

    var body: some View {
        let all = content.articles(block.id)
        if !all.isEmpty {
            let shown = block.props.paginate == true ? Array(all.prefix(pages * Self.pageSize)) : all
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                if block.variant == "grid" {
                    VStack(spacing: 14) { ForEach(shown, id: \.id) { ArticleCard(article: $0) } }
                        .padding(.horizontal, inset)
                } else {
                    VStack(spacing: 0) {
                        ForEach(Array(shown.enumerated()), id: \.element.id) { i, a in
                            ArticleRow(article: a)
                            if i < shown.count - 1 { RowDivider() }
                        }
                    }
                    .odeonCard()
                    .padding(.horizontal, inset)
                }
                if shown.count < all.count {
                    Button { withAnimation(theme.animation()) { pages += 1 } } label: { ActionLabel(title: t("app.news.more"), secondary: true) }
                        .buttonStyle(PressableStyle())
                        .padding(.horizontal, inset)
                }
            }
        }
    }
}

extension ArticleUpsert {
    var date: Date? { EventTime.parse(publishedAt) ?? EventTime.parse(updatedAt) }
}

struct ArticleRow: View {
    let article: ArticleUpsert
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t
    @Environment(\.displayTimeZone) private var timeZone

    var body: some View {
        Button { actions.navigate(.article(article.id)) } label: {
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        if article.pinned == true { Badge(text: t("app.news.pinned"), color: theme.colors.primaryText) }
                        if let d = article.date {
                            Text(EventTime.date(d, timeZone: timeZone, locale: t.locale)).font(theme.font(.caption, .semibold)).foregroundStyle(theme.colors.muted)
                        }
                    }
                    Text(article.title).font(theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                    if let b = article.body, !b.isEmpty {
                        Text(MarkdownText.excerpt(b, limit: 140)).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(2)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                if article.coverId != nil {
                    MediaImage(mediaId: article.coverId, seed: article.id)
                        .frame(width: 72, height: 72)
                        .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                }
            }
            .padding(14)
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("article.\(article.id)")
    }
}

struct ArticleCard: View {
    let article: ArticleUpsert
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.strings) private var t
    @Environment(\.displayTimeZone) private var timeZone

    var body: some View {
        Button { actions.navigate(.article(article.id)) } label: {
            VStack(alignment: .leading, spacing: 0) {
                MediaImage(mediaId: article.coverId, seed: article.id).aspectRatio(16 / 9, contentMode: .fit)
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        if article.pinned == true { Badge(text: t("app.news.pinned"), color: theme.colors.primaryText) }
                        if let d = article.date {
                            Text(EventTime.date(d, timeZone: timeZone, locale: t.locale)).font(theme.font(.caption, .semibold)).foregroundStyle(theme.colors.muted)
                        }
                    }
                    Text(article.title).font(theme.font(.headline)).foregroundStyle(theme.colors.text)
                    if let b = article.body, !b.isEmpty {
                        Text(MarkdownText.excerpt(b, limit: 160)).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(3)
                    }
                }
                .multilineTextAlignment(.leading)
                .padding(14)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .clipShape(.rect(cornerRadius: theme.radius, style: .continuous))
            .odeonCard()
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("article.\(article.id)")
    }
}

// MARK: faq@1

/// Questions and answers, folded (`accordion`) or open (`list`); `groupByTagKind` groups them
/// under the tags of that kind.
struct FaqBlockView: View {
    let block: FaqBlock
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @State private var expanded: Set<String> = []

    var body: some View {
        let items = content.faqs(block.id)
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                VStack(alignment: .leading, spacing: theme.spacing(18)) {
                    ForEach(groups(items), id: \.key) { g in
                        VStack(alignment: .leading, spacing: 8) {
                            if !g.label.isEmpty { GroupHeading(text: g.label).padding(.horizontal, inset + 4) }
                            if block.variant == "list" { list(g.items) } else { accordion(g.items) }
                        }
                    }
                }
            }
        }
    }

    private func groups(_ items: [FaqUpsert]) -> [(key: String, label: String, items: [FaqUpsert])] {
        guard let kind = block.props.groupByTagKind else { return [("", "", items)] }
        let tags = content.tags(ofKind: kind)
        let ids = Set(tags.map(\.id))
        var byTag: [String: [FaqUpsert]] = [:]
        for f in items { byTag[f.tagIds?.first { ids.contains($0) } ?? "", default: []].append(f) }
        if Array(byTag.keys) == [""] { return [("", "", items)] }
        return tags.compactMap { tag in byTag[tag.id].map { (tag.id, tag.name, $0) } }
            + (byTag[""].map { [("", t("app.lineup.other"), $0)] } ?? [])
    }

    private func accordion(_ items: [FaqUpsert]) -> some View {
        VStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, item in
                let open = expanded.contains(item.id)
                VStack(alignment: .leading, spacing: 0) {
                    Button {
                        withAnimation(theme.animation()) {
                            if open { expanded.remove(item.id) } else { expanded.insert(item.id) }
                        }
                    } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(item.question).font(theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                                .multilineTextAlignment(.leading)
                            Spacer(minLength: 8)
                            Image(systemName: "chevron.down")
                                .font(.footnote.weight(.bold))
                                .foregroundStyle(theme.colors.muted)
                                .rotationEffect(.degrees(open ? 180 : 0))
                                .accessibilityHidden(true)
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 14)
                        .contentShape(.rect)
                    }
                    .buttonStyle(.plain)
                    .accessibilityValue(open ? t("app.state.expanded") : t("app.state.collapsed"))
                    .accessibilityIdentifier("faq.\(item.id)")
                    if open {
                        MarkdownText(markdown: item.answer, color: theme.colors.muted)
                            .padding(.horizontal, 16)
                            .padding(.bottom, 14)
                            .transition(.opacity)
                    }
                }
                .clipped()
                if i < items.count - 1 { RowDivider() }
            }
        }
        .odeonCard()
        .padding(.horizontal, inset)
    }

    private func list(_ items: [FaqUpsert]) -> some View {
        VStack(alignment: .leading, spacing: theme.spacing(18)) {
            ForEach(items, id: \.id) { item in
                VStack(alignment: .leading, spacing: 6) {
                    Text(item.question).font(theme.font(.headline)).foregroundStyle(theme.colors.text).accessibilityAddTraits(.isHeader)
                    MarkdownText(markdown: item.answer, color: theme.colors.muted)
                }
            }
        }
        .padding(.horizontal, inset)
    }
}

// MARK: sponsors@1

/// Partners as logos: under a heading per tag of `tierKind`, the first tier largest (`tiers`), or
/// one row of small logos (`strip`). A logo for dark backgrounds is used in dark mode; without a
/// logo the name stands in.
struct SponsorsBlockView: View {
    let block: SponsorsBlock
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let partners = content.partners(block.id)
        if !partners.isEmpty {
            VStack(alignment: .leading, spacing: theme.spacing(12)) {
                BlockHeading(text: block.props.heading)
                if block.variant == "strip" {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(partners, id: \.id) { PartnerLogo(partner: $0).frame(width: 120, height: 72) }
                        }
                        .padding(.horizontal, inset)
                    }
                    .scrollClipDisabled()
                } else {
                    let groups = tiers(partners)
                    VStack(alignment: .leading, spacing: theme.spacing(18)) {
                        ForEach(Array(groups.enumerated()), id: \.element.key) { rank, g in
                            VStack(alignment: .leading, spacing: 8) {
                                if !g.label.isEmpty { GroupHeading(text: g.label).padding(.horizontal, inset + 4) }
                                let base = rank == 0 ? 2 : rank == 1 ? 3 : 4
                                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: typeSize.isAccessibilitySize ? max(1, base - 1) : base), spacing: 10) {
                                    ForEach(g.items, id: \.id) { PartnerLogo(partner: $0).aspectRatio(rank == 0 ? 1.6 : 1.3, contentMode: .fit) }
                                }
                                .padding(.horizontal, inset)
                            }
                        }
                    }
                }
            }
        }
    }

    private func tiers(_ partners: [PartnerUpsert]) -> [(key: String, label: String, items: [PartnerUpsert])] {
        guard let kind = block.props.tierKind else { return [("", "", partners)] }
        let tags = content.tags(ofKind: kind)
        let ids = Set(tags.map(\.id))
        var byTag: [String: [PartnerUpsert]] = [:]
        for p in partners { byTag[p.tagIds?.first { ids.contains($0) } ?? "", default: []].append(p) }
        if Array(byTag.keys) == [""] { return [("", "", partners)] }
        return tags.compactMap { tag in byTag[tag.id].map { (tag.id, tag.name, $0) } }
            + (byTag[""].map { [("", t("app.sponsors.other"), $0)] } ?? [])
    }
}

/// A partner's logo on a tile, fitted, never cropped; tapping opens the partner, a click of the
/// partner's, and the logo earns the partner its impressions.
struct PartnerLogo: View {
    let partner: PartnerUpsert
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.stats) private var stats

    var body: some View {
        Button {
            stats?.click(partner: partner.id)
            actions.navigate(.partner(partner.id))
        } label: {
            MediaImage(mediaId: partner.logoId, seed: partner.id, fit: .fit) {
                Text(partner.name)
                    .font(theme.font(.subheadline, .heavy))
                    .foregroundStyle(theme.colors.text.opacity(0.75))
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.7)
                    .padding(6)
            }
            .padding(12)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .odeonCard(elevated: false)
        }
        .buttonStyle(PressableStyle())
        .partnerImpression(partner.id)
        .accessibilityLabel(partner.name)
        .accessibilityIdentifier("partner.\(partner.id)")
    }
}
