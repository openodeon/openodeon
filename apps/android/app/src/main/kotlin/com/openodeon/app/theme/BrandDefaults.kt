package com.openodeon.app.theme

import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.material3.ButtonColors
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CheckboxColors
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.TextFieldColors
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

/**
 * Colours for the Material components that draw `colorScheme.primary` as a foreground on the
 * background or a surface by default: with the brand's foreground ([BrandColors]) in its place.
 * Every such component the app draws takes them.
 */
object BrandDefaults {
    /** A text button's label in the primary's text foreground. */
    @Composable
    fun textButtonColors(): ButtonColors = ButtonDefaults.textButtonColors(contentColor = LocalBrand.current.primaryText)

    /** A progress indicator, a mark alone. */
    val progress: Color
        @Composable get() = LocalBrand.current.primaryIcon

    /** A dialog's icon, which Material draws in the secondary (accent) colour. */
    val dialogIcon: Color
        @Composable get() = LocalBrand.current.accentIcon

    /** A checked box drawn in the primary's icon foreground, its check in what reads on that. */
    @Composable
    fun checkboxColors(): CheckboxColors {
        val mark = LocalBrand.current.primaryIcon
        return CheckboxDefaults.colors(checkedColor = mark, checkmarkColor = onForeground(mark))
    }
}

/**
 * These text field colours with the focused label, the cursor, the selection and a focused
 * indicator drawn in the primary's text foreground. An indicator hidden (transparent) stays hidden.
 */
@Composable
fun TextFieldColors.branded(): TextFieldColors {
    val c = LocalBrand.current.primaryText
    return copy(
        focusedLabelColor = c,
        cursorColor = c,
        focusedIndicatorColor = if (focusedIndicatorColor == Color.Transparent) focusedIndicatorColor else c,
        textSelectionColors = TextSelectionColors(handleColor = c, backgroundColor = c.copy(alpha = 0.4f)),
    )
}
