package com.openodeon.app.golden

import android.app.Application
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import com.openodeon.app.theme.OpenodeonTheme
import com.openodeon.app.ui.LaunchScreen
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The launch screen: a wide launch image inside the centred square of 136 dp, on the launch
 * background. `scripts/test.sh --record` writes src/test/snapshots/launch/.
 */
@RunWith(org.robolectric.RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], application = Application::class)
class LaunchGoldenTest {
    @get:Rule val compose = createComposeRule()

    @Test
    fun theLaunchImageSitsInACentredSquareOnTheBackground() {
        compose.setContent {
            OpenodeonTheme(theme = null, animatorScale = 0f) {
                LaunchScreen(Color(0xFF146EB4), Modifier.testTag("golden")) {
                    // A picture twice as wide as it is high, fitted into the square.
                    Canvas(Modifier.fillMaxWidth().aspectRatio(2f)) {
                        drawRoundRect(Color.White, cornerRadius = CornerRadius(size.height / 5))
                        drawCircle(Color(0xFF146EB4), radius = size.height * 0.35f)
                    }
                }
            }
        }
        compose.waitForIdle()
        compose.onNodeWithTag("golden").captureRoboImage("src/test/snapshots/launch/image-on-background.png", roborazziOptions = goldenOptions)
    }
}
