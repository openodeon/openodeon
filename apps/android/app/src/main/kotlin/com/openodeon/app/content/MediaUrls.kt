package com.openodeon.app.content

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import com.openodeon.generated.MediaUpsert
import com.openodeon.generated.MediaVariants

/**
 * Addresses of media items (CONTRACT.md, Media): the original at `url`, a resized image at
 * `url/w<width>.webp`. A server that names itself `localhost` (a development install) is reached at the
 * API's own host instead, which is what an emulator or a phone can see.
 */
class MediaUrls(
    /** The API's address as it is when a URL is made. */
    private val address: () -> HttpUrl?,
) {
    /** Media of an API that does not move. */
    constructor(api: HttpUrl?) : this({ api })

    /** The original file, e.g. a hero's video. */
    fun original(item: MediaUpsert?): String? = item?.url?.let(::reachable)

    /** A resized image at least [widthPx] wide (never enlarged by the server), or null. */
    fun image(item: MediaUpsert?, widthPx: Int): String? {
        if (item?.contentType == "application/pdf") return null
        return image(item?.url, widthPx)
    }

    /** A resized image at least [widthPx] wide of the media file at [url] (a promo's image), or null. */
    fun image(url: String?, widthPx: Int): String? {
        val original = url?.let(::reachable) ?: return null
        val width = MediaVariants.WIDTHS.firstOrNull { it >= widthPx } ?: MediaVariants.WIDTHS.last()
        return "$original/w$width.webp"
    }

    /** A named variant (`w128-h128-cover.png`), or null for an item without a URL or a PDF. */
    fun variant(item: MediaUpsert?, variant: String): String? {
        val url = original(item) ?: return null
        if (item?.contentType == "application/pdf") return null
        return "$url/$variant"
    }

    private fun reachable(url: String): String {
        val api = address() ?: return url
        val parsed = url.toHttpUrlOrNull() ?: return url
        if (parsed.host !in LOOPBACK || api.host in LOOPBACK) return url
        return parsed.newBuilder().scheme(api.scheme).host(api.host).port(api.port).build().toString()
    }

    companion object {
        private val LOOPBACK = setOf("localhost", "127.0.0.1", "::1")
    }
}
