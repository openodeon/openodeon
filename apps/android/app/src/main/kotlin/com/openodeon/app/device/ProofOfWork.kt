package com.openodeon.app.device

import kotlinx.coroutines.ensureActive
import java.security.MessageDigest
import kotlin.coroutines.coroutineContext

/**
 * The proof of work of a registration: the smallest `n` from 0 such that
 * sha256(`{challenge}:{n}`) starts with [bits] zero bits. CPU-bound: run it on
 * `Dispatchers.Default`. Checks for cancellation every 4,096 tries.
 */
object ProofOfWork {
    suspend fun solve(challenge: String, bits: Int): String {
        require(bits in 0..64) { "bits $bits" }
        val digest = MessageDigest.getInstance("SHA-256")
        val prefix = "$challenge:".encodeToByteArray()
        var n = 0L
        while (true) {
            if (n and 0xFFF == 0L) coroutineContext.ensureActive()
            digest.update(prefix)
            val hash = digest.digest(n.toString().encodeToByteArray())
            if (leadingZeroBits(hash) >= bits) return "$challenge:$n"
            n++
        }
    }

    fun leadingZeroBits(hash: ByteArray): Int {
        var count = 0
        for (b in hash) {
            val v = b.toInt() and 0xFF
            if (v == 0) {
                count += 8
                continue
            }
            return count + Integer.numberOfLeadingZeros(v) - 24
        }
        return count
    }
}
