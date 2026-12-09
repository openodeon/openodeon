import OpenodeonCore
import SwiftUI

/// Pairing: the camera reads the admin's pairing code, or its text or an invite link is pasted.
/// Says why the device was unpaired when it was.
struct PairingView: View {
    let model: ScanModel
    @Environment(\.strings) private var t
    @State private var text = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text(t("app.scan.pair.title"))
                    .font(.largeTitle.bold())
                    .accessibilityAddTraits(.isHeader)
                if let notice = model.unpaired {
                    Label(unpairText(notice), systemImage: "lock.trianglebadge.exclamationmark.fill")
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(Color.orange.opacity(0.18), in: .rect(cornerRadius: 12))
                        .accessibilityIdentifier("scan.pair.notice")
                }
                Text(t("app.scan.pair.intro"))
                    .foregroundStyle(.secondary)
                CameraGate {
                    QRCameraView(torch: false) { code in
                        guard !model.pairingBusy, (try? parseScanPairingCode(text: code)) != nil else { return }
                        Task { await model.pair(code) }
                    }
                }
                .frame(height: 300)
                .background(Color.black)
                .clipShape(.rect(cornerRadius: 16))
                .accessibilityElement(children: .contain)
                .accessibilityLabel(t("app.scan.pair.camera"))
                .accessibilityIdentifier("scan.pair.camera")

                VStack(alignment: .leading, spacing: 10) {
                    Text(t("app.scan.pair.paste"))
                        .font(.headline)
                    TextField(t("app.scan.pair.placeholder"), text: $text)
                        .font(.body.monospaced())
                        .submitLabel(.go)
                        .onSubmit { Task { await model.pair(text) } }
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .padding(12)
                        .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 12))
                        .accessibilityIdentifier("scan.pair.paste")
                    Button {
                        Task { await model.pair(text) }
                    } label: {
                        HStack {
                            if model.pairingBusy { ProgressView().tint(.white) }
                            Text(model.pairingBusy ? t("app.scan.pair.pairing") : t("app.scan.pair.submit"))
                        }
                        .frame(maxWidth: .infinity, minHeight: 44)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || model.pairingBusy)
                    .accessibilityIdentifier("scan.pair.submit")
                }
                if let problem = model.pairingProblem {
                    Label(problemText(problem), systemImage: "exclamationmark.triangle.fill")
                        .foregroundStyle(.red)
                        .accessibilityIdentifier("scan.pair.error")
                }
            }
            .padding(20)
        }
        .scrollDismissesKeyboard(.interactively)
    }

    private func problemText(_ p: PairingProblem) -> String {
        switch p {
        case .notACode: t("app.scan.pair.notACode")
        case .invalid: t("app.scan.pair.invalid")
        case .suspended: t("app.scan.suspended")
        case .unreachable: t("app.scan.pair.unreachable")
        case .failed: t("app.scan.pair.failed")
        }
    }

    private func unpairText(_ n: UnpairNotice) -> String {
        switch n {
        case .revoked: t("app.scan.unpaired.revoked")
        case .expired: t("app.scan.unpaired.expired")
        case .unauthorized: t("app.scan.unpaired.unauthorized")
        case .localExpiry: t("app.scan.unpaired.localExpiry")
        case .wiped: t("app.scan.unpaired.wiped")
        }
    }
}
