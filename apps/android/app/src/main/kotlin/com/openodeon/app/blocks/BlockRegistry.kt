package com.openodeon.app.blocks

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import com.openodeon.app.content.Editions
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.openodeon.app.theme.LocalSpacing
import com.openodeon.generated.ActivitiesBlock
import com.openodeon.generated.Block
import com.openodeon.generated.ButtonBlock
import com.openodeon.generated.CardsBlock
import com.openodeon.generated.CollectionBlock
import com.openodeon.generated.CountdownBlock
import com.openodeon.generated.FaqBlock
import com.openodeon.generated.FormBlock
import com.openodeon.generated.HeroBlock
import com.openodeon.generated.ImageBlock
import com.openodeon.generated.LineupBlock
import com.openodeon.generated.LinkListBlock
import com.openodeon.generated.MapBlock
import com.openodeon.app.map.MapBlockView
import com.openodeon.generated.Moment
import com.openodeon.generated.NewsBlock
import com.openodeon.generated.PlacesBlock
import com.openodeon.generated.PromoBlock
import com.openodeon.generated.RichTextBlock
import com.openodeon.generated.ScheduleBlock
import com.openodeon.generated.SponsorsBlock
import com.openodeon.generated.TicketsBlock
import com.openodeon.generated.VideoBlock

/**
 * `type@major` to the composable that renders it, one per type of the app surface (the generated
 * `Capabilities`, which a test compares). Decoding is lenient per block (the generated
 * `LenientBlockListSerializer`): a block of an unknown type, or one whose props do not decode,
 * is skipped and the others render. A block whose `moments` leave out the current moment renders
 * nothing, and so does a type a `block:` kill switch names. A block whose query names another
 * edition is rendered in it ([InEdition]).
 */
object BlockRegistry {
    val views: Map<String, @Composable (Block) -> Unit> = mapOf(
        HeroBlock.TYPE to { b -> HeroBlockView(b as HeroBlock) },
        RichTextBlock.TYPE to { b -> RichTextBlockView(b as RichTextBlock) },
        ImageBlock.TYPE to { b -> ImageBlockView(b as ImageBlock) },
        VideoBlock.TYPE to { b -> VideoBlockView(b as VideoBlock) },
        ButtonBlock.TYPE to { b -> ButtonBlockView(b as ButtonBlock) },
        LinkListBlock.TYPE to { b -> LinkListBlockView(b as LinkListBlock) },
        CardsBlock.TYPE to { b -> CardsBlockView(b as CardsBlock) },
        CountdownBlock.TYPE to { b -> CountdownBlockView(b as CountdownBlock) },
        LineupBlock.TYPE to { b -> LineupBlockView(b as LineupBlock) },
        ActivitiesBlock.TYPE to { b -> ActivitiesBlockView(b as ActivitiesBlock) },
        ScheduleBlock.TYPE to { b -> ScheduleBlockView(b as ScheduleBlock) },
        PlacesBlock.TYPE to { b -> PlacesBlockView(b as PlacesBlock) },
        MapBlock.TYPE to { b -> MapBlockView(b as MapBlock) },
        NewsBlock.TYPE to { b -> NewsBlockView(b as NewsBlock) },
        FaqBlock.TYPE to { b -> FaqBlockView(b as FaqBlock) },
        SponsorsBlock.TYPE to { b -> SponsorsBlockView(b as SponsorsBlock) },
        TicketsBlock.TYPE to { b -> TicketsBlockView(b as TicketsBlock) },
        CollectionBlock.TYPE to { b -> CollectionBlockView(b as CollectionBlock) },
        FormBlock.TYPE to { b -> FormBlockView(b as FormBlock) },
        PromoBlock.TYPE to { b -> PromoBlockView(b as PromoBlock) },
    )

    @Composable
    fun Render(block: Block) {
        val env = LocalBlockEnv.current
        if (!shows(block, env.moment) || env.killSwitches.isBlockOff(block.type)) return
        InEdition(block) { views[block.type]?.invoke(block) }
    }

