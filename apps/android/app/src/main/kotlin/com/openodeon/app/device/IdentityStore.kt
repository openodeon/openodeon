package com.openodeon.app.device

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.openodeon.generated.OpenodeonJson
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlinx.serialization.serializer

/**
 * Where the install's id and secret are kept between launches, and whether the attendee deleted
 * their data (no registration until they ask to sync again). Both live outside the offline store,
 * so a store rebuilt after corruption neither forgets the identity nor registers a paused install.
 */
interface IdentityStore {
    fun load(): DeviceIdentity?

    fun save(identity: DeviceIdentity)

    fun clear()

    fun paused(): Boolean

    fun setPaused(paused: Boolean)
}

/** In memory only: tests, and a build whose Keystore cannot be used. */
class MemoryIdentityStore(
    @Volatile private var identity: DeviceIdentity? = null,
    @Volatile private var paused: Boolean = false,
) : IdentityStore {
    override fun load() = identity

    override fun save(identity: DeviceIdentity) {
        this.identity = identity
    }

    override fun clear() {
        identity = null
    }

    override fun paused() = paused

    override fun setPaused(paused: Boolean) {
        this.paused = paused
    }
}

/**
 * The identity encrypted with an AES-256-GCM key of the Android Keystore, in [file] under
 * `noBackupFilesDir`. The key never leaves the Keystore and is not part of any backup or device
 * transfer, and the file is not either (`android:allowBackup="false"` and
 * `res/xml/data_extraction_rules.xml`): an install is one device, so a restored or copied phone
 * registers anew. A file the key cannot open (the key was lost) reads as no identity. The paused
 * mark is a second file beside it (`<file>.paused`), sealed the same way; it counts by being there,
 * so a lost key never registers an install whose data was deleted.
 */
class KeystoreIdentityStore(private val file: File, alias: String = KeystoreSeal.DEVICE_ALIAS) : IdentityStore {
    private val pausedFile = File(file.path + ".paused")
    private val seal = KeystoreSeal(alias)

    override fun load(): DeviceIdentity? = seal.open(file)?.let {
        runCatching { OpenodeonJson.decodeFromString(serializer<DeviceIdentity>(), it.decodeToString()) }.getOrNull()
    }

    override fun save(identity: DeviceIdentity) =
        seal.seal(file, OpenodeonJson.encodeToString(serializer<DeviceIdentity>(), identity).encodeToByteArray())

    override fun clear() {
        file.delete()
    }

    override fun paused(): Boolean = pausedFile.isFile

    override fun setPaused(paused: Boolean) {
        if (paused) seal.seal(pausedFile, PAUSED.encodeToByteArray()) else pausedFile.delete()
    }

    private companion object {
        const val PAUSED = "paused"
    }
}

/**
 * Files sealed with an AES-256-GCM key of the Android Keystore ([alias]): the key never leaves the
 * Keystore, and a file it cannot open (the key was lost) reads as none. Written whole through a
 * temporary file and a rename.
 */
class KeystoreSeal(private val alias: String) {
    /** The plain bytes of a sealed [f]; null when there is none or the key cannot open it. */
    fun open(f: File): ByteArray? {
        if (!f.isFile) return null
        return runCatching {
            val bytes = f.readBytes()
            val iv = bytes.copyOfRange(1, 1 + bytes[0].toInt())
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key(create = false) ?: return null, GCMParameterSpec(128, iv))
            cipher.doFinal(bytes, 1 + iv.size, bytes.size - 1 - iv.size)
        }.getOrNull()
    }

    fun seal(f: File, plain: ByteArray) {
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key(create = true))
        val sealed = cipher.doFinal(plain)
        val iv = cipher.iv
        f.parentFile?.mkdirs()
        val tmp = File(f.path + ".tmp")
        tmp.writeBytes(byteArrayOf(iv.size.toByte()) + iv + sealed)
        if (!tmp.renameTo(f)) {
            f.delete()
            tmp.renameTo(f)
        }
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

    companion object {
        /** The key of the install's identity and of the links waiting to be claimed. */
        const val DEVICE_ALIAS = "com.openodeon.device"
        private const val KEYSTORE = "AndroidKeyStore"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
