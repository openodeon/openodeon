package com.openodeon.app.ui

import android.annotation.SuppressLint
import android.content.Context
import android.content.MutableContextWrapper
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebStorage
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ModalBottomSheetProperties
import androidx.compose.material3.SheetValue
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.input.pointer.pointerInput
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStoreOwner
import java.io.ByteArrayInputStream
import kotlin.math.roundToInt
import com.openodeon.app.forms.FormAddress
import com.openodeon.app.forms.FormLoad
import com.openodeon.app.forms.FormPhase
import com.openodeon.app.forms.FormRequest
import android.view.MotionEvent
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.SearchOff
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.launch
import com.openodeon.app.R
import com.openodeon.app.blocks.EmptyState
import com.openodeon.app.blocks.LocalBlockEnv
import com.openodeon.app.blocks.rememberItems
import com.openodeon.app.content.ItemTypes
import com.openodeon.app.forms.FormNavigation
import com.openodeon.app.forms.FormPages
import com.openodeon.app.navigation.Destination
import com.openodeon.app.theme.BrandDefaults
import com.openodeon.app.theme.LocalIsDark
import com.openodeon.app.theme.LocalRadii
import com.openodeon.generated.FormBlock

/**
 * The form [id] of a `form` link or a `form@1` block: its page on the event's website, in a web
 * view, in a modal bottom sheet over the screen it was opened from. [entry] is the sheet's stack
 * entry ([com.openodeon.app.navigation.Navigator.entry]).
 *
 * - The sheet is as tall as the screen under the status bar and ends above the keyboard, so the
 *   page is as tall as what shows and scrolls the control being typed in into view.
 * - At the top, a bar as the iOS app's: the handle and Close, without a title. The page under it
 *   is the website's: the fields, the steps, the mistakes, the sending and the thanks, which stay
 *   until the person closes the sheet.
 * - The handle, a drag down from the bar, a tap outside, the close button and Back ask to close
 *   it. The page is then asked whether the person changed anything ([FormWeb.dirty]): if so the
 *   app asks before the answers are lost ([DiscardQuestion]), else the sheet closes at once. A
 *   drag on the page scrolls the page.
 * - The web view outlives the Activity when the configuration changes (dark mode, the font size,
 *   a window resized): it is put back as it was, the answers and the step with it
 *   ([FormWebViews]). When the system took the process, the sheet comes back with the stack and
 *   loads the page again, empty: what the page parks of the answers is in the web view's
 *   `sessionStorage`, which ends with the process.
 * - The page keeps the ground it opened on: a theme that changes under an open form does not
 *   load it again.
 * - A form that is not in the feed any more, or switched off, shows "not found" in its place.
 *
 * [onClosed] pops the sheet's route.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FormSheet(id: String, entry: Int, onClosed: () -> Unit) {
    val env = LocalBlockEnv.current
    val webs = rememberFormWebViews()
    val scope = rememberCoroutineScope()
    var asking by remember { mutableStateOf(false) }
    // Set once the sheet may go: the sheet's own ways out ask first.
    var leaving by remember { mutableStateOf(false) }
    val density = LocalDensity.current
    lateinit var sheetState: SheetState
    val close: () -> Unit = {
        leaving = true
        asking = false
        scope.launch { sheetState.hide() }.invokeOnCompletion {
            webs.close(entry)
            onClosed()
        }
    }
    val askToClose: () -> Unit = {
        val web = webs.peek(entry)
        if (web == null) close() else web.dirty { dirty -> if (dirty) asking = true else close() }
    }
    val ask by rememberUpdatedState(askToClose)
    // The sheet left the stack, whichever way: its web view goes. Not when the Activity is made
    // again, and not when the system took it (the sheet comes back with the Activity).
    val activity = LocalActivity.current
    DisposableEffect(entry) {
        onDispose { if (activity?.isChangingConfigurations != true && activity?.isDestroyed != true) webs.close(entry) }
    }
    // Not saved: a sheet composed again (the Activity recreated, the process back) opens from the
    // bottom as when it was first shown.
    sheetState = remember(density) {
        SheetState(
            skipPartiallyExpanded = true,
            positionalThreshold = { with(density) { 56.dp.toPx() } },
            velocityThreshold = { with(density) { 125.dp.toPx() } },
            // A drag down and a tap outside come here before the sheet hides.
            confirmValueChange = { to ->
                if (to != SheetValue.Hidden || leaving) {
                    true
                } else {
                    ask()
                    false
                }
            },
        )
    }
    ModalBottomSheet(
        onDismissRequest = {
            webs.close(entry)
            onClosed()
        },
        sheetState = sheetState,
        dragHandle = { SheetHandle() },
        // Under the status bar, so a full sheet still reads as a sheet over the screen.
        modifier = Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(top = 8.dp).elementIds(),
        // The keyboard is part of these: the page ends above it.
        contentWindowInsets = { WindowInsets.safeDrawing.only(WindowInsetsSides.Bottom + WindowInsetsSides.Horizontal) },
        // Back is the sheet's content's, which asks first.
        properties = ModalBottomSheetProperties(shouldDismissOnBackPress = false),
    ) {
        BackHandler(onBack = askToClose)
        val items = rememberItems("forms", listOf(id), ItemTypes.forms)
        val form = items?.firstOrNull()?.takeUnless { env.killSwitches.isBlockOff(FormBlock.TYPE) }
        val dark = LocalIsDark.current
        // The page's address when the sheet opened, kept with the sheet.
        val opened = rememberSaveable(form?.key, env.formsUrl) {
            form?.let { f -> env.formsUrl?.let { FormAddress.page(it, f.key, dark) } }.orEmpty()
        }
        val rules = remember(opened) { FormPages.of(opened) }
        Column(Modifier.fillMaxSize().testTag("form.sheet")) {
            SheetHeader(askToClose)
            when {
                items == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator(color = BrandDefaults.progress) }
                form == null || rules == null -> EmptyState(Icons.Rounded.SearchOff, stringResource(R.string.app_not_found), null, Modifier.padding(top = 16.dp))
                // The page draws on the theme's ground, as a screen of the app does.
                else -> FormPage(webs.of(entry, rules), MaterialTheme.colorScheme.background, env.onOpen)
            }
        }
    }
    if (asking) DiscardQuestion(onDiscard = close, onKeep = { asking = false })
}

/** The sheet's handle, close to the sheet's edge and to the bar under it. */
@Composable
private fun SheetHandle() {
    Box(
        Modifier.padding(top = 8.dp).size(width = 32.dp, height = 4.dp)
            .background(MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f), CircleShape),
    )
}

