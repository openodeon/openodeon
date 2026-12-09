import CryptoKit
import Foundation

/// The proof of work of a registration: the first `n` such that
/// sha256(`{challenge}:{n}`) starts with `bits` zero bits, answered as `{challenge}:{n}`.
enum ProofOfWork {
    /// The server takes at most nine digits.
    static let maxTries = 999_999_999

    /// Synchronous and CPU-bound: call it off the main actor (`solveDetached`). Nil when cancelled
    /// or past `maxTries`.
    static func solve(challenge: String, bits: Int) -> String? {
        var prefix = SHA256()
        prefix.update(data: Data("\(challenge):".utf8))
        var digits = [UInt8](repeating: 0, count: 10)
        for n in 0...maxTries {
            if n & 0xFFFF == 0, Task.isCancelled { return nil }
            var hasher = prefix
            let count = decimal(n, into: &digits)
            digits.withUnsafeBufferPointer { hasher.update(bufferPointer: UnsafeRawBufferPointer(UnsafeBufferPointer(rebasing: $0[(10 - count)...]))) }
            if hasLeadingZeroBits(hasher.finalize(), bits) { return "\(challenge):\(n)" }
        }
        return nil
    }

    /// Solves on a background thread at utility priority, so the first screens never wait for it.
    static func solveDetached(challenge: String, bits: Int) async -> String? {
        await Task.detached(priority: .utility) { solve(challenge: challenge, bits: bits) }.value
    }

    /// Writes `n` in decimal at the end of `buffer`; returns how many digits.
    private static func decimal(_ n: Int, into buffer: inout [UInt8]) -> Int {
        var v = n, i = buffer.count
        repeat {
            i -= 1
            buffer[i] = UInt8(48 + v % 10)
            v /= 10
        } while v > 0
        return buffer.count - i
    }

    static func hasLeadingZeroBits(_ digest: some Sequence<UInt8>, _ bits: Int) -> Bool {
        var left = bits
        for byte in digest {
            if left <= 0 { return true }
            if left >= 8 {
                if byte != 0 { return false }
                left -= 8
            } else {
                return byte >> (8 - left) == 0
            }
        }
        return left <= 0
    }
}
