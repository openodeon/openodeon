package com.openodeon.scan.camera

import android.util.Size
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.camera.view.PreviewView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LocalLifecycleOwner
import zxingcpp.BarcodeReader
import java.util.concurrent.Executors

/**
 * Reads QR codes from camera frames with zxing-cpp, continuously: every frame CameraX hands over
 * (the latest only, so a slow phone skips frames instead of falling behind), at 1280x720, QR codes
 * only. The same text is handed on at most once a second; the engine and the controller decide
 * what a repeat means.
 */
class QrAnalyzer(private val onCode: (String) -> Unit) : ImageAnalysis.Analyzer {
    private val reader = BarcodeReader(BarcodeReader.Options(formats = setOf(BarcodeReader.Format.QR_CODE), tryInvert = false))
    private var last: String? = null
    private var lastAt = 0L

    override fun analyze(image: ImageProxy) {
        try {
            val text = runCatching { reader.read(image) }.getOrNull()?.firstNotNullOfOrNull { it.text?.takeIf(String::isNotEmpty) } ?: return
            val now = System.currentTimeMillis()
            if (text == last && now - lastAt < REPEAT_MS) return
            last = text
            lastAt = now
            onCode(text)
        } finally {
            image.close()
        }
    }

    private companion object {
        const val REPEAT_MS = 1_000L
    }
}

/** The back camera's picture, read for QR codes while it is shown; [torch] lights it. */
@Composable
fun CameraScanner(onCode: (String) -> Unit, torch: Boolean, modifier: Modifier = Modifier, onTorchAvailable: (Boolean) -> Unit = {}) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current
    val currentOnCode by rememberUpdatedState(onCode)
    val previewView = remember { PreviewView(context).apply { scaleType = PreviewView.ScaleType.FILL_CENTER } }
    var camera by remember { mutableStateOf<Camera?>(null) }
    val executor = remember { Executors.newSingleThreadExecutor() }

    LaunchedEffect(lifecycle) {
        val provider = runCatching { ProcessCameraProvider.awaitInstance(context) }.getOrNull() ?: return@LaunchedEffect
        val preview = Preview.Builder().build().also { it.surfaceProvider = previewView.surfaceProvider }
        val analysis = ImageAnalysis.Builder()
            .setResolutionSelector(
                ResolutionSelector.Builder()
                    .setResolutionStrategy(ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                    .build(),
            )
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
            .build()
        analysis.setAnalyzer(executor, QrAnalyzer { text -> previewView.post { currentOnCode(text) } })
        provider.unbindAll()
        camera = runCatching { provider.bindToLifecycle(lifecycle, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis) }.getOrNull()
        onTorchAvailable(camera?.cameraInfo?.hasFlashUnit() == true)
    }
    LaunchedEffect(camera, torch) {
        camera?.let { c -> if (c.cameraInfo.hasFlashUnit()) c.cameraControl.enableTorch(torch) }
    }
    DisposableEffect(Unit) {
        onDispose {
            runCatching { ProcessCameraProvider.getInstance(context).get().unbindAll() }
            executor.shutdown()
        }
    }
    AndroidView(factory = { previewView }, modifier = modifier)
}