/**
 * The sheet's bar, as the iOS app's: a text button "Close" at the start in the theme's primary
 * colour, and a hairline between the bar and the page.
 */
@Composable
private fun SheetHeader(onClose: () -> Unit) {
    Column {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onClose, modifier = Modifier.heightIn(min = 48.dp).testTag("form.close"), colors = BrandDefaults.textButtonColors()) {
                Text(stringResource(R.string.app_form_close), style = MaterialTheme.typography.bodyLarge)
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}

/**
 * The page of [web] on [ground] until the page has drawn, so a dark sheet never flashes white. A
 * progress ring shows until the page is there. A page that does not load gives way to a message
 * ("not found" when the site knows no such form, else the app's error) and "Try again", which
 * loads the form's page again; the page puts back what it had parked of the answers. While the
 * ring or the message shows, the web view under it takes no touch and is not read by TalkBack.
 * A link out of the form goes to [onLeave].
 */
@Composable
private fun FormPage(web: FormWeb, ground: Color, onLeave: (Destination) -> Unit) {
    web.onLeave = onLeave
    val activity = LocalActivity.current
    val textZoom = FormWeb.textZoom(LocalDensity.current.fontScale)
    val phase = web.phase
    Box(Modifier.fillMaxSize().background(ground)) {
        // A web view whose renderer died is of no more use: "Try again" makes another.
        key(web, web.generation) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { context -> web.view(context) },
                update = {
                    it.setBackgroundColor(ground.toArgb())
                    it.settings.textZoom = textZoom
                    it.importantForAccessibility =
                        if (phase == FormPhase.Shown) View.IMPORTANT_FOR_ACCESSIBILITY_AUTO else View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
                },
                // The Activity made again for a new configuration: the web view waits for the next one.
                onRelease = { web.release(it, keep = activity?.isChangingConfigurations == true) },
            )
        }
        when (phase) {
            FormPhase.Shown -> {}
            FormPhase.Loading -> Box(Modifier.fillMaxSize().background(ground).pointerInput(Unit) {}, contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = BrandDefaults.progress)
            }
            is FormPhase.Failed -> Column(
                Modifier.fillMaxSize().background(ground).pointerInput(Unit) {}.padding(top = 16.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (phase.missing) {
                    EmptyState(Icons.Rounded.SearchOff, stringResource(R.string.app_not_found), null)
                } else {
                    EmptyState(Icons.Rounded.CloudOff, stringResource(R.string.app_error_generic), null)
                }
                Button(
                    onClick = { web.retry() },
                    shape = LocalRadii.current.pill,
                    modifier = Modifier.heightIn(min = 52.dp).testTag("form.retry"),
                ) { Text(stringResource(R.string.app_retry), style = MaterialTheme.typography.labelLarge) }
            }
        }
    }
}

