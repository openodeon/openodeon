package com.openodeon.scan

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import com.openodeon.core.ScanHttpMethod
import com.openodeon.core.ScanRequest
import com.openodeon.core.ScanResponse
import java.io.File
import java.io.IOException
import java.security.KeyStore
import java.util.concurrent.TimeUnit
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.coroutines.resume

/**
 * Makes the calls the engine describes. The engine builds every request ([ScanRequest]) and reads
 * every answer; this only moves bytes. Null is no answer: no connection, or the request's own
 * timeout (the scan's and the probe's 800 ms) passed.
 */
fun interface ScanTransport {
    suspend fun send(request: ScanRequest, token: String?): ScanResponse?
}

class OkHttpScanTransport(private val client: OkHttpClient) : ScanTransport {
    override suspend fun send(request: ScanRequest, token: String?): ScanResponse? {
        val builder = Request.Builder().url(request.url).header("Accept", "application/json")
        if (request.authorized && token != null) builder.header("Authorization", "Bearer $token")
        when (request.method) {
            ScanHttpMethod.GET -> builder.get()
            ScanHttpMethod.POST -> builder.post((request.body ?: "").toRequestBody(JSON))
        }
        val c = request.timeoutMs?.let { client.newBuilder().callTimeout(it.toLong(), TimeUnit.MILLISECONDS).build() } ?: client
        val call = runCatching { c.newCall(builder.build()) }.getOrNull() ?: return null
        return suspendCancellableCoroutine { cont ->
            cont.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) = cont.resume(null)

                override fun onResponse(call: Call, response: Response) {
                    val answer = runCatching { response.use { ScanResponse(it.code.toUShort(), it.body.string()) } }.getOrNull()
                    cont.resume(answer)
                }
            })
        }
    }

    companion object {
        private val JSON = "application/json".toMediaType()

        fun client(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .callTimeout(30, TimeUnit.SECONDS)
            .build()
    }
}

/**
 * Where the device token lives. The engine hands it over once, at pairing, and never writes it to
 * its file; it goes with every call the engine marks `authorized`.
 */
interface TokenStore {
    fun load(): String?

    fun save(token: String)

    fun clear()
}

class MemoryTokenStore(@Volatile var token: String? = null) : TokenStore {
    override fun load() = token

    override fun save(token: String) {
        this.token = token
    }

    override fun clear() {
        token = null
    }
}

/**
 * The token sealed with an AES-256-GCM key of the Android Keystore, in [file] under
 * `noBackupFilesDir`. The key never leaves the Keystore; neither it nor the file goes to a backup
 * or a new phone. A file the key cannot open reads as no token, which sends the device to pairing.
 */
class KeystoreTokenStore(private val file: File, private val alias: String = "com.openodeon.scan.token") : TokenStore {
    override fun load(): String? {
        if (!file.isFile) return null
        return runCatching {
            val bytes = file.readBytes()
            val iv = bytes.copyOfRange(1, 1 + bytes[0].toInt())
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key(create = false) ?: return null, GCMParameterSpec(128, iv))
            cipher.doFinal(bytes, 1 + iv.size, bytes.size - 1 - iv.size).decodeToString()
        }.getOrNull()
    }

    override fun save(token: String) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key(create = true))
        val sealed = cipher.doFinal(token.encodeToByteArray())
        val iv = cipher.iv
        file.parentFile?.mkdirs()
        val tmp = File(file.path + ".tmp")
        tmp.writeBytes(byteArrayOf(iv.size.toByte()) + iv + sealed)
        if (!tmp.renameTo(file)) {
            file.delete()
            tmp.renameTo(file)
        }
    }

    override fun clear() {
        file.delete()
    }

    private fun key(create: Boolean): SecretKey? {
        val ks = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        (ks.getKey(alias, null) as? SecretKey)?.let { return it }
        if (!create) return null
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
