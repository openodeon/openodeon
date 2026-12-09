import AVFoundation
import SwiftUI
import UIKit

/// The continuous QR reader: AVFoundation's metadata output on the back camera. It decodes in the
/// capture pipeline with no tap and no pause between codes, so a gate keeps scanning; each decode
/// goes to `onCode`, the same text at most every 0.5 s (the engine ignores it for 2.5 s after its
/// result anyway). The torch is the same device's.
struct QRCameraView: UIViewRepresentable {
    var torch: Bool
    let onCode: (String) -> Void

    static var hasCamera: Bool { AVCaptureDevice.default(for: .video) != nil }

    func makeUIView(context: Context) -> PreviewView {
        let view = PreviewView()
        let camera = context.coordinator.camera
        view.preview.session = camera.session
        view.preview.videoGravity = .resizeAspectFill
        camera.onCode = onCode
        camera.start()
        return view
    }

    func updateUIView(_ view: PreviewView, context: Context) {
        context.coordinator.camera.onCode = onCode
        context.coordinator.camera.setTorch(torch)
    }

    static func dismantleUIView(_ view: PreviewView, coordinator: Coordinator) {
        coordinator.camera.stop()
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    @MainActor
    final class Coordinator {
        let camera = QRCamera()
    }

    final class PreviewView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        // swiftlint:disable:next force_cast - layerClass makes the layer this class.
        var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }
}

@MainActor
final class QRCamera: NSObject, AVCaptureMetadataOutputObjectsDelegate {
    nonisolated(unsafe) let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "com.openodeon.scan.camera")
    private var device: AVCaptureDevice?
    private var configured = false
    private var last: (text: String, at: Date)?
    var onCode: ((String) -> Void)?

    private func configure() {
        guard !configured else { return }
        configured = true
        guard let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
            ?? AVCaptureDevice.default(for: .video),
            let input = try? AVCaptureDeviceInput(device: device) else { return }
        self.device = device
        session.beginConfiguration()
        session.sessionPreset = .high
        if session.canAddInput(input) { session.addInput(input) }
        let output = AVCaptureMetadataOutput()
        if session.canAddOutput(output) {
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            output.metadataObjectTypes = output.availableMetadataObjectTypes.contains(.qr) ? [.qr] : []
        }
        session.commitConfiguration()
        if (try? device.lockForConfiguration()) != nil {
            if device.isFocusModeSupported(.continuousAutoFocus) { device.focusMode = .continuousAutoFocus }
            // Tickets are read up close.
            if device.isAutoFocusRangeRestrictionSupported { device.autoFocusRangeRestriction = .near }
            device.unlockForConfiguration()
        }
    }

    func start() {
        configure()
        let session = session
        queue.async { if !session.isRunning { session.startRunning() } }
    }

    func stop() {
        setTorch(false)
        let session = session
        queue.async { if session.isRunning { session.stopRunning() } }
    }

    func setTorch(_ on: Bool) {
        guard let device, device.hasTorch, device.isTorchAvailable || !on else { return }
        let mode: AVCaptureDevice.TorchMode = on ? .on : .off
        guard device.torchMode != mode, (try? device.lockForConfiguration()) != nil else { return }
        device.torchMode = mode
        device.unlockForConfiguration()
    }

    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        let texts = objects.compactMap { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }
        MainActor.assumeIsolated {
            for text in texts {
                let now = Date()
                if let last, last.text == text, now.timeIntervalSince(last.at) < 0.5 { continue }
                last = (text, now)
                onCode?(text)
            }
        }
    }
}

/// The camera, or why there is none: asks for access with the reason first, and says where to
/// turn it on when it was refused.
struct CameraGate<Camera: View>: View {
    @ViewBuilder let camera: () -> Camera
    @Environment(\.strings) private var t
    @Environment(\.openURL) private var openURL
    @Environment(\.scanCameraEnabled) private var enabled
    @State private var access = AVCaptureDevice.authorizationStatus(for: .video)

    var body: some View {
        if !enabled || !QRCameraView.hasCamera {
            message(t("app.scan.camera.unavailable"), symbol: "camera.metering.unknown")
        } else {
            switch access {
            case .authorized:
                camera()
            case .notDetermined:
                VStack(spacing: 16) {
                    message(t("app.scan.camera.why"), symbol: "qrcode.viewfinder")
                    Button(t("app.scan.camera.allow")) {
                        Task {
                            _ = await AVCaptureDevice.requestAccess(for: .video)
                            access = AVCaptureDevice.authorizationStatus(for: .video)
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                    .accessibilityIdentifier("scan.camera.allow")
                }
            default:
                VStack(spacing: 16) {
                    message(t("app.scan.camera.denied"), symbol: "camera.fill")
                    Button(t("app.scan.camera.settings")) {
                        if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
                }
            }
        }
    }

    private func message(_ text: String, symbol: String) -> some View {
        VStack(spacing: 12) {
            Image(systemName: symbol)
                .font(.largeTitle)
                .accessibilityHidden(true)
            Text(text)
                .multilineTextAlignment(.center)
        }
        .foregroundStyle(.white)
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

extension EnvironmentValues {
    /// Off in the golden tests, which draw where the camera would be.
    @Entry var scanCameraEnabled = true
    /// The debug builds' field that feeds a code as if the camera had read it.
    @Entry var scanDebugInput = ScanBuild.debug
}

enum ScanBuild {
    #if DEBUG
    static let debug = true
    #else
    static let debug = false
    #endif
}