/**
 * The web views of the open form sheets, by the sheet's stack entry. It lives with the Activity's
 * view models, so through the Activity being made again for a new configuration; when the
 * Activity ends for good, what is left is destroyed.
 */
class FormWebViews : ViewModel() {
    private val held = mutableMapOf<Int, FormWeb>()

    /** The web view of the sheet [entry], which shows the page of [rules]; made when the sheet has none. */
    fun of(entry: Int, rules: FormPages): FormWeb =
        held[entry]?.takeIf { it.page == rules.page } ?: FormWeb(rules).also { held.put(entry, it)?.destroy() }

    fun peek(entry: Int): FormWeb? = held[entry]

    /** The sheet [entry] closed: its web view goes, and what the page left in the app's web storage with it. */
    fun close(entry: Int) {
        held.remove(entry)?.destroy(forget = true)
    }

    override fun onCleared() {
        held.values.forEach { it.destroy() }
        held.clear()
    }
}

/** The Activity's [FormWebViews]; without an Activity that keeps view models (a preview), one for this composition. */
@Composable
private fun rememberFormWebViews(): FormWebViews {
    val owner = LocalActivity.current as? ViewModelStoreOwner
    return remember(owner) { owner?.let { ViewModelProvider(it)[FormWebViews::class.java] } ?: FormWebViews() }
}

/**
 * One form's page and its web view. The web view's context is a wrapper whose Activity is
 * replaced when the web view is put into the next one ([view]), so it never holds on to an
 * Activity that ended.
 */
class FormWeb(rules: FormPages) {
    private val main = Handler(Looper.getMainLooper())

    /** Where the page stands, for the sheet to draw. */
    var phase by mutableStateOf<FormPhase>(FormPhase.Loading)
        private set

    /** Goes up when the web view is replaced by a new one. */
    var generation by mutableIntStateOf(0)
        private set

    /** The web view asks what it may load off the main thread: the phase reaches Compose on it. */
    private val load = FormLoad(rules) { to -> if (Looper.myLooper() == main.looper) phase = to else main.post { phase = to } }

    val page: String get() = load.page

    /** Where a link out of the form goes. */
    var onLeave: (Destination) -> Unit = {}

    private var context: MutableContextWrapper? = null
    private var web: WebView? = null
    private var gone = false

