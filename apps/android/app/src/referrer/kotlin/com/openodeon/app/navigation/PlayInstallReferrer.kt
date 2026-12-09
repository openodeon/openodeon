package com.openodeon.app.navigation

import android.content.Context
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import kotlinx.coroutines.suspendCancellableCoroutine
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The Play Install Referrer library (a tenant build with link hosts only, tenant.gradle): it binds
 * to the Play Store app, not to Play services. Main code finds this class by name
 * ([InstallReferrerSource.of]).
 */
class PlayInstallReferrer(private val context: Context) : InstallReferrerSource {
    override suspend fun read(): String? = suspendCancellableCoroutine { cont ->
        val client = InstallReferrerClient.newBuilder(context).build()
        val done = AtomicBoolean(false)
        fun end() = runCatching { client.endConnection() }
        fun finish(result: Result<String?>) {
            if (!done.compareAndSet(false, true)) return
            end()
            if (cont.isActive) cont.resumeWith(result)
        }
        cont.invokeOnCancellation { if (done.compareAndSet(false, true)) end() }
        try {
            client.startConnection(object : InstallReferrerStateListener {
                override fun onInstallReferrerSetupFinished(responseCode: Int) {
                    when (responseCode) {
                        InstallReferrerClient.InstallReferrerResponse.OK ->
                            finish(runCatching { client.installReferrer.installReferrer })
                        // No Play Store app, or one too old to answer: no referrer.
                        InstallReferrerClient.InstallReferrerResponse.FEATURE_NOT_SUPPORTED -> finish(Result.success(null))
                        else -> finish(Result.failure(IOException("response $responseCode")))
                    }
                }

                override fun onInstallReferrerServiceDisconnected() {
                    finish(Result.failure(IOException("disconnected")))
                }
            })
        } catch (e: Exception) {
            finish(Result.failure(e))
        }
    }
}
