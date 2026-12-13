import SwiftUI

// A verified address in My tickets (CONTRACT.md, My tickets): "Find my tickets by email" mails a
// 6-digit code to the address the person bought with; typed back, it links the address to the
// install, which then brings every order made with it, from the web or another phone. My tickets
// shows the address with a way to change or remove it.
//
// Ids: `tickets.email.open`, `tickets.email.field`, `tickets.email.send`, `tickets.email.code`,
// `tickets.email.verify`, `tickets.email.resend`, `tickets.email.linked`, `tickets.email.change`,
// `tickets.email.remove`, `tickets.email.remove.confirm`.

/// The sheet that finds tickets by email: the address, then the code mailed to it.
struct FindByEmailSheet: View {
    let wallet: TicketWallet
    /// The address to start with (Change, Confirm again); the code's step when a code sent to it is
    /// still good.
    var initialEmail: String?
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @Environment(\.dismiss) private var dismiss
    @State private var step: Step = .address
    @State private var email = ""
    @State private var code = ""
    @State private var error: String?
    @State private var working = false
    /// No new code before then: 30 seconds after one was sent, or the server's `Retry-After`.
    @State private var resendAt = Date.distantPast
    @FocusState private var focus: Field?

    enum Step { case address, code }
    enum Field { case email, code }

    /// The wait before another code may be asked for.
    static let resendWait: TimeInterval = 30

    /// `step` and `failure` as given: golden images.
    init(wallet: TicketWallet, initialEmail: String? = nil, step: Step? = nil, failure: TicketWallet.EmailFailure? = nil) {
        self.wallet = wallet
        self.initialEmail = initialEmail
        let start = initialEmail ?? wallet.codeSent?.email ?? ""
        _email = State(initialValue: start)
        _step = State(initialValue: step ?? (!start.isEmpty && wallet.codeWaiting(for: start) ? .code : .address))
        if let sent = wallet.codeSent, wallet.codeWaiting(for: start) {
            _resendAt = State(initialValue: sent.at.addingTimeInterval(Self.resendWait))
        }
        pendingFailure = failure
    }

