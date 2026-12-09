package com.openodeon.app.tickets

import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import com.google.zxing.qrcode.encoder.Encoder

/**
 * A ticket's QR code, made on the phone from its `secret` (ZXing's encoder: the secret is Base45, so
 * alphanumeric mode, at level L, as the server signs it for). [isDark] reads the symbol with its
 * quiet zone of [QUIET] light modules on every side (G2): drawn dark on an opaque white card,
 * whatever the theme.
 */
class QrCode private constructor(
    /** Modules per side, the quiet zone included. */
    val size: Int,
    private val dark: BooleanArray,
) {
    fun isDark(x: Int, y: Int): Boolean = dark[y * size + x]

    /**
     * The code as ARGB pixels, [scale] pixels per module: black on opaque white, the quiet zone
     * included. What a test decodes; the screen draws the same modules.
     */
    fun pixels(scale: Int): IntArray {
        val side = size * scale
        val out = IntArray(side * side) { WHITE }
        for (y in 0 until size) for (x in 0 until size) {
            if (!isDark(x, y)) continue
            for (dy in 0 until scale) {
                val row = (y * scale + dy) * side + x * scale
                out.fill(BLACK, row, row + scale)
            }
        }
        return out
    }

    companion object {
        /** Light modules around the symbol, on every side. */
        const val QUIET = 4
        private const val WHITE = 0xFFFFFFFF.toInt()
        private const val BLACK = 0xFF000000.toInt()

        /** The code of [text]; null when it cannot be one (empty, too long). */
        fun of(text: String): QrCode? {
            if (text.isEmpty()) return null
            val matrix = runCatching {
                Encoder.encode(text, ErrorCorrectionLevel.L).matrix
            }.getOrNull() ?: return null
            val symbol = matrix.width
            val size = symbol + 2 * QUIET
            val dark = BooleanArray(size * size)
            for (y in 0 until symbol) for (x in 0 until symbol) {
                if (matrix.get(x, y).toInt() == 1) dark[(y + QUIET) * size + x + QUIET] = true
            }
            return QrCode(size, dark)
        }
    }
}
