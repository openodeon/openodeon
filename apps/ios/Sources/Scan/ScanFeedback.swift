import AVFoundation
import SwiftUI
import UIKit

/// The sound, haptic and VoiceOver announcement of each result: four distinct ones, so staff
/// tell an admission, a refusal, a result to look at and a check to make apart without looking.
/// The tones are made here (short sine notes), so the app ships no sound files.
@MainActor
final class ScanFeedback: ScanSignals {
    private var players: [ScanTone: AVAudioPlayer] = [:]

    init() {
        // Mixed with whatever plays; heard with the ring switch on silent too, as a door needs.
        try? AVAudioSession.sharedInstance().setCategory(.playback, options: [.mixWithOthers])
        let tones: [ScanTone: [(Double, Double)]] = [
            .ok: [(1320, 0.12)],
            .refused: [(240, 0.18), (0, 0.06), (240, 0.18)],
            .attention: [(660, 0.14), (440, 0.2)],
            .checkIn: [(523, 0.12), (659, 0.12), (784, 0.22)],
        ]
        for (tone, notes) in tones {
            if let player = try? AVAudioPlayer(data: Self.wav(notes)) {
                player.prepareToPlay()
                players[tone] = player
            }
        }
    }

    func signal(_ shown: ShownResult, announcement: String) {
        if let player = players[shown.tone] {
            player.currentTime = 0
            player.play()
        }
        switch shown.tone {
        case .ok:
            UINotificationFeedbackGenerator().notificationOccurred(.success)
        case .refused:
            UINotificationFeedbackGenerator().notificationOccurred(.error)
        case .attention:
            UINotificationFeedbackGenerator().notificationOccurred(.warning)
        case .checkIn:
            let heavy = UIImpactFeedbackGenerator(style: .heavy)
            heavy.impactOccurred()
            Task {
                try? await Task.sleep(for: .milliseconds(180))
                heavy.impactOccurred()
                try? await Task.sleep(for: .milliseconds(180))
                heavy.impactOccurred()
            }
        }
        var text = AttributedString(announcement)
        text.accessibilitySpeechAnnouncementPriority = .high
        AccessibilityNotification.Announcement(text).post()
    }

    /// 16-bit mono PCM at 22.05 kHz: notes of (frequency, seconds), 0 Hz a rest, each faded in
    /// and out over 5 ms so it does not click.
    static func wav(_ notes: [(Double, Double)]) -> Data {
        let rate = 22_050.0
        var samples: [Int16] = []
        for (frequency, seconds) in notes {
            let count = Int(rate * seconds)
            let fade = Int(rate * 0.005)
            for i in 0 ..< count {
                guard frequency > 0 else {
                    samples.append(0)
                    continue
                }
                let envelope = min(1, Double(min(i, count - i)) / Double(fade))
                samples.append(Int16(sin(2 * .pi * frequency * Double(i) / rate) * envelope * 0.6 * Double(Int16.max)))
            }
        }
        var data = Data()
        func put<T: FixedWidthInteger>(_ v: T) { withUnsafeBytes(of: v.littleEndian) { data.append(contentsOf: $0) } }
        let bytes = UInt32(samples.count * 2)
        data.append(contentsOf: Array("RIFF".utf8)); put(36 + bytes)
        data.append(contentsOf: Array("WAVEfmt ".utf8)); put(UInt32(16)); put(UInt16(1)); put(UInt16(1))
        put(UInt32(rate)); put(UInt32(rate) * 2); put(UInt16(2)); put(UInt16(16))
        data.append(contentsOf: Array("data".utf8)); put(bytes)
        for s in samples { put(s) }
        return data
    }
}
