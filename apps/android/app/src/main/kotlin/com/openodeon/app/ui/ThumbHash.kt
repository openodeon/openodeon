package com.openodeon.app.ui

import android.graphics.Bitmap
import android.util.Base64
import android.util.LruCache
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * A media item's `thumbhash` (CONTRACT.md, Media) as a picture: about 25 bytes that hold an
 * image's proportions, its colours and where they lie, drawn where the image goes until it has
 * loaded. The format is Evan Wallace's (https://evanw.github.io/thumbhash/).
 */
object ThumbHash {
    /** The pixels of a hash: straight RGBA, 32 on the longer side. */
    class Pixels(val width: Int, val height: Int, val rgba: IntArray)

    private val bitmaps = LruCache<String, Bitmap>(256)

    /**
     * The picture of a hash in base64, or null for no hash or one that does not read. Decoded once
     * per hash.
     */
    fun bitmap(base64: String?): Bitmap? {
        if (base64.isNullOrEmpty()) return null
        bitmaps[base64]?.let { return it }
        val bytes = try {
            Base64.decode(base64, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            return null
        }
        val pixels = decode(bytes) ?: return null
        val argb = IntArray(pixels.width * pixels.height) { i ->
            val j = i * 4
            (pixels.rgba[j + 3] shl 24) or (pixels.rgba[j] shl 16) or (pixels.rgba[j + 1] shl 8) or pixels.rgba[j + 2]
        }
        // createBitmap takes straight alpha and premultiplies.
        return Bitmap.createBitmap(argb, pixels.width, pixels.height, Bitmap.Config.ARGB_8888).also { bitmaps.put(base64, it) }
    }

    /** The pixels of a hash, or null for bytes too short to be one. */
    fun decode(hash: ByteArray): Pixels? {
        if (hash.size < 5) return null
        val at = { i: Int -> hash[i].toInt() and 0xFF }
        val header24 = at(0) or (at(1) shl 8) or (at(2) shl 16)
        val header16 = at(3) or (at(4) shl 8)
        val lDc = (header24 and 63) / 63.0
        val pDc = ((header24 shr 6) and 63) / 31.5 - 1
        val qDc = ((header24 shr 12) and 63) / 31.5 - 1
        val lScale = ((header24 shr 18) and 31) / 31.0
        val hasAlpha = header24 shr 23 != 0
        val pScale = ((header16 shr 3) and 63) / 63.0
        val qScale = ((header16 shr 9) and 63) / 63.0
        val isLandscape = header16 shr 15 != 0
        val lMax = if (hasAlpha) 5 else 7
        // The proportions the hash keeps: its luminance terms by side.
        val rx = if (isLandscape) lMax else header16 and 7
        val ry = if (isLandscape) header16 and 7 else lMax
        if (rx == 0 || ry == 0 || (hasAlpha && hash.size < 6)) return null
        val lx = max(3, rx)
        val ly = max(3, ry)
        val aDc = if (hasAlpha) (at(5) and 15) / 15.0 else 1.0
        val aScale = if (hasAlpha) (at(5) shr 4) / 15.0 else 0.0

        // The other terms, four bits each; a hash cut short reads as zeros.
        val acStart = if (hasAlpha) 6 else 5
        var acIndex = 0
        fun channel(nx: Int, ny: Int, scale: Double): DoubleArray {
            val ac = ArrayList<Double>()
            for (cy in 0 until ny) {
                var cx = if (cy > 0) 0 else 1
                while (cx * ny < nx * (ny - cy)) {
                    val i = acStart + (acIndex shr 1)
                    val nibble = if (i < hash.size) (at(i) shr ((acIndex and 1) shl 2)) and 15 else 0
                    ac.add((nibble / 7.5 - 1) * scale)
                    acIndex++
                    cx++
                }
            }
            return ac.toDoubleArray()
        }
        // Colour is boosted to make up for what the four bits lose.
        val lAc = channel(lx, ly, lScale)
        val pAc = channel(3, 3, pScale * 1.25)
        val qAc = channel(3, 3, qScale * 1.25)
        val aAc = if (hasAlpha) channel(5, 5, aScale) else DoubleArray(0)

        val ratio = rx.toDouble() / ry
        val w = (if (ratio > 1) 32.0 else 32 * ratio).roundToInt()
        val h = (if (ratio > 1) 32 / ratio else 32.0).roundToInt()
        val rgba = IntArray(w * h * 4)
        val nx = max(lx, if (hasAlpha) 5 else 3)
        val ny = max(ly, if (hasAlpha) 5 else 3)
        val fx = DoubleArray(nx)
        val fy = DoubleArray(ny)
        var i = 0
        for (y in 0 until h) {
            for (x in 0 until w) {
                var l = lDc
                var p = pDc
                var q = qDc
                var a = aDc
                for (cx in 0 until nx) fx[cx] = cos(PI / w * (x + 0.5) * cx)
                for (cy in 0 until ny) fy[cy] = cos(PI / h * (y + 0.5) * cy)

                var j = 0
                for (cy in 0 until ly) {
                    var cx = if (cy > 0) 0 else 1
                    val fy2 = fy[cy] * 2
                    while (cx * ly < lx * (ly - cy)) {
                        l += lAc[j++] * fx[cx] * fy2
                        cx++
                    }
                }
                j = 0
                for (cy in 0 until 3) {
                    val fy2 = fy[cy] * 2
                    for (cx in (if (cy > 0) 0 else 1) until 3 - cy) {
                        val f = fx[cx] * fy2
                        p += pAc[j] * f
                        q += qAc[j] * f
                        j++
                    }
                }
                if (hasAlpha) {
                    j = 0
                    for (cy in 0 until 5) {
                        val fy2 = fy[cy] * 2
                        for (cx in (if (cy > 0) 0 else 1) until 5 - cy) a += aAc[j++] * fx[cx] * fy2
                    }
                }

                val b = l - 2.0 / 3.0 * p
                val r = (3 * l - b + q) / 2
                val g = r - q
                rgba[i] = max(0.0, 255 * min(1.0, r)).toInt()
                rgba[i + 1] = max(0.0, 255 * min(1.0, g)).toInt()
                rgba[i + 2] = max(0.0, 255 * min(1.0, b)).toInt()
                rgba[i + 3] = max(0.0, 255 * min(1.0, a)).toInt()
                i += 4
            }
        }
        return Pixels(w, h, rgba)
    }
}
