package com.openodeon.app.ui

import android.content.Context
import coil3.Extras
import coil3.Image
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.disk.DiskCache
import coil3.disk.directory
import coil3.getExtra
import coil3.intercept.Interceptor
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import coil3.request.ImageResult
import coil3.request.SuccessResult
import coil3.request.crossfade
import coil3.size.Size
import com.openodeon.app.content.MediaUrls
import com.openodeon.generated.MediaVariants
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import okhttp3.OkHttpClient
import java.util.concurrent.ConcurrentHashMap

/**
 * Coil over the app's OkHttp client, with a disk cache so images seen once show offline. Media
 * variants are immutable (CONTRACT.md, Media): a URL never changes content, and names its format.
 */
fun installImageLoader(context: Context, http: OkHttpClient) {
    SingletonImageLoader.setSafe { platform ->
        ImageLoader.Builder(platform)
            .components {
                add(MediaImageInterceptor)
                add(OkHttpNetworkFetcherFactory(callFactory = { http }))
            }
            .memoryCache { MemoryCache.Builder().maxSizePercent(platform, 0.2).build() }
            .diskCache { DiskCache.Builder().directory(context.cacheDir.resolve("images")).maxSizeBytes(128L * 1024 * 1024).build() }
            .crossfade(true)
            .build()
    }
}

/**
 * One of the app's images (`<url>/w<width>.webp`) is decoded as it comes and held in memory under
 * its address: the server made it for the view's size, and a view of another size finds it there
 * ([Pictures.held]). Any other address loads as Coil would. Every request but one fetched ahead
 * is counted while it runs ([Pictures.fetchAhead] waits for them).
 */
object MediaImageInterceptor : Interceptor {
    override suspend fun intercept(chain: Interceptor.Chain): ImageResult {
        if (chain.request.getExtra(Pictures.aheadKey)) return load(chain)
        Pictures.asked.update { it + 1 }
        try {
            return load(chain)
        } finally {
            Pictures.asked.update { it - 1 }
        }
    }

    private suspend fun load(chain: Interceptor.Chain): ImageResult {
        val url = chain.request.data as? String
        if (url == null || MediaUrls.widthOf(url) == null) return chain.proceed()
        val request = chain.request.newBuilder().memoryCacheKey(url).build()
        return chain.withSize(Size.ORIGINAL).withRequest(request).proceed()
    }
}

/** What the app holds of its images besides the one a view asks for. */
object Pictures {
    /** [image] is the image at [url], held in memory; it [covers] the view it was looked up for. */
    class Held(val url: String, val image: Image, val covers: Boolean)

    /**
     * What stands in for the image at [url] from memory, with no request: an image of the same
     * media file at least as wide, which the view shows as the image itself, else the widest
     * narrower one, which it shows until its own has loaded.
     */
    fun held(loader: ImageLoader, url: String): Held? {
        val memory = loader.memoryCache ?: return null
        val wanted = MediaUrls.widthOf(url) ?: return null
        val original = MediaUrls.originalOf(url)
        fun at(width: Int): Held? {
            val address = MediaUrls.rendition(original, width)
            return memory[MemoryCache.Key(address)]?.let { Held(address, it.image, width >= wanted) }
        }
        return MediaVariants.WIDTHS.filter { it >= wanted }.firstNotNullOfOrNull(::at)
            ?: MediaVariants.WIDTHS.filter { it < wanted }.reversed().firstNotNullOfOrNull(::at)
    }

    /** The image at [url] when the device holds it, never from the network. */
    suspend fun stored(loader: ImageLoader, context: Context, url: String): Image? =
        (loader.execute(ImageRequest.Builder(context).data(url).networkCachePolicy(CachePolicy.DISABLED).build()) as? SuccessResult)?.image

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val ahead = ConcurrentHashMap.newKeySet<String>()
    private val aheadAtOnce = Semaphore(3)

    /** Marks a request of [fetchAhead]. */
    internal val aheadKey = Extras.Key(default = false)

    /** How many requests of views run now. */
    internal val asked = MutableStateFlow(0)

    /**
     * Brings [urls] to the disk, in this order, a few at a time, so that they show without the
     * network later. None starts while a view waits for an image: what is on screen comes first.
     * Nothing is kept in memory, and an image the disk holds costs no request. One that did not
     * come is asked again by a later call.
     */
    fun fetchAhead(context: Context, urls: List<String>, loader: ImageLoader = SingletonImageLoader.get(context.applicationContext)) {
        val app = context.applicationContext
        for (url in urls) {
            if (!ahead.add(url)) continue
            scope.launch {
                aheadAtOnce.withPermit {
                    // On the disk already: loading it would only decode it.
                    if (loader.diskCache?.openSnapshot(url)?.use { true } == true) return@withPermit
                    asked.first { it == 0 }
                    val request = ImageRequest.Builder(app).data(url).memoryCachePolicy(CachePolicy.DISABLED)
                    request.extras[aheadKey] = true
                    val result = loader.execute(request.build())
                    if (result !is SuccessResult) ahead.remove(url)
                }
            }
        }
    }
}
