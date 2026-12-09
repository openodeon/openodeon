package com.openodeon.scan

import android.Manifest
import android.app.Application
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.delay
import com.openodeon.core.ScanEngine
import com.openodeon.scan.camera.CameraScanner
import com.openodeon.scan.ui.CameraAccess
import com.openodeon.scan.ui.DeviceScreen
import com.openodeon.scan.ui.FailedScreen
import com.openodeon.scan.ui.Formats
import com.openodeon.scan.ui.LinkWhilePairedDialog
import com.openodeon.scan.ui.ListsScreen
import com.openodeon.scan.ui.PairingActions
import com.openodeon.scan.ui.PairingScreen
import com.openodeon.scan.ui.ScanTheme
import com.openodeon.scan.ui.ScannerActions
import com.openodeon.scan.ui.ScannerScreen
import com.openodeon.scan.ui.SearchScreen
import com.openodeon.scan.ui.elementIds
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors

/**
 * The process: one [ScanController] over the check-in store (`noBackupFilesDir/scan/checkin.sqlite`,
 * a file of its own) and the token sealed beside it, and the network callback that syncs when the
 * connection comes back.
 */
class ScanApplication : Application() {
    lateinit var controller: ScanController
        private set

    override fun onCreate() {
        super.onCreate()
        val dir = File(noBackupFilesDir, "scan").apply { mkdirs() }
        controller = ScanController(
            openEngine = { ScanEngine.open(File(dir, "checkin.sqlite").path).also { e -> e.recovery()?.let { Log.w(TAG, "store rebuilt: $it") } } },
            transport = OkHttpScanTransport(OkHttpScanTransport.client()),
            tokens = KeystoreTokenStore(File(dir, "token")),
            scope = MainScope(),
            engineDispatcher = Executors.newSingleThreadExecutor { Thread(it, "scan-engine") }.asCoroutineDispatcher(),
            platform = "android ${Build.VERSION.RELEASE}",
            appVersion = BuildConfig.VERSION_NAME,
            locale = { Locale.getDefault().language.ifEmpty { null } },
        )
        controller.start()
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = controller.networkAvailable()
        })
    }

    companion object {
        const val TAG = "OdeonScan"
    }
}

class ScanActivity : ComponentActivity() {
    private val controller get() = (application as ScanApplication).controller

