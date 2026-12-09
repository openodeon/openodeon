package com.openodeon.app.go

import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import com.openodeon.app.sync.sha256
import java.net.URI
import java.net.URLDecoder

/**
 * An app preview link: `{server}/go/{token}`, an ordinary http(s) address. Everything
 * before `/go/` is the API's base, so a server under a path prefix works as it is. The token is
 * opaque: it is handed back to the server as it came and never read here.
 */
data class GoLink(
    /** The API's base, e.g. `https://events.example.org/` or `http://localhost:3000/`. */
    val base: HttpUrl,
    val token: String,
) {
    /** The link as the server made it, which is what is remembered and shown. */
    val address: String get() = base.newBuilder().addPathSegment("go").addPathSegment(token).build().toString()

    /** What the strip names: the host, with its port when it is not the scheme's own. */
    val host: String get() = if (base.port == HttpUrl.defaultPort(base.scheme)) base.host else "${base.host}:${base.port}"

    /**
     * The store file of this server and event: one per server and event, so two servers with an
     * event of the same id never share one, and links to the same draft share theirs.
     */
    fun storeFileName(eventId: String): String =
        "go-${sha256(base.toString().encodeToByteArray()).take(12)}-${eventId.replace(Regex("[^A-Za-z0-9_-]"), "_")}.sqlite"

    companion object {
        /** The URL scheme of `/go/{token}`'s button and of QR codes read by the system camera. */
        const val SCHEME = "openodeon-go"

        /**
         * A buyer's link the order page hands Go after a test order made in a preview,
         * `openodeon-go://order/<token>` or `openodeon-go://ticket/<token>`, as the claim it
         * opens ([AppLink.Claim], or [AppLink.BadClaim] for a token that is not one); null for
         * anything else, a preview link included.
         */
        fun claim(text: String?): com.openodeon.app.navigation.AppLink? {
            val s = text?.trim() ?: return null
            val prefix = "$SCHEME://"
            if (!s.startsWith(prefix, ignoreCase = true)) return null
            val target = s.substring(prefix.length)
            val head = target.substringBefore('/').lowercase()
            if (head != "order" && head != "ticket") return null
            return com.openodeon.app.navigation.AppLinks.fromTarget(target)
        }

        /**
         * A link from text: the http(s) address, or `openodeon-go://open?link=<that address,
         * percent-encoded>`. Surrounding white space is ignored; anything else is null.
         */
        fun parse(text: String?): GoLink? {
            val s = text?.trim()?.takeIf { it.isNotEmpty() } ?: return null
            if (s.startsWith("$SCHEME:", ignoreCase = true)) return parse(schemeTarget(s) ?: return null)
            val url = s.toHttpUrlOrNull() ?: return null
            val segments = url.pathSegments
            // `go` and the token as the last two segments: a trailing slash
            // after the token is tolerated, a query or fragment ignored.
            val path = if (segments.lastOrNull() == "") segments.dropLast(1) else segments
            if (path.size < 2 || path[path.size - 2] != "go") return null
            val token = path.last().takeIf { it.isNotBlank() } ?: return null
            // The base always ends with a slash, so a link's base and the remembered one compare equal.
            val prefix = path.dropLast(2)
            val base = url.newBuilder().query(null).fragment(null).encodedPath("/").apply {
                if (prefix.isNotEmpty()) {
                    prefix.forEach(::addPathSegment)
                    addPathSegment("")
                }
            }.build()
            return GoLink(base, token)
        }

        /** The `link` query parameter of a scheme address, decoded once. */
        private fun schemeTarget(s: String): String? = runCatching {
            val query = URI(s).rawQuery ?: return null
            query.split('&').firstNotNullOfOrNull { pair ->
                val (k, v) = pair.split('=', limit = 2).let { it[0] to it.getOrElse(1) { "" } }
                if (k == "link") URLDecoder.decode(v, "UTF-8") else null
            }
        }.getOrNull()
    }
}
