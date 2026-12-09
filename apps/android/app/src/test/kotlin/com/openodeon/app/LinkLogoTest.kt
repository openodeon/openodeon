package com.openodeon.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import com.openodeon.app.blocks.LinkLogos

/** Link logos, the same cases as `packages/schema/test/link-logo.test.ts`. */
class LinkLogoTest {
    @Test
    fun `names a web address's logo by its service's domain, else by its own host`() {
        val cases = listOf(
            "https://www.instagram.com/lesetoiles" to "instagram.com",
            "https://youtu.be/dQw4w9WgXcQ" to "youtube.com",
            "https://music.youtube.com/channel/x" to "music.youtube.com",
            "https://open.spotify.com/artist/1" to "spotify.com",
            "https://lesetoiles.bandcamp.com/album/nuit" to "bandcamp.com",
            "https://m.facebook.com/lesetoiles" to "facebook.com",
            "https://twitter.com/lesetoiles" to "x.com",
            "https://t.me/lesetoiles" to "telegram.org",
            "HTTPS://WWW.Brasserie.Example/menu?x=1" to "brasserie.example",
            "http://shop.brasserie.example" to "shop.brasserie.example",
            // Not a public web address: no logo.
            "mailto:hi@example.org" to null,
            "tel:+33123456789" to null,
            "https://localhost:3000/x" to null,
            "https://192.168.1.10/x" to null,
            "https://[::1]/x" to null,
            "notspotify.community" to null,
            "" to null,
        )
        for ((url, domain) in cases) assertEquals(url, domain, LinkLogos.domain(url))
        // A host that only ends like a service's is its own site.
        assertEquals("notspotify.com", LinkLogos.domain("https://notspotify.com/x"))
    }

    @Test
    fun `addresses a logo at logo dev with the install's key, and nothing without it`() {
        assertEquals(
            "https://img.logo.dev/youtube.com?token=pk_test12345678&size=64&format=png&theme=light&fallback=404",
            LinkLogos.url("pk_test12345678", "https://youtu.be/x", dark = false),
        )
        assertEquals(
            "https://img.logo.dev/brasserie.example?token=pk_test12345678&size=64&format=png&theme=dark&fallback=404",
            LinkLogos.url("pk_test12345678", "https://brasserie.example", dark = true),
        )
        assertNull(LinkLogos.url(null, "https://youtu.be/x", dark = false))
        assertNull(LinkLogos.url("", "https://youtu.be/x", dark = false))
        assertNull(LinkLogos.url("pk_test12345678", "mailto:hi@example.org", dark = false))
    }
}
