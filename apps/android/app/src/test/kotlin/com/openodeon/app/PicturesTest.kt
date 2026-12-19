package com.openodeon.app

import android.app.Application
import android.graphics.Bitmap
import androidx.test.core.app.ApplicationProvider
import coil3.ImageLoader
import coil3.Uri
import coil3.asImage
import coil3.decode.DataSource
import coil3.fetch.Fetcher
import coil3.fetch.ImageFetchResult
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import android.os.Looper
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import org.robolectric.Shadows.shadowOf
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import com.openodeon.app.ui.MediaImageInterceptor
import com.openodeon.app.ui.Pictures

/**
 * The app's images in Coil: each is held in memory under its address, whatever the size of the
 * view that asked, so a view of another size finds it there.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class PicturesTest {
    private val context = ApplicationProvider.getApplicationContext<Application>()
    private var fetched = 0

    /** A loader whose every address is a 300 × 200 bitmap, through Coil's own engine and memory. */
    private val loader = ImageLoader.Builder(context)
        .coroutineContext(Dispatchers.Unconfined)
        .components {
            add(MediaImageInterceptor)
            add(
                Fetcher.Factory<Uri> { _, _, _ ->
                    Fetcher {
                        fetched++
                        ImageFetchResult(Bitmap.createBitmap(300, 200, Bitmap.Config.ARGB_8888).asImage(), false, DataSource.NETWORK)
                    }
                },
            )
        }
        .build()

    private fun load(url: String, side: Int) = runBlocking { loader.execute(ImageRequest.Builder(context).data(url).size(side, side).build()) }

    @Test
    fun aViewFindsTheImageAnotherSizeLoaded() {
        val media = "https://cdn.example/v1/media-files/o/m/s"
        assertNull(Pictures.held(loader, "$media/w1280.webp"))

        // A row's small view loads the thumbnail, whole.
        val thumb = load("$media/w288.webp", 40)
        assertTrue(thumb is SuccessResult)
        assertEquals(300, thumb.image?.width)
        // A header then has it to show until its own has loaded, and a row has its picture.
        val narrower = Pictures.held(loader, "$media/w1280.webp")
        assertEquals("$media/w288.webp" to false, narrower?.url to narrower?.covers)
        assertEquals(true, Pictures.held(loader, "$media/w288.webp")?.covers)
        // A view of another size asks for nothing.
        load("$media/w288.webp", 900)
        assertEquals(1, fetched)

        // The viewer's image is the picture itself for every narrower view.
        load("$media/w2560.webp", 2000)
        val wider = Pictures.held(loader, "$media/w640.webp")
        assertEquals("$media/w2560.webp" to true, wider?.url to wider?.covers)
        // Its own comes before a wider one.
        load("$media/w640.webp", 500)
        assertEquals("$media/w640.webp", Pictures.held(loader, "$media/w640.webp")?.url)

        // Another media file, and an address that is none of the app's images, find nothing.
        assertNull(Pictures.held(loader, "https://cdn.example/v1/media-files/o/other/s/w288.webp"))
        assertNull(Pictures.held(loader, "https://example.com/logo.png"))
    }

    /** Nothing is fetched ahead while a view waits for its image. */
    @Test
    fun aViewsImageComesBeforeThoseFetchedAhead() {
        val shown = CompletableDeferred<Unit>()
        val fetchedUrls = CopyOnWriteArrayList<String>()
        val loader = ImageLoader.Builder(context)
            .components {
                add(MediaImageInterceptor)
                add(
                    Fetcher.Factory<Uri> { uri, _, _ ->
                        Fetcher {
                            fetchedUrls += uri.toString()
                            if (uri.toString().endsWith("held")) shown.await()
                            ImageFetchResult(Bitmap.createBitmap(2, 2, Bitmap.Config.ARGB_8888).asImage(), false, DataSource.NETWORK)
                        }
                    },
                )
            }
            .build()
        val base = "https://cdn.example/order"
        val view = loader.enqueue(ImageRequest.Builder(context).data("$base/held").build())
        fun waitFor(what: () -> Boolean) {
            repeat(100) {
                if (what()) return
                shadowOf(Looper.getMainLooper()).idle()
                Thread.sleep(20)
            }
        }
        waitFor { fetchedUrls.size == 1 }
        Pictures.fetchAhead(context, listOf("$base/a", "$base/b"), loader)
        waitFor { fetchedUrls.size > 1 }
        assertEquals(listOf("$base/held"), fetchedUrls.toList())
        shown.complete(Unit)
        waitFor { fetchedUrls.size == 3 }
        assertEquals(setOf("$base/held", "$base/a", "$base/b"), fetchedUrls.toSet())
        assertTrue(view.job.isCompleted)
    }
}
