package com.openodeon.app.sync

import kotlinx.serialization.Serializable
import com.openodeon.generated.LayoutSnapshot
import com.openodeon.generated.OpenodeonJson
import java.io.InputStream
import java.security.MessageDigest
import kotlinx.serialization.serializer

/** What `scripts/bundle-content.sh` wrote into `bundle/manifest.json`. */
@Serializable
data class BundleManifest(
    val apiUrl: String,
    /**
     * The install's own API address when [apiUrl] is on the event's domain: where a round falls
     * back when that domain does not answer or no longer leads to the install.
     */
    val installApiUrl: String? = null,
    /** The event's id (a uuid): the pointer names the event by it, and the store and identity files too. */
    val event: String,
    val defaultLocale: String,
    /** Every enabled locale of the event, each with `<locale>/snapshot.json` and one file per feed. */
    val locales: List<String>,
    /** The feeds each locale carries, `sessions`, ..., `collection:<key>` ([Feeds.fileName]). */
    val feeds: List<String> = listOf(Feeds.SESSIONS),
    /** The maps' `app` styles the bundle holds under `map-styles/<name>.json`, with their files. */
    val mapStyles: List<String> = emptyList(),
    /**
     * The openodeon release the app is built from and where its source is (LICENSE-APP-STORE), which
     * Settings › About shows and opens. Null in openodeon Go, which bundles nothing.
     */
    val source: BundleSource? = null,
)

/** `source` of the bundle's manifest: the release (`0.4.0`, or a commit's first 12 hex digits while unreleased) and its exact source. */
@Serializable
data class BundleSource(val release: String, val url: String)

/** One locale of the bundle, as the store seeds it. */
class BundledLocale(
    val locale: String,
    val snapshot: ByteArray,
    /** Complete feed responses, one per feed of the manifest that the bundle holds. */
    val feeds: List<ByteArray>,
) {
    val snapshotName: String get() = sha256(snapshot)
}

/**
 * The content a build ships with (`scripts/bundle-content.sh`), so a fresh install works offline
 * in every enabled locale. [stream] reads a path below the bundle's root: the APK's `bundle/` assets
 * in the app, apps/android/bundle in tests.
 */
class ContentBundle(private val stream: (String) -> InputStream) {
    fun manifest(): BundleManifest = OpenodeonJson.decodeFromString(serializer<BundleManifest>(), read("manifest.json").decodeToString())

    fun locale(locale: String, manifest: BundleManifest = manifest()): BundledLocale {
        val feeds = manifest.feeds.mapNotNull { feed -> runCatching { read("$locale/${Feeds.fileName(feed)}") }.getOrNull() }
        return BundledLocale(locale, read("$locale/snapshot.json"), feeds)
    }

    fun read(path: String): ByteArray = open(path).use { it.readBytes() }

    /** A file of the bundle as a stream: a map's tile file is too large to read whole. */
    fun open(path: String): InputStream = stream(path)
}

fun decodeSnapshot(data: ByteArray): LayoutSnapshot = OpenodeonJson.decodeFromString(LayoutSnapshot.serializer(), data.decodeToString())

/** Lowercase hex sha256, the name of a snapshot. */
fun sha256(data: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }
