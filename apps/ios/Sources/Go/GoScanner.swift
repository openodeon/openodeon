#if ODEON_GO
import AVFoundation
import SwiftUI
import UIKit
import VisionKit

/// Go's QR code scanner: the system's own (VisionKit). Hands back the first code that is a preview
/// link; other codes are ignored and scanning goes on. Where the device cannot scan (the simulator,
/// no camera) or the person refused the camera, it says so and points to pasting instead.
struct GoScannerSheet: View {
    /// The text of the system's camera prompt, which scripts/apply-tenant.sh writes into
    /// openodeon Go's Info.plist in every locale (NSCameraUsageDescription).
    static let cameraUsage = "app.go.cameraUsage"

    let onLink: (String) -> Void
    @Environment(\.strings) private var t
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var access = AVCaptureDevice.authorizationStatus(for: .video)

    var body: some View {
        NavigationStack {
            content
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(t("app.go.cancel")) { dismiss() }
                            .accessibilityIdentifier("go.scan.cancel")
                    }
                }
                .navigationBarTitleDisplayMode(.inline)
        }
    }

    @ViewBuilder private var content: some View {
        if !DataScannerViewController.isSupported {
            message(t("app.go.scan.unavailable"), symbol: "camera.metering.unknown")
                .accessibilityIdentifier("go.scan.unavailable")
        } else {
            switch access {
            case .authorized:
                if DataScannerViewController.isAvailable {
                    ZStack(alignment: .bottom) {
                        QRScanner(onLink: onLink).ignoresSafeArea()
                        Text(t("app.go.scan.hint"))
                            .font(.subheadline)
                            .padding(.horizontal, 16)
                            .padding(.vertical, 12)
                            .background(.regularMaterial, in: .rect(cornerRadius: 14, style: .continuous))
                            .padding(24)
                    }
                } else {
                    message(t("app.go.scan.unavailable"), symbol: "camera.metering.unknown")
                }
            case .notDetermined:
                ProgressView()
                    .task {
                        _ = await AVCaptureDevice.requestAccess(for: .video)
                        access = AVCaptureDevice.authorizationStatus(for: .video)
                    }
            default:
                VStack(alignment: .leading, spacing: 20) {
                    message(t("app.go.scan.denied"), symbol: "camera.fill")
                    Button(t("app.go.scan.settings")) {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    }
                    .primaryProminentButton()
                    .accessibilityIdentifier("go.scan.settings")
                }
                .padding(24)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                .accessibilityIdentifier("go.scan.denied")
            }
        }
    }

    private func message(_ text: String, symbol: String) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            Image(systemName: symbol)
                .font(.largeTitle)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            Text(text)
        }
        .padding(24)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// `DataScannerViewController` for QR codes.
private struct QRScanner: UIViewControllerRepresentable {
    let onLink: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced,
            recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false,
            isHighlightingEnabled: true
        )
        scanner.delegate = context.coordinator
        try? scanner.startScanning()
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
        context.coordinator.onLink = onLink
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
    }

    func makeCoordinator() -> Coordinator { Coordinator(onLink: onLink) }

    @MainActor
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var onLink: (String) -> Void
        private var done = false

        init(onLink: @escaping (String) -> Void) {
            self.onLink = onLink
        }

        func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            guard !done else { return }
            for item in addedItems {
                guard case .barcode(let code) = item, let text = code.payloadStringValue, GoLink.parse(text) != nil else { continue }
                done = true
                dataScanner.stopScanning()
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                onLink(text)
                return
            }
        }
    }
}
#endif
