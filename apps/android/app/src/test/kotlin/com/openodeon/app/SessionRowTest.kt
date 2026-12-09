package com.openodeon.app

import android.app.Application
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.text.TextLayoutResult
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.blocks.BlockEnv
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.SessionRow
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.generated.Moment
import com.openodeon.generated.PublicationStatus
import com.openodeon.generated.SessionUpsert
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class, qualifiers = "en-w411dp-h900dp")
class SessionRowTest {
    @get:Rule val compose = createComposeRule()

    @Test
    fun aRowWithItsDayShowsTheWholeDay() {
        val env = BlockEnv(
            content = SchemaFixtures.content(),
            lookups = SchemaFixtures.lookups(),
            event = SchemaFixtures.event,
            zone = java.time.ZoneId.of("Europe/Paris"),
            moment = Moment.During,
            now = { SchemaFixtures.now },
            live = false,
            loadImages = false,
            drawMaps = false,
        )
        // A day of the widest kind: a two-digit date, as a participant's screen lists them.
        val session = SessionUpsert(
            id = "s",
            title = "Evening set",
            startsAt = "2026-09-30T16:00:00Z",
            endsAt = "2026-09-30T17:30:00Z",
            position = 0,
            status = PublicationStatus.Published,
            schemaVersion = 1,
            updatedAt = "2026-01-01T00:00:00Z",
        )
        compose.setContent {
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                CompositionLocalProvider(LocalBlockEnv provides env) { SessionRow(session, open = null, showDay = true) }
            }
        }
        val layouts = mutableListOf<TextLayoutResult>()
        val node = compose.onNodeWithText("Wed, Sep 30").fetchSemanticsNode()
        node.config[SemanticsActions.GetTextLayoutResult].action!!.invoke(layouts)
        // Laid out on one line, as wide as the whole label.
        val day = layouts.single()
        assertTrue(day.multiParagraph.intrinsics.maxIntrinsicWidth <= day.size.width)
    }
}
