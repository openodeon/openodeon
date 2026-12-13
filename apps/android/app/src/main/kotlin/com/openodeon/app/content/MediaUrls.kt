package com.openodeon.app.content

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import com.openodeon.generated.MediaUpsert
import com.openodeon.generated.MediaVariants

/**
 * Addresses of media items (CONTRACT.md, Media): the original at `url`, a resized image at
 * `url/w<width>.webp`, in one of the app's few widths ([MediaVariants.WIDTHS]): every view asks for
 * one of them, so views of about the same size show one file, which is loaded once. A server that
 * names itself `localhost` (a development install) is reached at the API's own host instead, which
 * is what an emulator or a phone can see.
 */
class MediaUrls(
    /** The API's address as it is when a URL is made. */
    private val address: () -> HttpUrl?,
) {
    /** Media of an API that does not move. */
    constructor(api: HttpUrl?) : this({ api })

    /** The original file, e.g. a hero's video. */
    fun original(item: MediaUpsert?): String? = item?.url?.let(::reachable)

    /**
     * The image for a view [widthPx] wide: the smallest of the app's widths that covers it, and
     * none wider than the first that holds the whole image, as a wider one is the same pixels (the
     * server never enlarges). Null for an item without a URL, and for a PDF.
     */
    fun image(item: MediaUpsert?, widthPx: Int): String? {
        if (item?.contentType == "application/pdf") return null
        return image(item?.url, widthPx, item?.width)
    }

    /** The same for the media file at [url] (a promo's image), [sourceWidth] pixels wide. */
    fun image(url: String?, widthPx: Int, sourceWidth: Int? = null): String? {
        val original = url?.let(::reachable) ?: return null
        return rendition(original, MediaVariants.width(minOf(widthPx, sourceWidth ?: widthPx)))
    }

    /** The smallest image of an item: what lists show, and what is fetched ahead. */
    fun thumbnail(item: MediaUpsert?): String? = image(item, 1)

    /**
     * What is fetched ahead of [media], in order: the pictures in [wide] (media ids) as a view
     * [widthPx] wide shows them, then every picture's thumbnail.
     */
    fun ahead(media: Map<String, MediaUpsert>, wide: List<String>, widthPx: Int): List<String> {
        val pictures = media.values.filter { it.contentType.startsWith("image/") }.sortedBy { it.id }
        return wide.mapNotNull { id -> media[id]?.takeIf { it.contentType.startsWith("image/") }?.let { image(it, widthPx) } } +
            pictures.mapNotNull(::thumbnail)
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
        private val RENDITION = Regex("""/w(\d+)\.webp$""")

        /** The image [width] wide of the media file at [original]. */
        fun rendition(original: String, width: Int): String = "$original/w$width.webp"

        /** The width the address of one of the app's images names, null for any other address. */
        fun widthOf(url: String): Int? = RENDITION.find(url)?.groupValues?.get(1)?.toIntOrNull()

        /** The media file an image's address is of: the address without its width. */
        fun originalOf(url: String): String = RENDITION.replace(url, "")
    }
}