    /**
     * [content] in the edition [block]'s query names: the snapshot's, or another the snapshot
     * lists, whose items, zone and festival days the block then reads. Nothing for an edition the
     * snapshot does not list.
     */
    @Composable
    fun InEdition(block: Block, content: @Composable () -> Unit) {
        val env = LocalBlockEnv.current
        val scoped = env.inEdition(Editions.of(block, (env.shown ?: env).event?.editionId)) ?: return
        if (scoped === env) content() else CompositionLocalProvider(LocalBlockEnv provides scoped, content = content)
    }

    /** `moments` absent or empty: always; otherwise only in the moments it lists. */
    fun shows(block: Block, moment: Moment): Boolean {
        val moments = momentsOf(block)
        return moments.isNullOrEmpty() || moment in moments
    }

    fun momentsOf(block: Block): List<Moment>? = when (block) {
        is HeroBlock -> block.moments
        is RichTextBlock -> block.moments
        is ImageBlock -> block.moments
        is VideoBlock -> block.moments
        is ButtonBlock -> block.moments
        is LinkListBlock -> block.moments
        is CardsBlock -> block.moments
        is CountdownBlock -> block.moments
        is LineupBlock -> block.moments
        is ActivitiesBlock -> block.moments
        is ScheduleBlock -> block.moments
        is PlacesBlock -> block.moments
        is MapBlock -> block.moments
        is NewsBlock -> block.moments
        is FaqBlock -> block.moments
        is SponsorsBlock -> block.moments
        is TicketsBlock -> block.moments
        is CollectionBlock -> block.moments
        is FormBlock -> block.moments
        is PromoBlock -> block.moments
        else -> null
    }

    /**
     * The block at [index] of [blocks] under the one before it: the block gap above it, the smaller
     * item gap between two buttons, which read as one group, and [first] above the first. A block
     * that renders nothing (a query without results) takes no space, its gap included.
     */
    @Composable
    fun Spaced(blocks: List<Block>, index: Int, first: Dp = 0.dp) {
        val gap = gap(blocks, index, first)
        Box(
            Modifier.layout { measurable, constraints ->
                val placeable = measurable.measure(constraints)
                val above = if (placeable.height > 0) gap.roundToPx() else 0
                layout(placeable.width, placeable.height + above) { placeable.place(0, above) }
            },
        ) { Render(blocks[index]) }
    }

    /** The space above the block at [index] of [blocks] when it draws anything ([Spaced]). */
    @Composable
    fun gap(blocks: List<Block>, index: Int, first: Dp = 0.dp): Dp {
        val spacing = LocalSpacing.current
        return when {
            index == 0 -> first
            isButton(blocks[index - 1]) && isButton(blocks[index]) -> spacing.item
            else -> spacing.blockGap
        }
    }

    /**
     * Whether a screen's list takes [block] part by part ([parts]): a block that lists many items,
     * in the snapshot's edition, and not switched off. Any other is one item of the list ([Spaced]).
     */
    fun splits(block: Block, env: BlockEnv): Boolean =
        (block is LineupBlock || block is ActivitiesBlock) &&
            !env.killSwitches.isBlockOff(block.type) &&
            env.inEdition(Editions.of(block, (env.shown ?: env).event?.editionId)) === env

    /**
     * The parts of a block that [splits], for a list [width] wide: its heading, its filters and
     * each of its rows, which the list composes only while in sight. Empty when it shows nothing.
     */
    @Composable
    fun parts(block: Block, width: Dp): List<BlockPart> = when (block) {
        is LineupBlock -> lineupParts(block, width)
        is ActivitiesBlock -> activitiesParts(block, width)
        else -> null
    }.orEmpty()

    /** A block that is only buttons: `button@1`, and `linkList@1` as buttons without a heading. */
    private fun isButton(block: Block): Boolean =
        block is ButtonBlock || (block is LinkListBlock && block.variant == "buttons" && block.props.heading.isNullOrBlank())

    /**
     * The blocks of a list that show at the environment's moment, that this build renders, and
     * whose query names no edition the snapshot does not list.
     */
    fun visible(blocks: List<Block>, env: BlockEnv): List<Block> =
        blocks.filter { it.type in views && shows(it, env.moment) && env.inEdition(Editions.of(it, (env.shown ?: env).event?.editionId)) != null }
}