    override fun onCreate(savedInstanceState: Bundle?) {
        // Light icons on the dark screens, whatever the system's theme.
        enableEdgeToEdge(SystemBarStyle.dark(android.graphics.Color.TRANSPARENT), SystemBarStyle.dark(android.graphics.Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        val feedback = FeedbackPlayer(this)
        setContent {
            ScanTheme {
                Surface(Modifier.fillMaxSize().elementIds(), color = MaterialTheme.colorScheme.background) {
                    ScanApp(controller, feedback)
                }
            }
        }
        // A new configuration or a restored process starts with the same intent: its link is not used twice.
        if (savedInstanceState == null) {
            link(intent)
            injected(intent)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        link(intent)
        injected(intent)
    }

    /**
     * An invite link's button opened the app: `openodeon-scan://pair?link=<the link, percent-encoded>`.
     * The controller pairs with it or says why not. The recent apps list starts the Activity with
     * the intent that first opened it, which is no new tap on the link.
     */
    private fun link(intent: Intent?) {
        if (intent?.action != Intent.ACTION_VIEW) return
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        val data = intent.data ?: return
        if (data.scheme != "openodeon-scan" || data.host != "pair") return
        intent.dataString?.let(controller::openLink)
    }

    /**
     * Debug builds only: a code handed in as if the camera read it, so the emulator and a Maestro
     * flow drive scanning and pairing: `adb shell am start -n com.openodeon.scan/.ScanActivity --es scan '<text>'`.
     */
    private fun injected(intent: Intent?) {
        if (!BuildConfig.DEBUG) return
        intent?.getStringExtra("scan")?.let(controller::onCode)
    }

    override fun onStart() {
        super.onStart()
        controller.foreground()
    }

    override fun onStop() {
        super.onStop()
        controller.background()
    }
}

@Composable
private fun ScanApp(controller: ScanController, feedback: FeedbackPlayer) {
    val state by controller.state.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val formats = remember { Formats() }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            now = System.currentTimeMillis()
            delay(1_000)
        }
    }
    LaunchedEffect(state.result?.id) { state.result?.let { feedback.play(it.feedback) } }

    fun granted() = ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
    var camera by remember { mutableStateOf(if (granted()) CameraAccess.Granted else CameraAccess.Unknown) }
    var pairingCamera by rememberSaveable { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        camera = if (ok) CameraAccess.Granted else CameraAccess.Denied
        // Asked from the pairing screen's button: show the viewfinder at once.
        if (ok && state.phase == Phase.Pairing) pairingCamera = true
    }
    val openSettings = {
        context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null)))
    }

    BackHandler(enabled = state.phase == Phase.Paired && state.screen != Screen.Lists) { controller.back() }

    Box(Modifier.fillMaxSize().safeDrawingPadding()) {
        when (state.phase) {
            Phase.Opening -> CircularProgressIndicator(Modifier.align(Alignment.Center))
            Phase.Failed -> FailedScreen(controller::retryOpen)
            Phase.Pairing -> PairingScreen(
                pairing = state.pairing,
                camera = camera,
                cameraOn = pairingCamera,
                actions = PairingActions(
                    onPair = controller::pair,
                    onCamera = { if (granted()) { camera = CameraAccess.Granted; pairingCamera = true } else ask.launch(Manifest.permission.CAMERA) },
                    onSettings = openSettings,
                    onClipboard = {
                        context.getSystemService(ClipboardManager::class.java)?.primaryClip?.takeIf { it.itemCount > 0 }
                            ?.getItemAt(0)?.coerceToText(context)?.toString()
                    },
                ),
                viewfinder = { m -> CameraScanner(onCode = controller::onCode, torch = false, modifier = m) },
            )
            Phase.Paired -> when (state.screen) {
                Screen.Lists -> ListsScreen(state, now, formats, controller::openList, controller::syncNow, controller::openDevice)
                Screen.Scanner -> {
                    LaunchedEffect(Unit) { if (!granted()) ask.launch(Manifest.permission.CAMERA) }
                    var torchAvailable by remember { mutableStateOf(true) }
                    ScannerScreen(
                        state, now, formats,
                        ScannerActions(
                            onBack = { controller.back() },
                            onSync = controller::syncNow,
                            onDevice = controller::openDevice,
                            onTorch = controller::setTorch,
                            onOffline = controller::setOffline,
                            onUndoLast = controller::undoLast,
                            onUndo = controller::undo,
                            onSearch = controller::openSearch,
                            onDismiss = controller::dismissResult,
                            onNotice = controller::dismissNotice,
                        ),
                        torchAvailable = torchAvailable,
                    ) { m ->
                        if (camera == CameraAccess.Granted) {
                            CameraScanner(onCode = controller::onCode, torch = state.torch, modifier = m, onTorchAvailable = { torchAvailable = it })
                        } else {
                            Box(m.background(Color.Black), contentAlignment = Alignment.Center) {
                                Button(onClick = { if (camera == CameraAccess.Denied) openSettings() else ask.launch(Manifest.permission.CAMERA) }, modifier = Modifier.padding(24.dp)) {
                                    Text(stringResource(if (camera == CameraAccess.Denied) R.string.app_scan_camera_settings else R.string.app_scan_camera_allow))
                                }
                            }
                        }
                    }
                }
                Screen.Search -> SearchScreen(state, formats, { controller.back() }, controller::search, controller::checkIn)
                Screen.Device -> DeviceScreen(state, formats, BuildConfig.VERSION_NAME, { controller.back() }, controller::unpair)
            }
        }
    }
    if (state.linkWhilePaired) LinkWhilePairedDialog(controller::dismissLinkWhilePaired)
}
