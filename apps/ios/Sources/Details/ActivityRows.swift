import OpenodeonCore
import SwiftUI

/// An activity as a row: its picture, title, a line under it (its type, a participant's roles),
/// and its favorite. It opens the activity's screen.
struct ActivityRow: View {
    let activity: ActivityUpsert
    var subtitle = ""
    @Environment(\.odeonTheme) private var theme
    @Environment(\.actions) private var actions
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        Button { actions.navigate(.activity(activity.id)) } label: {
            HStack(spacing: 14) {
                MediaImage(mediaId: activity.imageId, seed: activity.id) {
                    Text(initials(activity.title)).font(theme.font(.headline, .bold)).foregroundStyle(.white)
                }
                .frame(width: 48, height: 48)
                .clipShape(.rect(cornerRadius: theme.smallRadius, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(activity.title).font(theme.font(.body, .semibold)).foregroundStyle(theme.colors.text)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    if !subtitle.isEmpty {
                        Text(subtitle).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).lineLimit(typeSize.isAccessibilitySize ? 3 : 1)
                    }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                FavoriteButton(itemId: FavoriteKey.activity(activity.id))
            }
            .padding(.leading, 14)
            .padding(.trailing, 4)
            .padding(.vertical, 8)
        }
        .buttonStyle(PressableStyle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(subtitle.isEmpty ? activity.title : "\(activity.title), \(subtitle)")
        .accessibilityAddTraits(.isButton)
        .favoriteAccessibilityAction(FavoriteKey.activity(activity.id))
        .accessibilityIdentifier("activity.\(activity.id)")
    }
}

/// A session under what it is a time of (an activity's sessions, a session's other times): its
/// day and times, then its place, its label and what else it presents ("Presented with …"), its
/// state, and its favorite. It opens the session's screen.
struct SessionTimeRow: View {
    let session: SessionUpsert
    /// The titles of the other activities the session presents.
    var presentedWith: [String] = []
    @Environment(\.content) private var content
    @Environment(\.event) private var event
    @Environment(\.displayTimeZone) private var timeZone
    @Environment(\.now) private var now
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions

    var body: some View {
        Button { actions.navigate(.session(session.id)) } label: { label }
            .buttonStyle(PressableStyle())
            .accessibilityElement(children: .combine)
            .accessibilityLabel(spoken)
            .accessibilityAddTraits(.isButton)
            .favoriteAccessibilityAction(FavoriteKey.session(session.id))
            .accessibilityIdentifier("session.\(session.id)")
    }

    private var when: String {
        let day = event.festivalDay(of: session).map { EventTime.dayLabel($0, locale: t.locale, year: event.labelYear(at: now)) }
        let time = EventTime.parse(session.startsAt).map { EventTime.range($0, EventTime.parse(session.endsAt), timeZone: timeZone, locale: t.locale) }
        return [day, time ?? t("app.schedule.timeTba")].compactMap { $0 }.joined(separator: " · ")
    }

    private var line: [String] {
        let with = presentedWith.isEmpty ? nil : t("app.session.presentedWith", ("titles", presentedWith.formatted(.list(type: .and).locale(t.locale))))
        return [SessionMeta.place(session, content: content, showPlace: true), session.label.flatMap { $0.isEmpty ? nil : $0 }, with]
            .compactMap { $0 }
    }

    private var spoken: String {
        var parts = [when]
        if let status = EventTime.status(session) { parts.append(t(status.rawValue)) }
        parts += line
        return parts.joined(separator: ", ")
    }

    @ViewBuilder private var label: some View {
        let cancelled = EventTime.isCancelled(session)
        let over = EventTime.isOver(session, at: now)
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                Text(when).font(theme.font(.subheadline, .bold)).foregroundStyle(theme.colors.text).monospacedDigit()
                    .strikethrough(cancelled)
                if !line.isEmpty {
                    SessionMetaLine(parts: line).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                }
                if EventTime.isOn(session, at: now) { Badge(filled: t("app.schedule.live")).padding(.top, 2) }
                if let status = EventTime.status(session) { SessionStatusBadge(status: status).padding(.top, 2) }
            }
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
            FavoriteButton(itemId: FavoriteKey.session(session.id))
        }
        .padding(.leading, 14)
        .padding(.trailing, 4)
        .padding(.vertical, 10)
        .opacity(over || cancelled ? 0.5 : 1)
    }
}
