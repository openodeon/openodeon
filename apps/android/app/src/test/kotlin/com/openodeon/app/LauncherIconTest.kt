package com.openodeon.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.awt.image.BufferedImage
import java.io.File
import java.net.URLClassLoader
import java.nio.file.Files
import javax.imageio.ImageIO
import javax.tools.ToolProvider

/**
 * The tenant seam's launcher icon (tenant/LauncherIcon.java, compiled here as tenant.gradle
 * compiles it): which icons fill the mask, the background colour, the layers written.
 */
class LauncherIconTest {
    private val maker: Class<*> by lazy {
        val out = Files.createTempDirectory("launcher-icon").toFile()
        val javac = ToolProvider.getSystemJavaCompiler()
        assertEquals(0, javac.run(null, null, null, "-d", out.path, File("tenant/LauncherIcon.java").path))
        URLClassLoader(arrayOf(out.toURI().toURL()), null).loadClass("LauncherIcon")
    }

    private fun call(name: String, vararg args: Any?): Any? =
        maker.methods.first { it.name == name && it.parameterCount == args.size }.invoke(null, *args)

    private fun image(size: Int = 128, paint: (x: Int, y: Int) -> Int): BufferedImage =
        BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB).apply {
            for (y in 0 until size) for (x in 0 until size) setRGB(x, y, paint(x, y))
        }

    /** A wine-red tile, opaque to its edges, with a white mark in the middle. */
    private val tile = image { x, y -> if (x in 40..88 && y in 40..88) 0xffffffff.toInt() else 0xff7a1f2b.toInt() }

    /** A logo on transparency. */
    private val logo = image { x, y -> if (x in 30..98 && y in 30..98) 0xff0044aa.toInt() else 0 }

    /** A tile with rounded corners: its corners are transparent. */
    private val rounded = image { x, y ->
        val r = 24
        val cx = x.coerceIn(r, 127 - r)
        val cy = y.coerceIn(r, 127 - r)
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) 0xff10a050.toInt() else 0
    }

    @Test
    fun anOpaqueTileFillsTheMaskOnItsEdgeColour() {
        assertEquals(true, call("fullBleed", tile))
        assertEquals(0x7a1f2b, call("edgeColor", tile))
        // splashColor does not show around a tile: the band beyond it is the tile's colour.
        assertEquals(0x7a1f2b, call("background", tile, "#000000"))
        assertEquals(72, call("pictureDp", true))
    }

    @Test
    fun anyOtherIconSitsInTheSafeZoneOnTheTenantsColour() {
        assertEquals(false, call("fullBleed", logo))
        assertEquals(false, call("fullBleed", rounded))
        assertEquals(66, call("pictureDp", false))
        // splashColor first, else the edge's opaque colour, else white.
        assertEquals(0x112233, call("background", rounded, "#112233"))
        assertEquals(0x10a050, call("background", rounded, null))
        assertEquals(0x10a050, call("background", rounded, "not a colour"))
        assertNull(call("edgeColor", logo))
        assertEquals(0xffffff, call("background", logo, ""))
        assertEquals(0xaabbcc, call("background", logo, "#abc"))
    }

    @Test
    fun theForegroundIsCentredAtItsSide() {
        val bleed = call("foreground", tile, 108, true) as BufferedImage
        // 72 of 108: 18 transparent pixels on each side, the tile from 18 to 89.
        assertEquals(0, bleed.getRGB(17, 54) ushr 24)
        assertEquals(0xff, bleed.getRGB(18, 54) ushr 24)
        assertEquals(0xff, bleed.getRGB(89, 54) ushr 24)
        assertEquals(0, bleed.getRGB(90, 54) ushr 24)
        val safe = call("foreground", logo, 108, false) as BufferedImage
        assertEquals(0, safe.getRGB(20, 20) ushr 24)
    }

    @Test
    fun theAdaptiveIconIsWrittenAsResources() {
        val dir = Files.createTempDirectory("tenant-res").toFile()
        val icon = File(dir, "icon.png").also { ImageIO.write(tile, "png", it) }
        val res = File(dir, "res")
        call("write", icon, "#000000", res)
        val xml = File(res, "mipmap-anydpi/odeon_launcher.xml").readText()
        assertTrue(xml.contains("<adaptive-icon"))
        assertTrue(xml.contains("@mipmap/odeon_launcher_foreground"))
        assertTrue(File(res, "values/odeon_launcher.xml").readText().contains(">#7A1F2B<"))
        assertEquals(432, ImageIO.read(File(res, "mipmap-xxxhdpi/odeon_launcher_foreground.png")).width)
        assertEquals(108, ImageIO.read(File(res, "mipmap-mdpi/odeon_launcher_foreground.png")).width)
        // No legacy icon beside it.
        assertFalse(File(res, "mipmap-mdpi/odeon_launcher.png").exists())
    }
}
