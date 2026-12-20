package com.openodeon.app

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import com.openodeon.app.blocks.FavoriteKeys
import com.openodeon.app.device.DeviceApi
import com.openodeon.app.device.DeviceChallenge
import com.openodeon.app.device.DeviceException
import com.openodeon.app.device.DeviceIdentity
import com.openodeon.app.device.DeviceProfile
import com.openodeon.app.device.DeviceStatus
import com.openodeon.app.device.DeviceSync
import com.openodeon.app.device.FavoriteEntry
import com.openodeon.app.device.MemoryIdentityStore
import com.openodeon.app.device.ProofOfWork
import com.openodeon.app.sync.OfflineStore
import com.openodeon.generated.OpenodeonJson
import java.io.IOException
import java.security.MessageDigest
import java.time.Instant
import java.util.UUID

/**
 * Device registration and the favorites upload through the Rust store and a server
 * faked in memory: the proof of work, the device id switch, `401` and registering again, batches,
 * offline toggles, conflicts, entries the server refuses, the profile and deleting the data.
 */
class DeviceTest {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = scope.cancel()

    /** The server side of the device API, merging with the same Rust function the server calls. */
    class FakeServer(private val bits: Int = 12) : DeviceApi {
        val devices = mutableMapOf<String, String>()
        val sets = mutableMapOf<String, List<FavoriteEntry>>()
        val profiles = mutableMapOf<String, DeviceProfile>()
        val posts = mutableListOf<List<FavoriteEntry>>()
        val patches = mutableListOf<DeviceProfile>()
        private val challenges = mutableSetOf<String>()

        @Volatile var offline = false

        /** Refuses the next merge with this, once. */
        @Volatile var refuseNext: DeviceException? = null

        private fun online() {
            if (offline) throw IOException("offline")
        }

        private fun auth(identity: DeviceIdentity) {
            if (devices[identity.id] != identity.secret) throw DeviceException(401, "device_unauthorized")
        }

        override suspend fun challenge(eventId: String): DeviceChallenge {
            online()
            return DeviceChallenge(UUID.randomUUID().toString().also { challenges += it }, bits)
        }

        override suspend fun register(eventId: String, pow: String, platform: String, profile: DeviceProfile): DeviceIdentity {
            online()
            val challenge = pow.substringBeforeLast(':')
            val hash = MessageDigest.getInstance("SHA-256").digest(pow.encodeToByteArray())
            if (!challenges.remove(challenge) || ProofOfWork.leadingZeroBits(hash) < bits) throw DeviceException(422, "challenge_invalid")
            val identity = DeviceIdentity(UUID.randomUUID().toString(), UUID.randomUUID().toString())
            devices[identity.id] = identity.secret
            profiles[identity.id] = profile
            return identity
        }

        override suspend fun update(identity: DeviceIdentity, profile: DeviceProfile) {
            online()
            auth(identity)
            profiles[identity.id] = profile
            patches += profile
        }

        override suspend fun mergeFavorites(identity: DeviceIdentity, entries: List<FavoriteEntry>): List<FavoriteEntry> {
            online()
            auth(identity)
            refuseNext?.let {
                refuseNext = null
                throw it
            }
            assertTrue("at most 500 per call", entries.size <= DeviceSync.BATCH)
            val other = entries.indexOfFirst { it.deviceId != identity.id }
            if (other >= 0) throw DeviceException(422, "device_mismatch", other)
            posts += entries
            val merged = com.openodeon.core.mergeFavorites(DeviceSync.encode(sets[identity.id].orEmpty()), DeviceSync.encode(entries))
            sets[identity.id] = DeviceSync.decode(merged)
            return sets[identity.id]!!
        }

        /** Stats bodies taken, in order. */
        val stats = mutableListOf<String>()

        /** Refuses the next stats call with this, once. */
        @Volatile var refuseStats: DeviceException? = null

        /** Holds each stats call this long before answering. */
        @Volatile var statsDelayMs = 0L

        override suspend fun sendStats(identity: DeviceIdentity, body: String) {
            online()
            auth(identity)
            kotlinx.coroutines.delay(statsDelayMs)
            refuseStats?.let {
                refuseStats = null
                throw it
            }
            synchronized(stats) { stats += body }
        }

        /** The server's favorite items of [id] that are on. */
        fun on(id: String) = sets[id].orEmpty().filter { it.favorite }.map { it.itemId }.toSet()
    }

    private class Setup(val store: OfflineStore, val model: AppModel, val server: FakeServer, val identities: MemoryIdentityStore, val sync: DeviceSync)

    private val logs = mutableListOf<String>()

