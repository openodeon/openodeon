package com.openodeon.app.blocks

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * One piece of a block that lists many items: its heading, its filters, a row, a line of cards.
 * A screen's list takes each as an item of its own, so only the rows in sight are composed; a
 * block drawn alone puts them one under the other ([BlockParts]). A part always draws something:
 * what a block leaves out (no heading, no filter to offer) is no part.
 *
 * [key] names the part within its block and stays the same while the part shows the same thing.
 * [type] is the same for parts that are composed alike (two rows), so one that scrolls away is
 * used again for the next. [gap] is the space above it, under the part before; the first has none.
 */
class BlockPart(val key: String, val type: String, val gap: Dp = 0.dp, val content: @Composable () -> Unit)

/** The parts of a block one under the other, as a screen's list draws them. */
@Composable
fun BlockParts(parts: List<BlockPart>) {
    Column {
        parts.forEachIndexed { i, part ->
            key(part.key) { Box(Modifier.padding(top = if (i == 0) 0.dp else part.gap)) { part.content() } }
        }
    }
}