    /** The web view in [context]: the one there is, taken out of where it was, or a new one that loads the page. */
    fun view(context: Context): WebView {
        web?.let { held ->
            this.context?.baseContext = context
            (held.parent as? ViewGroup)?.removeView(held)
            return held
        }
        val wrapper = MutableContextWrapper(context)
        val client = FormWebClient(load, onLeave = { onLeave(it) }, onGone = { gone = true })
        return formWebView(wrapper, client).also {
            this.context = wrapper
            web = it
            load.begin()
            it.loadUrl(page)
        }
    }

    /** "Try again": the page again in the same web view, or in a new one when its renderer died. */
    fun retry() {
        load.begin()
        if (gone) {
            gone = false
            destroy()
            generation++
        } else {
            web?.loadUrl(page)
        }
    }

    /**
     * Whether the person changed anything in the form, as the page says it: it marks an element
     * with `data-odeon-form-dirty` from the first change until the form is sent or closed. The
     * page is only read, by this fixed expression; it has no bridge to the app. No page shown, or
     * no answer: nothing to lose.
     */
    fun dirty(answer: (Boolean) -> Unit) {
        val web = web
        if (web == null || gone || phase != FormPhase.Shown) return answer(false)
        web.evaluateJavascript(DIRTY) { answer(it == "true") }
    }

    /**
     * The sheet let go of [view]. With [keep] (the Activity is made again for a new
     * configuration) the web view waits, out of the Activity that is going, for the next one;
     * else it ends. A web view already replaced is not this one's to end.
     */
    fun release(view: WebView, keep: Boolean) {
        if (view !== web) return
        if (!keep) return destroy()
        (view.parent as? ViewGroup)?.removeView(view)
        context?.let { it.baseContext = it.baseContext.applicationContext }
    }

    /**
     * The web view ends. With [forget], what a page can leave behind in the app's web storage
     * goes too: the HTTP cache, `localStorage` and the like, and any cookie. The app has no other
     * web view (a web link opens in the browser's Custom Tab, which keeps its own).
     */
    fun destroy(forget: Boolean = false) {
        web?.let {
            (it.parent as? ViewGroup)?.removeView(it)
            it.stopLoading()
            if (forget) it.clearCache(true)
            it.destroy()
        }
        web = null
        context = null
        if (forget) {
            WebStorage.getInstance().deleteAllData()
            CookieManager.getInstance().removeAllCookies(null)
        }
    }

    companion object {
        /** True once the visitor changed anything, false again when the form shows it was sent or is closed. */
        const val DIRTY = "document.querySelector(\"[data-odeon-form-dirty]\") !== null"

        /** Scrolls the control that has the focus into view, as far as the page's own scroll margins say. */
        const val FOCUSED_INTO_VIEW = "document.activeElement && document.activeElement.scrollIntoView({ block: \"nearest\" })"

        /** The page's text size for the device's [fontScale], a percentage, kept between 85 and 200 as on iOS. */
        fun textZoom(fontScale: Float): Int = (fontScale * 100).roundToInt().coerceIn(85, 200)
    }
}

/**
 * A web view for one form's page:
 *
 * - scripts on (the proof of work, the steps) and DOM storage on (the page parks what was typed
 *   in `sessionStorage`, which is this web view's own and goes with it);
 * - nothing kept from one form to the next: no cookie is taken (the app's cookie store is this
 *   web view's alone), the HTTP cache is not read, form data is not saved, and closing the sheet
 *   clears what is left ([FormWeb.destroy]);
 * - no bridge to the app, no file or content access, no mixed content, no window of its own (a
 *   link that asks for one is a navigation like any other), no position; Safe Browsing stays on.
 *
 * Where it may go is [client]'s.
 */
@SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
private fun formWebView(context: Context, client: FormWebClient): WebView = WebView(context).apply {
    val web = this
    CookieManager.getInstance().apply {
        setAcceptCookie(false)
        setAcceptThirdPartyCookies(web, false)
    }
    settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        cacheMode = WebSettings.LOAD_NO_CACHE
        @Suppress("DEPRECATION")
        saveFormData = false
        allowFileAccess = false
        allowContentAccess = false
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        javaScriptCanOpenWindowsAutomatically = false
        setSupportMultipleWindows(false)
        setGeolocationEnabled(false)
    }
    webViewClient = client
    // The keyboard came up under a control being typed in: the page scrolls it into view. The web
    // view does that by itself only in the Activity it was made in, so once it has been put into
    // another ([FormWeb.view]) nothing would; the page is asked, once it has taken its new height.
    addOnLayoutChangeListener { view, _, top, _, bottom, _, oldTop, _, oldBottom ->
        if (bottom - top < oldBottom - oldTop && view.hasFocus()) {
            view.postDelayed({ if (view.isAttachedToWindow) web.evaluateJavascript(FormWeb.FOCUSED_INTO_VIEW, null) }, 250)
        }
    }
    // A drag that starts on the page is the page's: it scrolls the page and never moves the sheet.
    setOnTouchListener { view, event ->
        if (event.actionMasked == MotionEvent.ACTION_DOWN) view.parent?.requestDisallowInterceptTouchEvent(true)
        false
    }
}

/**
 * What the web view of a form's page reports, handed to [load], which decides ([FormLoad]): an
 * address that is not the form's is handed to [onLeave] or dropped, never loaded. [onGone] says
 * the renderer died. A certificate the system does not trust ends the load: `onReceivedSslError`
 * is not overridden, and the web view's own answer is to cancel.
 */
internal class FormWebClient(
    private val load: FormLoad,
    private val onLeave: (Destination) -> Unit,
    private val onGone: () -> Unit,
) : WebViewClient() {
    private fun WebResourceRequest.asked() = FormRequest(
        url = url.toString(),
        mainFrame = isForMainFrame,
        redirect = isRedirect,
        gesture = hasGesture(),
        accept = requestHeaders?.entries?.firstOrNull { it.key.equals("Accept", ignoreCase = true) }?.value,
    )

    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
        when (val to = load.navigation(request.asked())) {
            FormNavigation.Stay -> false
            is FormNavigation.Leave -> {
                onLeave(to.destination)
                true
            }
            FormNavigation.Drop -> true
        }

    /** Asked off the main thread for every request. A refused one is answered with nothing. */
    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
        if (load.loads(request.asked())) null else WebResourceResponse("text/plain", "utf-8", 403, "Forbidden", emptyMap(), ByteArrayInputStream(ByteArray(0)))

    override fun onPageCommitVisible(view: WebView, url: String) = load.shown()

    override fun onPageFinished(view: WebView, url: String) = load.shown()

    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) = load.error(request.isForMainFrame)

    override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) =
        load.error(request.isForMainFrame, errorResponse.statusCode)

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        onGone()
        load.gone()
        return true
    }
}

/**
 * The question before a form with answers in it closes: "Discard" closes the sheet, "Keep
 * editing" and a tap outside the question go back to the form.
 */
@Composable
private fun DiscardQuestion(onDiscard: () -> Unit, onKeep: () -> Unit) {
    AlertDialog(
        onDismissRequest = onKeep,
        modifier = Modifier.elementIds(),
        title = { Text(stringResource(R.string.app_form_discardTitle)) },
        text = { Text(stringResource(R.string.app_form_discardBody)) },
        confirmButton = { TextButton(onClick = onDiscard, colors = BrandDefaults.textButtonColors(), modifier = Modifier.testTag("form.discard.confirm")) { Text(stringResource(R.string.app_form_discard)) } },
        dismissButton = { TextButton(onClick = onKeep, colors = BrandDefaults.textButtonColors(), modifier = Modifier.testTag("form.discard.keep")) { Text(stringResource(R.string.app_form_keep)) } },
    )
}