    private suspend fun setup(
        server: FakeServer = FakeServer(),
        store: OfflineStore = Fixtures.store(),
        identities: MemoryIdentityStore = MemoryIdentityStore(),
        now: () -> Instant = Instant::now,
        profile: () -> DeviceProfile = { DeviceProfile("0.1.0", 1, "en", "Europe/Paris", null, false) },
    ): Setup {
        val model = AppModel(Fixtures.bundle, store, null, Fixtures.client, scope, { listOf("en") }, now)
        model.start()
        val sync = DeviceSync(
            api = server,
            eventId = { "5adb5d25-9de6-45f9-992c-8ec6772c2dd5" },
            store = store,
            identities = identities,
            profile = { profile() },
            scope = scope,
            onFavoritesMerged = { model.reloadFavorites() },
            now = now,
            log = { synchronized(logs) { logs += it } },
        )
        return Setup(store, model, server, identities, sync)
    }

    private val sessionIds: List<String> by lazy {
        Fixtures.data("en", "sessions.json").decodeToString().let { OpenodeonJson.parseToJsonElement(it).jsonObject }["upserts"]!!
            .jsonArray.map { it.jsonObject["id"]!!.jsonPrimitive.content }
    }

    private fun key(i: Int) = FavoriteKeys.session(sessionIds[i])

    private suspend fun entries(store: OfflineStore) = DeviceSync.decode(store.run { favorites() })

    private suspend fun pending(store: OfflineStore) = DeviceSync.decode(store.run { pendingFavorites(10_000u) })

    @Test
    fun registeringSolvesTheChallengeKeepsTheIdentityAndMakesItTheStoreDeviceId() = runBlocking {
        val s = setup()
        assertEquals(DeviceStatus.Unregistered, s.sync.status.value)
        s.sync.sync()
        val identity = s.identities.load()
        assertNotNull(identity)
        assertEquals(identity!!.id, s.store.run { deviceId() })
        assertEquals(DeviceStatus.Registered(identity.id), s.sync.status.value)
        assertEquals("en", s.server.profiles[identity.id]!!.locale)
        assertTrue(logs.any { it.startsWith("device: proof of work of 12 bits in") })
        // The registration carried the profile: no PATCH right after it.
        assertTrue(s.server.patches.isEmpty())
        s.sync.sync()
        assertEquals(1, s.server.devices.size)
    }

    @Test
    fun unauthorizedRegistersAgainAndPostsEveryFavoriteAgain() = runBlocking {
        val s = setup()
        s.model.toggleFavorite(key(0))
        s.model.toggleFavorite(key(1))
        s.sync.sync()
        val first = s.identities.load()!!.id
        // The server dropped the install (400 days without a call, or a restore).
        s.server.devices.clear()
        s.server.sets.clear()
        s.model.toggleFavorite(key(2))
        s.sync.sync()
        val second = s.identities.load()!!.id
        assertNotEquals(first, second)
        assertEquals(setOf(key(0), key(1), key(2)), s.server.on(second))
        assertTrue(entries(s.store).all { it.deviceId == second })
        assertTrue(pending(s.store).isEmpty())
        assertTrue(logs.any { it.contains("unauthorized") })
    }

    @Test
    fun offlineTogglesQueueAndUploadWhenTheServerIsBack() = runBlocking {
        val s = setup()
        s.sync.sync()
        val id = s.identities.load()!!.id
        s.server.offline = true
        s.model.toggleFavorite(key(0))
        s.model.toggleFavorite(key(1))
        try {
            s.sync.sync()
            fail("offline")
        } catch (_: IOException) {
        }
        assertEquals(2, pending(s.store).size)
        assertEquals(setOf(key(0), key(1)), s.model.state.value.favorites)
        s.model.toggleFavorite(key(1))
        s.server.offline = false
        s.sync.sync()
        assertEquals(setOf(key(0)), s.server.on(id))
        assertTrue(pending(s.store).isEmpty())
    }

    @Test
    fun theServersNewerEntryWinsAndTheModelFollows() = runBlocking {
        val s = setup()
        s.model.toggleFavorite(key(0))
        s.sync.sync()
        val id = s.identities.load()!!.id
        val mine = entries(s.store).single()
        // The server holds a later un-favorite of key(0) (another writer of the same set) and a
        // favorite of key(3) this phone never saw.
        s.server.sets[id] = listOf(
            mine.copy(favorite = false, updatedAt = mine.updatedAt + 10_000),
            FavoriteEntry(key(3), true, mine.updatedAt, id),
        ).sortedBy { it.itemId }
        s.model.toggleFavorite(key(1))
        s.sync.sync()
        assertEquals(setOf(key(1), key(3)), s.model.state.value.favorites)
        assertTrue(pending(s.store).isEmpty())
    }

    private fun body(r: okhttp3.Request): JsonObject {
        val buffer = Buffer()
        r.body!!.writeTo(buffer)
        return OpenodeonJson.parseToJsonElement(buffer.readUtf8()).jsonObject
    }
}
