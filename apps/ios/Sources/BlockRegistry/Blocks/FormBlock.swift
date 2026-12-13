import SwiftUI

// MARK: form@1

/// A published form of the event, by id, as the card that opens it: the block's heading and intro
/// and one button, on a card (`card`) or bare (`inline`). The button is titled by the form's
/// `submitLabel`, else "Open the form", and opens the form's page in a sheet (`FormSheet`). A form
/// the app does not hold (not in the `forms` feed, `block:form@1` switched off, or no address for
/// the forms' pages) renders nothing.
struct FormBlockView: View {
    let block: FormBlock
    @Environment(\.content) private var content
    @Environment(\.odeonTheme) private var theme
    @Environment(\.blockInset) private var inset
    @Environment(\.strings) private var t
    @Environment(\.actions) private var actions

    var body: some View {
        if let form = content.forms[block.props.formId] {
            if block.variant == "inline" {
                column(form).padding(.horizontal, inset)
            } else {
                column(form)
                    .padding(theme.cardPadding)
                    .odeonCard()
                    .padding(.horizontal, inset)
            }
        }
    }

    private func column(_ form: FormUpsert) -> some View {
        VStack(alignment: .leading, spacing: theme.spacing(12)) {
            BlockHeading(text: block.props.heading)
            if let intro = Self.nonEmpty(block.props.intro) {
                Text(intro).font(theme.font(.body)).foregroundStyle(theme.colors.muted)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            Button { actions.navigate(.form(form.id)) } label: {
                ActionLabel(title: Self.nonEmpty(form.submitLabel) ?? t("app.form.open"))
            }
            .buttonStyle(PressableStyle())
            .accessibilityIdentifier("form.open.\(form.key)")
        }
        // The heading sits in the column, which has its own margin.
        .environment(\.blockInset, 0)
    }

    private static func nonEmpty(_ s: String?) -> String? {
        guard let s, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return s
    }
}
