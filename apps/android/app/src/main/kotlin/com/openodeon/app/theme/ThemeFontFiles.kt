package com.openodeon.app.theme

import android.graphics.Typeface
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import com.openodeon.app.content.MediaUrls
import com.openodeon.generated.MediaUpsert
import com.openodeon.generated.ThemeFonts
import java.io.File
import java.security.MessageDigest

/** The font files of a theme's two roles, on this device: what [ThemeEngine.typography] draws with. */
data class RoleFontFiles(val display: File? = null, val body: File? = null) {
    companion object {
        val NONE = RoleFontFiles()
    }
}

/**
 * A theme's own font files (`fonts.displayFileId`, `fonts.bodyFileId`: a TrueType or OpenType file
 * of the media library), kept on the device. A file is fetched once per address (the address
 * names the media item and its file, so a new upload is a new address), kept in [dir] under the
 * app's files, so it draws offline and at the next launch from the first frame, and removed once
 * no theme in use names it. One that cannot be fetched is absent, its role drawn as without it,
 * and the next [want] tries again. One that is no font, or that the system cannot read as one, is
 * not kept, and its address is not asked again while the app runs.
 */
class ThemeFontFiles(
    private val dir: File,
    /** The bytes at an address, or null when they cannot be had. */
    private val fetch: suspend (String) -> ByteArray?,
    /** Whether the system reads the file as a font. */
    private val readable: (File) -> Boolean = ::systemReads,
) {
    private val lock = Mutex()
    /** The addresses whose answer was no font the system reads. Under [lock]. */
    private val refused = mutableSetOf<String>()
    private val _held = MutableStateFlow(dir.list()?.filter { it.endsWith(EXT) }?.toSet() ?: emptySet())

    /** The names of the files held; a change is a file that arrived or went. */
    val held: StateFlow<Set<String>> = _held.asStateFlow()

    /** The file of the font at [url], when it is held. */
    fun file(url: String?): File? = url?.let(::nameOf)?.takeIf { it in _held.value }?.let { File(dir, it) }

    /** The files of what a theme names, as far as they are held. */
    fun files(wanted: Wanted): RoleFontFiles = RoleFontFiles(file(wanted.display), file(wanted.body))

    /**
     * Fetches the fonts at [wanted] that are not held. With [prune], which the caller gives once it
     * knows the whole of what the theme names, every other file is removed.
     */
    suspend fun want(wanted: Wanted, prune: Boolean) = lock.withLock {
        withContext(Dispatchers.IO) {
            val urls = listOfNotNull(wanted.display, wanted.body).distinct()
            for (url in urls) {
                val name = nameOf(url)
                if (name in _held.value || url in refused) continue
                val bytes = runCatching { fetch(url) }.getOrNull() ?: continue
                if (bytes.size > MAX_BYTES || !isFont(bytes)) {
                    refused += url
                    continue
                }
                dir.mkdirs()
                val part = File(dir, "$name.part")
                val file = File(dir, name)
                // Null when the file could not be written: that is tried again.
                val read = runCatching {
                    part.writeBytes(bytes)
                    readable(part)
                }.getOrNull()
                val ok = read == true && part.renameTo(file)
                part.delete()
                if (read == false) refused += url
                if (ok) _held.value += name
            }
            if (prune) {
                val keep = urls.map(::nameOf).toSet()
                for (name in _held.value - keep) {
                    File(dir, name).delete()
                    _held.value -= name
                }
            }
        }
    }

    /** The addresses of a theme's font files; null for a role that names none the app can use. */
    data class Wanted(val display: String? = null, val body: String? = null) {
        companion object {
            val NONE = Wanted()
        }
    }

    companion object {
        private const val EXT = ".font"

        /** The library's own limit on a font file (`FONT_MAX_BYTES`). */
        const val MAX_BYTES = 5 * 1024 * 1024

        /** The content types of a font file (`THEME_FONT_FILE_TYPES`). */
        val TYPES = setOf("font/ttf", "font/otf")

        private fun nameOf(url: String): String =
            MessageDigest.getInstance("SHA-256").digest(url.toByteArray()).joinToString("") { "%02x".format(it) } + EXT

        /**
         * What a theme's file ids name in [media]: the original of an item that is a font and has
         * an address. Anything else (an item not held yet, a picture, no address) is no file.
         */
        fun wanted(fonts: ThemeFonts?, media: Map<String, MediaUpsert>, urls: MediaUrls): Wanted {
            fun url(id: String?): String? = id?.let(media::get)?.takeIf { it.contentType in TYPES }?.let(urls::original)
            return Wanted(url(fonts?.displayFileId), url(fonts?.bodyFileId))
        }

        /** Whether every file the theme names is known in [media]: only then is anything pruned. */
        fun resolved(fonts: ThemeFonts?, media: Map<String, MediaUpsert>): Boolean =
            listOfNotNull(fonts?.displayFileId, fonts?.bodyFileId).all { it in media }

        /** An sfnt file by its version tag: TrueType (1.0 or `true`) or CFF outlines (`OTTO`). */
        fun isFont(bytes: ByteArray): Boolean {
            if (bytes.size < 12) return false
            val tag = String(bytes, 0, 4, Charsets.ISO_8859_1)
            return tag == "\u0000\u0001\u0000\u0000" || tag == "true" || tag == "OTTO"
        }

        /** The system builds a typeface of the file: a file it refuses never reaches a text. */
        fun systemReads(file: File): Boolean = runCatching { Typeface.Builder(file).build() != null }.getOrDefault(false)

        /** The store of an app, fetching over its HTTP client. */
        fun of(filesDir: File, http: OkHttpClient): ThemeFontFiles = ThemeFontFiles(
            File(filesDir, "theme-fonts"),
            fetch = { url ->
                http.newCall(Request.Builder().url(url).build()).execute().use { response ->
                    val body = response.body
                    // One byte past the limit says the file is too large without reading it whole.
                    if (!response.isSuccessful || body.contentLength() > MAX_BYTES || body.source().request(MAX_BYTES + 1L)) null
                    else body.source().readByteArray()
                }
            },
        )
    }
}