    private var pendingFailure: TicketWallet.EmailFailure?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    switch step {
                    case .address: addressStep
                    case .code: codeStep
                    }
                }
                .padding(.horizontal, 20)
                .padding(.top, 12)
                .padding(.bottom, 32)
                .readableWidth()
            }
            .scrollDismissesKeyboard(.interactively)
            .background(theme.colors.background.ignoresSafeArea())
            .navigationTitle(t("app.tickets.email.title"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(t("app.tickets.email.cancel")) { dismiss() }
                        .accessibilityIdentifier("tickets.email.close")
                        .barItemFont()
                }
            }
            .tint(theme.colors.primaryText)
        }
        .onAppear {
            if let pendingFailure { show(pendingFailure) } else { focus = step == .address ? .email : .code }
        }
        .animation(theme.animation(.snappy(duration: 0.28)), value: step)
        .presentationDragIndicator(.visible)
        .interactiveDismissDisabled(working)
    }

    // MARK: The address

    private var addressStep: some View {
        VStack(alignment: .leading, spacing: 20) {
            heading(icon: "envelope.badge", title: t("app.tickets.email.lead.title"), text: t("app.tickets.email.intro"))
            VStack(alignment: .leading, spacing: 8) {
                TextField(t("app.tickets.email.field"), text: $email)
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.send)
                    .focused($focus, equals: .email)
                    .onSubmit(send)
                    .onChange(of: email) { _, _ in error = nil }
                    .modifier(FieldStyle(failed: error != nil))
                    .accessibilityLabel(t("app.tickets.email.field"))
                    .accessibilityIdentifier("tickets.email.field")
                errorText
            }
            Button(action: send) { primaryLabel(t("app.tickets.email.send"), enabled: plausible) }
                .buttonStyle(PressableStyle())
                .disabled(!plausible || working)
                .accessibilityIdentifier("tickets.email.send")
        }
        .transition(.asymmetric(insertion: .move(edge: .leading).combined(with: .opacity), removal: .opacity))
    }

    /// Something@something: the server says the rest.
    private var plausible: Bool {
        let e = email.trimmingCharacters(in: .whitespaces)
        guard let at = e.firstIndex(of: "@") else { return false }
        return at > e.startIndex && e.index(after: at) < e.endIndex && !e.contains(" ")
    }

    private func send() {
        guard plausible, !working else { return }
        working = true
        error = nil
        Task {
            defer { working = false }
            do {
                try await wallet.sendEmailCode(email)
                resendAt = Date().addingTimeInterval(Self.resendWait)
                code = ""
                step = .code
                focus = .code
            } catch {
                show(error as? TicketWallet.EmailFailure ?? .offline)
            }
        }
    }

    // MARK: The code

    private var codeStep: some View {
        VStack(alignment: .leading, spacing: 20) {
            heading(icon: "lock.open", title: t("app.tickets.email.code.title"),
                    text: t("app.tickets.email.code.sent", ("email", email.trimmingCharacters(in: .whitespaces))))
            VStack(alignment: .leading, spacing: 8) {
                // The six places of the code as its prompt; VoiceOver reads the field's name.
                TextField(t("app.tickets.email.code.field"), text: $code, prompt: Text(verbatim: "······").foregroundStyle(theme.colors.muted.opacity(0.6)))
                    .textContentType(.oneTimeCode)
                    .keyboardType(.numberPad)
                    .font(.system(.title, design: .monospaced).weight(.semibold))
                    .tracking(8)
                    .multilineTextAlignment(.center)
                    .focused($focus, equals: .code)
                    .onChange(of: code) { _, new in
                        // Typed, pasted ("123 456") or filled from the mail: the digits, six at most.
                        let digits = String(new.filter(\.isASCII).filter(\.isNumber).prefix(6))
                        if digits != new { code = digits; return }
                        // Emptied after a refusal: the refusal stays said until something is typed.
                        if !digits.isEmpty { error = nil }
                        if digits.count == 6 { verify() }
                    }
                    .modifier(FieldStyle(failed: error != nil))
                    .accessibilityLabel(t("app.tickets.email.code.field"))
                    .accessibilityIdentifier("tickets.email.code")
                errorText
            }
            Button(action: verify) {
                ZStack {
                    primaryLabel(t("app.tickets.email.verify"), enabled: code.count == 6).opacity(working ? 0 : 1)
                    if working { ProgressView().tint(theme.colors.onPrimary) }
                }
            }
            .buttonStyle(PressableStyle())
            .disabled(code.count != 6 || working)
            .accessibilityIdentifier("tickets.email.verify")
            VStack(alignment: .leading, spacing: 4) {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let left = Int(resendAt.timeIntervalSince(context.date).rounded(.up))
                    Button(action: send) {
                        Text(left > 0 ? t("app.tickets.email.resendIn", ("time", Self.clock(left))) : t("app.tickets.email.resend"))
                            .font(theme.font(.subheadline, .semibold))
                            .monospacedDigit()
                            .frame(minHeight: 44)
                    }
                    .disabled(left > 0 || working)
                    .foregroundStyle(left > 0 ? theme.colors.muted : theme.colors.primaryText)
                    .accessibilityIdentifier("tickets.email.resend")
                }
                Button {
                    error = nil
                    step = .address
                    focus = .email
                } label: {
                    Text(t("app.tickets.email.otherAddress")).font(theme.font(.subheadline, .semibold)).frame(minHeight: 44)
                }
                .foregroundStyle(theme.colors.primaryText)
                .disabled(working)
            }
        }
        .transition(.asymmetric(insertion: .move(edge: .trailing).combined(with: .opacity), removal: .opacity))
    }

    private func verify() {
        guard code.count == 6, !working else { return }
        working = true
        error = nil
        Task {
            defer { working = false }
            do {
                try await wallet.verifyEmail(email, code: code)
                dismiss()
            } catch {
                show(error as? TicketWallet.EmailFailure ?? .offline)
                code = ""
                focus = .code
            }
        }
    }

    static func clock(_ seconds: Int) -> String { String(format: "%d:%02d", seconds / 60, seconds % 60) }

    // MARK: Parts

    private func show(_ failure: TicketWallet.EmailFailure) {
        switch failure {
        case .invalidAddress: error = t("app.tickets.email.error.invalid")
        case .codeInvalid: error = t("app.tickets.email.error.code")
        case .rateLimited(let after):
            error = t.plural("app.tickets.email.error.rateLimited", max(1, Int((Double(after) / 60).rounded(.up))))
            resendAt = Date().addingTimeInterval(TimeInterval(after))
        case .mailFailed: error = t("app.tickets.email.error.mail")
        case .unavailable: error = t("app.tickets.email.error.unavailable")
        case .offline: error = t("app.tickets.email.error.offline")
        case .syncOff: error = t("app.tickets.claim.paused")
        }
        UIAccessibility.post(notification: .announcement, argument: error)
    }

    @ViewBuilder private var errorText: some View {
        if let error {
            Label(error, systemImage: "exclamationmark.circle.fill")
                .font(theme.font(.footnote, .semibold))
                .foregroundStyle(theme.colors.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("tickets.email.error")
        }
    }

    private func heading(icon: String, title: String, text: String) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Image(systemName: icon).font(.title2).foregroundStyle(theme.colors.primaryIcon).accessibilityHidden(true)
            Text(title).font(theme.font(.title2, .bold)).foregroundStyle(theme.colors.text).accessibilityAddTraits(.isHeader)
            Text(text).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func primaryLabel(_ title: String, enabled: Bool) -> some View {
        Text(title)
            .font(theme.font(.headline))
            .foregroundStyle(enabled ? theme.colors.onPrimary : theme.colors.muted)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(enabled ? theme.colors.primary : theme.colors.muted.opacity(0.14), in: .capsule)
    }
}

