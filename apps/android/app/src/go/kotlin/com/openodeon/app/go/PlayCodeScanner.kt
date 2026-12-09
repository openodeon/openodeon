package com.openodeon.app.go

import android.content.Context
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.common.api.ApiException
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/**
 * Google's code scanner (openodeon Go only, go.gradle): Play services shows the camera and hands
 * back the text, so the app asks for no camera permission and has no camera code. Main code finds
 * this class by name ([CodeScanner.current]).
 */
class PlayCodeScanner : CodeScanner {
    override fun available(context: Context): Boolean =
        GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS

    override suspend fun scan(context: Context): String? = suspendCancellableCoroutine { cont ->
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
        GmsBarcodeScanning.getClient(context, options).startScan()
            .addOnSuccessListener { if (cont.isActive) cont.resume(it.rawValue) }
            .addOnCanceledListener { if (cont.isActive) cont.resume(null) }
            .addOnFailureListener { e ->
                if (!cont.isActive) return@addOnFailureListener
                // Closing the scanner is reported as a failure by some versions of the module.
                if ((e as? ApiException)?.statusCode == CommonStatusCodes.CANCELED) cont.resume(null) else cont.resumeWithException(e)
            }
    }
}
