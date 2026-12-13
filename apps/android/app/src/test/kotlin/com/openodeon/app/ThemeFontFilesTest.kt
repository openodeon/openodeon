package com.openodeon.app

import android.app.Application
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import com.openodeon.app.content.MediaUrls
import com.openodeon.app.theme.RoleFontFiles
import com.openodeon.app.theme.ThemeEngine
import com.openodeon.app.theme.ThemeFontFiles
import com.openodeon.app.theme.ThemeFontFiles.Wanted
import com.openodeon.generated.AppFontDesign
import com.openodeon.generated.MediaUpsert
import com.openodeon.generated.ThemeFont
import com.openodeon.generated.ThemeFonts
import java.io.File

/**
 * A theme's own font files: which media a theme's file ids name, the files kept on the device
 * (fetched once per address, there for the next launch, removed when no theme names them, refused
 * when they are no font), and a role drawn in its file before its family.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class ThemeFontFilesTest {
    @get:Rule val tmp = TemporaryFolder()

    /** A stand-in for an upload: one of the families' files. */
    private val font: ByteArray = File("../../fonts/archivo-black.ttf").readBytes()

    private fun item(id: String, type: String = "font/ttf", url: String? = "https://cdn.example/o/$id/sig") =
        MediaUpsert(id = id, fileId = "f", contentType = type, size = 1, schemaVersion = 1, url = url, updatedAt = "x")

    private val urls = MediaUrls(null)

    @Test
    fun aFileIdNamesTheOriginalOfAFontTheAppHolds() {
        val media = mapOf("d" to item("d"), "b" to item("b", "font/otf"), "png" to item("png", "image/png"), "bare" to item("bare", url = null))
        assertEquals(
            Wanted("https://cdn.example/o/d/sig", "https://cdn.example/o/b/sig"),
            ThemeFontFiles.wanted(ThemeFonts(displayFileId = "d", bodyFileId = "b"), media, urls),
        )
        // A picture, an item without an address, an item the app does not hold, no theme: no file.
        assertEquals(Wanted.NONE, ThemeFontFiles.wanted(ThemeFonts(displayFileId = "png", bodyFileId = "bare"), media, urls))
        assertEquals(Wanted.NONE, ThemeFontFiles.wanted(ThemeFonts(displayFileId = "gone"), media, urls))
        assertEquals(Wanted.NONE, ThemeFontFiles.wanted(null, media, urls))
        // Nothing is pruned while a named item is not among the media yet.
        assertTrue(ThemeFontFiles.resolved(ThemeFonts(displayFileId = "d"), media))
        assertFalse(ThemeFontFiles.resolved(ThemeFonts(displayFileId = "gone"), media))
        assertTrue(ThemeFontFiles.resolved(ThemeFonts(display = ThemeFont.Inter), media))
    }

    @Test
    fun aFileIsFetchedOncePerAddressAndIsThereForTheNextLaunch() = runBlocking {
        val dir = tmp.newFolder("fonts")
        val fetched = mutableListOf<String>()
        val fetch: suspend (String) -> ByteArray? = { url -> fetched += url; font }
        val store = ThemeFontFiles(dir, fetch, readable = { true })
        val a = Wanted(display = "https://x/a", body = "https://x/a")
        assertEquals(RoleFontFiles.NONE, store.files(a))
        store.want(a, prune = true)
        store.want(a, prune = true)
        assertEquals(listOf("https://x/a"), fetched)
        val file = store.file("https://x/a")!!
        assertTrue(file.readBytes().contentEquals(font))
        assertEquals(RoleFontFiles(file, file), store.files(a))
        // A new process: the file is held before anything is fetched.
        val again = ThemeFontFiles(dir, fetch = { error("fetched again") }, readable = { true })
        assertEquals(file, again.file("https://x/a"))
        again.want(a, prune = true)
        // Another upload is another address: fetched, and the first one, named no more, is removed.
        val next = ThemeFontFiles(dir, fetch, readable = { true })
        next.want(Wanted(display = "https://x/b"), prune = false)
        assertNotNull(next.file("https://x/a"))
        next.want(Wanted(display = "https://x/b"), prune = true)
        assertNull(next.file("https://x/a"))
        assertFalse(file.exists())
        assertNotNull(next.file("https://x/b"))
        assertEquals(1, dir.list()!!.size)
        // A theme that names no file any more keeps none.
        next.want(Wanted.NONE, prune = true)
        assertEquals(0, dir.list()!!.size)
    }

    @Test
    fun whatCannotBeFetchedIsTriedAgainAndWhatIsNoFontIsAskedOnce() = runBlocking {
        val dir = tmp.newFolder("fonts")
        var answer: ByteArray? = null
        var tries = 0
        val store = ThemeFontFiles(dir, fetch = { tries++; answer }, readable = { true })
        val w = Wanted(display = "https://x/a")
        store.want(w, prune = true)
        assertNull(store.file("https://x/a"))
        // What could not be fetched is asked again.
        answer = font
        store.want(w, prune = true)
        assertEquals(2, tries)
        assertNotNull(store.file("https://x/a"))
        // What is no font is not kept, and not asked again by this store.
        answer = "<html>not a font</html>".toByteArray()
        val other = Wanted(display = "https://x/b")
        store.want(other, prune = false)
        store.want(other, prune = false)
        assertEquals(3, tries)
        assertNull(store.file("https://x/b"))
        // Nor is a file with a font's first bytes that the system refuses.
        var asked = 0
        val refusing = ThemeFontFiles(tmp.newFolder("refused"), fetch = { asked++; font }, readable = { false })
        refusing.want(w, prune = true)
        refusing.want(w, prune = true)
        assertEquals(1, asked)
        assertNull(refusing.file("https://x/a"))
        assertEquals(0, File(tmp.root, "refused").list()!!.size)
        // The next launch asks once more.
        val next = ThemeFontFiles(dir, fetch = { tries++; answer }, readable = { true })
        next.want(other, prune = false)
        assertEquals(4, tries)
        assertTrue(ThemeFontFiles.isFont(font))
        assertFalse(ThemeFontFiles.isFont(ByteArray(64)))
        // The system's own reading: the real file passes.
        assertTrue(ThemeFontFiles.systemReads(store.file("https://x/a")!!))
    }

    @Test
    fun aRoleIsDrawnInItsFileBeforeItsFamilyAndTheOtherRoleKeepsItsOwn() {
        val file = tmp.newFile("upload.font").apply { writeBytes(font) }
        val assets = androidx.test.core.app.ApplicationProvider.getApplicationContext<Application>().assets
        val fonts = ThemeFonts(display = ThemeFont.Unbounded, body = ThemeFont.Inter, displayFileId = "d")
        val family = ThemeEngine.typography(AppFontDesign.Default, fonts, assets)
        val withFile = ThemeEngine.typography(AppFontDesign.Default, fonts, assets, RoleFontFiles(display = file))
        assertNotEquals(family.headlineLarge.fontFamily, withFile.headlineLarge.fontFamily)
        // One family for every title, with every weight declared, so none is made up.
        assertEquals(withFile.headlineLarge.fontFamily, withFile.titleLarge.fontFamily)
        assertEquals(family.bodyLarge.fontFamily, withFile.bodyLarge.fontFamily)
        val declared = (withFile.titleLarge.fontFamily as androidx.compose.ui.text.font.FontListFontFamily).fonts.map { it.weight.weight }
        assertEquals((100..900 step 100).toList(), declared)
        // Without the file on the device the role is its family, as before.
        assertEquals(family.headlineLarge, ThemeEngine.typography(AppFontDesign.Default, fonts, assets, RoleFontFiles.NONE).headlineLarge)
    }
}