/// A text field on the theme's surface, its border marked when what it holds was refused.
private struct FieldStyle: ViewModifier {
    let failed: Bool
    @Environment(\.odeonTheme) private var theme

    func body(content: Content) -> some View {
        let shape = RoundedRectangle(cornerRadius: theme.smallRadius + 4, style: .continuous)
        content
            .foregroundStyle(theme.colors.text)
            .padding(.horizontal, 14)
            .frame(minHeight: 52)
            .background(theme.colors.surface, in: shape)
            .overlay(shape.strokeBorder(failed ? theme.colors.text : theme.colors.border, lineWidth: failed ? 2 : 1))
    }
}

/// My tickets' part of the verified address: "Find my tickets by email" while none is linked,
/// else the address with Change and Remove from this phone; and, while the tickets it brought wait
/// for it to be confirmed again, that notice first.
struct EmailTicketsSection: View {
    let wallet: TicketWallet
    /// Opens the sheet, with the address to start with.
    let find: (String?) -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t
    @State private var confirmRemove = false
    @State private var working = false
    @State private var failure: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if wallet.emailLapsed { lapsed }
            if let link = wallet.emailLink, !wallet.emailLapsed {
                RowGroup(header: t("app.tickets.email.header"), footer: t("app.tickets.email.linked.hint"), dividerInset: RowIcon.dividerInset) {
                    GroupRow(link.email, systemImage: "envelope")
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("tickets.email.linked")
                    Button { find(nil) } label: { GroupRow(t("app.tickets.email.change"), systemImage: "arrow.triangle.2.circlepath") }
                        .buttonStyle(RowButtonStyle())
                        .disabled(working)
                        .accessibilityIdentifier("tickets.email.change")
                    Button { confirmRemove = true } label: {
                        GroupRow(t("app.tickets.email.remove"), systemImage: "minus.circle", titleColor: .red)
                    }
                    .buttonStyle(RowButtonStyle())
                    .disabled(working)
                    .accessibilityIdentifier("tickets.email.remove")
                }
            } else if !wallet.emailLapsed && wallet.offersEmail {
                RowGroup {
                    Button { find(nil) } label: {
                        GroupRow(t("app.tickets.email.open"), systemImage: "envelope") { RowChevron() }
                    }
                    .buttonStyle(RowButtonStyle())
                    .accessibilityIdentifier("tickets.email.open")
                }
            }
            if let failure {
                Text(failure).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted).padding(.horizontal, theme.margin + 16)
            }
        }
        .confirmationDialog(t("app.tickets.email.remove.title"), isPresented: $confirmRemove,
                            titleVisibility: .visible) {
            Button(t("app.tickets.email.remove.confirm"), role: .destructive) { remove() }
                .accessibilityIdentifier("tickets.email.remove.confirm")
            Button(t("app.tickets.remove.keep"), role: .cancel) {}
        } message: {
            Text(t("app.tickets.email.remove.body"))
        }
    }

    /// The tickets an address brought, kept while the install's identity has no address: confirm
    /// it again.
    private var lapsed: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "envelope.badge").foregroundStyle(theme.colors.primaryIcon).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(t("app.tickets.email.lapsed")).font(theme.font(.subheadline, .semibold)).foregroundStyle(theme.colors.text)
                    if let email = wallet.emailLink?.email {
                        Text(email).font(theme.font(.footnote)).foregroundStyle(theme.colors.muted)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .accessibilityElement(children: .combine)
            Button { find(wallet.emailLink?.email) } label: { ActionLabel(title: t("app.tickets.email.confirm"), secondary: true) }
                .buttonStyle(PressableStyle())
                .accessibilityIdentifier("tickets.email.open")
        }
        .padding(14)
        .odeonCard()
        .padding(.horizontal, theme.margin)
        .accessibilityIdentifier("tickets.email.lapsed")
    }

    private func remove() {
        working = true
        failure = nil
        Task {
            defer { working = false }
            do {
                try await wallet.removeEmail()
            } catch {
                failure = t("app.tickets.email.remove.failed")
            }
        }
    }
}

/// The empty state's lead: tickets bought elsewhere are found by email.
struct EmailTicketsLead: View {
    let find: () -> Void
    @Environment(\.odeonTheme) private var theme
    @Environment(\.strings) private var t

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "envelope.open").font(.system(size: 34, weight: .regular)).foregroundStyle(theme.colors.primaryIcon)
                .accessibilityHidden(true)
            VStack(spacing: 6) {
                Text(t("app.tickets.empty")).font(theme.font(.title3, .bold)).foregroundStyle(theme.colors.text)
                    .accessibilityAddTraits(.isHeader)
                Text(t("app.tickets.email.lead")).font(theme.font(.subheadline)).foregroundStyle(theme.colors.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .multilineTextAlignment(.center)
            Button(action: find) { ActionLabel(title: t("app.tickets.email.open")) }
                .buttonStyle(PressableStyle())
                .accessibilityIdentifier("tickets.email.open")
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, theme.margin + 8)
        .padding(.top, 28)
    }
}
