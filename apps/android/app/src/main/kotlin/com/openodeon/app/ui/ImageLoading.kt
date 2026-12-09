package com.openodeon.app.ui

import android.content.Context
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.disk.DiskCache
import coil3.disk.directory
import coil3.memory.MemoryCache
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import okhttp3.OkHttpClient

/**
 * Coil over the app's OkHttp client, with a disk cache so images seen once show offline. Media
 * variants are immutable (CONTRACT.md, Media): a URL never changes content, and names its format.
 */
fun installImageLoader(context: Context, http: OkHttpClient) {
    SingletonImageLoader.setSafe { platform ->
        ImageLoader.Builder(platform)
            .components { add(OkHttpNetworkFetcherFactory(callFactory = { http })) }
            .memoryCache { MemoryCache.Builder().maxSizePercent(platform, 0.2).build() }
            .diskCache { DiskCache.Builder().directory(context.cacheDir.resolve("images")).maxSizeBytes(128L * 1024 * 1024).build() }
            .crossfade(true)
            .build()
    }
}

