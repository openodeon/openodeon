package com.openodeon.app

import java.security.MessageDigest
import com.openodeon.generated.Capabilities
import com.openodeon.generated.WireProtocol

/**
 * What this binary tells the server about itself: version, build, sync protocol, the block types
 * it renders and the openodeon release its shell was built from (`X-Odeon-Client`, CONTRACT.md). The block types are the generated app-surface
 * `Capabilities` less [NOT_RENDERED]: blocks/BlockRegistry has a view for every one of
 * them, which a test checks. The server sends it the others' fallbacks.
 */
data class ClientInfo(
    val version: String,
    val build: Int,
    val proto: Int = WireProtocol.CURRENT,
    val blockTypes: List<String> = RENDERED,
    val capsHash: String = RENDERED_HASH,
    /** The openodeon release of the shell (`BuildConfig.SHELL_VERSION`, set by a tenant build); null: the app's own version. */
    val shell: String? = null,
) {
    /** `android/0.1.0 (build 1; proto 1; caps <sha256>; shell 0.1.0)` */
    val header: String get() = "android/$version (build $build; proto $proto; caps $capsHash; shell ${shell ?: version})"

    /** The `caps` query parameter, sent only after the server answered `caps_unknown`. */
    val caps: String get() = blockTypes.joinToString(",")

    companion object {
        const val HEADER_NAME = "X-Odeon-Client"

        /** App-surface types without a view yet: none, every type the schema has for the app is drawn. */
        val NOT_RENDERED: Set<String> = emptySet()

        /** The generated `Capabilities` less [NOT_RENDERED], sorted. */
        val RENDERED: List<String> = Capabilities.BLOCK_TYPES.filter { it !in NOT_RENDERED }

        /** Lowercase hex sha256 of [RENDERED] joined by "\n", as `Capabilities.CAPS_HASH` is computed. */
        val RENDERED_HASH: String = MessageDigest.getInstance("SHA-256")
            .digest(RENDERED.joinToString("\n").toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

        val current: ClientInfo get() = ClientInfo(BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE, shell = BuildConfig.SHELL_VERSION.ifEmpty { null })
    }
}
