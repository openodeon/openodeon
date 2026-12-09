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
import okhttp3.HttpUrl.Companion.toHttpUrl
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import com.openodeon.app.blocks.FavoriteKeys
import com.openodeon.app.device.DeviceApi
import com.openodeon.app.device.DeviceChallenge
import com.openodeon.app.device.DeviceClient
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
import java.time.Duration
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
        val deleted = mutableListOf<String>()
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

        override suspend fun delete(identity: DeviceIdentity) {
            online()
            auth(identity)
            devices.remove(identity.id)
            sets.remove(identity.id)
            deleted += identity.id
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
    fun theProofOfWorkHasTheLeadingZeroBitsAskedFor() = runBlocking {
        for (bits in listOf(0, 1, 8, 12, 16)) {
            val pow = ProofOfWork.solve("challenge-$bits", bits)
            assertTrue(pow.startsWith("challenge-$bits:"))
            val hash = MessageDigest.getInstance("SHA-256").digest(pow.encodeToByteArray())
            assertTrue("$bits bits: $pow", ProofOfWork.leadingZeroBits(hash) >= bits)
        }
        assertEquals(16, ProofOfWork.leadingZeroBits(byteArrayOf(0, 0, 0x80.toByte())))
        assertEquals(15, ProofOfWork.leadingZeroBits(byteArrayOf(0, 1)))
    }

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
    fun withoutAnEventIdNothingRegistersAndFavoritesWait() = runBlocking {
        val s = setup()
        val sync = DeviceSync(s.server, { null }, s.store, s.identities, { DeviceProfile("0.1.0", 1, "en", null, null, false) }, scope)
        s.model.toggleFavorite(key(0))
        sync.sync()
        assertTrue(s.server.devices.isEmpty())
        assertEquals(1, pending(s.store).size)
    }

    @Test
    fun favoritesMadeBeforeRegistrationUploadOnceUnderTheInstallId() = runBlocking {
        val s = setup()
        val local = s.store.run { deviceId() }!!
        s.model.toggleFavorite(key(0))
        s.model.toggleFavorite(key(1))
        s.model.toggleFavorite(key(2))
        s.model.toggleFavorite(key(2)) // an un-favorite, which is uploaded too
        val before = entries(s.store).associateBy { it.itemId }
        assertTrue(before.values.all { it.deviceId == local })

        s.sync.sync()
        val id = s.identities.load()!!.id
        assertNotEquals(local, id)
        val posted = s.server.posts.flatten()
        assertEquals(setOf(key(0), key(1), key(2)), posted.map { it.itemId }.toSet())
        assertEquals("one entry per item", posted.size, posted.map { it.itemId }.toSet().size)
        assertTrue(posted.all { it.deviceId == id })
        // Same state, one millisecond later, so it wins over the local UUID's entry anywhere.
        for (p in posted) {
            assertEquals(before[p.itemId]!!.favorite, p.favorite)
            assertEquals(before[p.itemId]!!.updatedAt + 1, p.updatedAt)
        }
        assertEquals(setOf(key(0), key(1)), s.server.on(id))
        assertEquals(setOf(key(0), key(1)), s.model.state.value.favorites)
        assertTrue(entries(s.store).all { it.deviceId == id })
        assertTrue(pending(s.store).isEmpty())

        // Nothing pending: the next round posts nothing.
        s.sync.sync()
        assertEquals(1, s.server.posts.size)
    }

    @Test
    fun aCrashBetweenSettingTheDeviceIdAndRewritingEntriesHealsOnTheNextRound() = runBlocking {
        val s = setup()
        s.model.toggleFavorite(key(0))
        // As if the app died after registering: identity kept and device id set, entries not rewritten.
        val identity = s.server.register("e", ProofOfWork.solve(s.server.challenge("e").challenge, 12), "android", DeviceProfile("0.1.0", 1, "en", null, null, false))
        s.identities.save(identity)
        s.store.run { setDeviceId(identity.id) }
        assertNotEquals(identity.id, entries(s.store).single().deviceId)
        s.sync.sync()
        assertEquals(setOf(key(0)), s.server.on(identity.id))
        assertTrue(pending(s.store).isEmpty())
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

    @Test
    fun aToggleDuringAnUploadStaysPendingForTheNextOne() = runBlocking {
        val s = setup()
        s.sync.sync()
        val id = s.identities.load()!!.id
        s.model.toggleFavorite(key(0))
        // key(0) is toggled again on the phone while the call runs; then the network goes.
        var calls = 0
        val api = object : DeviceApi by s.server {
            override suspend fun mergeFavorites(identity: DeviceIdentity, entries: List<FavoriteEntry>): List<FavoriteEntry> {
                if (calls++ > 0) throw IOException("offline")
                val out = s.server.mergeFavorites(identity, entries)
                s.model.toggleFavorite(key(0))
                return out
            }
        }
        val sync = DeviceSync(api, { "e" }, s.store, s.identities, { DeviceProfile("0.1.0", 1, "en", "Europe/Paris", null, false) }, scope)
        runCatching { sync.sync() }
        assertEquals(setOf(key(0)), s.server.on(id))
        assertEquals(listOf(key(0)), pending(s.store).map { it.itemId })
        assertFalse(pending(s.store).single().favorite)
        s.sync.sync()
        assertTrue(s.server.on(id).isEmpty())
        assertTrue(pending(s.store).isEmpty())
    }

    @Test
    fun moreThan500PendingGoInBatches() = runBlocking {
        val s = setup()
        s.store.run {
            for (i in 0 until 1_200) setFavorite("custom_item:i$i", true, 1_000L + i)
        }
        s.sync.sync()
        val id = s.identities.load()!!.id
        assertEquals(listOf(500, 500, 200), s.server.posts.map { it.size })
        assertEquals(1_200, s.server.on(id).size)
        assertTrue(pending(s.store).isEmpty())
    }

    @Test
    fun entriesTheServerCannotTakeAreDroppedNotRetriedForever() = runBlocking {
        // A device clock before 1970: updatedAt is negative, which the schema refuses. (Entries
        // written before registration are rewritten at max(0, updatedAt + 1), so this happens to
        // registered installs only.)
        var clock = Instant.parse("2026-11-29T18:00:00Z")
        val s = setup(now = { clock })
        s.sync.sync()
        val id = s.identities.load()!!.id
        clock = Instant.ofEpochMilli(-5_000)
        s.model.toggleFavorite(key(0))
        clock = Instant.parse("2026-11-29T18:00:00Z")
        s.model.toggleFavorite(key(1))
        s.model.toggleFavorite(key(2))
        s.sync.sync()
        assertEquals(setOf(key(1), key(2)), s.server.on(id))
        assertTrue(pending(s.store).isEmpty())
        // Locally the favorite stays.
        assertTrue(key(0) in s.model.state.value.favorites)

        // One the server refuses by index (400 invalid_body, field favorites.<n>…): only that one goes.
        s.model.toggleFavorite(key(3))
        s.model.toggleFavorite(key(4))
        val first = pending(s.store).first().itemId
        s.server.refuseNext = DeviceException(400, "invalid_body", 0)
        s.sync.sync()
        assertEquals(setOf(key(1), key(2), key(3), key(4)) - first, s.server.on(id))
        assertTrue(pending(s.store).isEmpty())

        // device_mismatch once (an entry written under another id slipped in): rewritten, sent again.
        s.model.toggleFavorite(key(5))
        s.server.refuseNext = DeviceException(422, "device_mismatch", 0)
        s.sync.sync()
        assertTrue(key(5) in s.server.on(id))
        assertTrue(pending(s.store).isEmpty())
    }

    @Test
    fun theProfileIsPatchedWhenItChangesAndOnceADay() = runBlocking {
        var clock = Instant.parse("2026-11-29T18:00:00Z")
        var profile = DeviceProfile("0.1.0", 1, "en", "Europe/Paris", null, false)
        val s = setup(now = { clock }, profile = { profile })
        s.sync.sync()
        s.sync.sync()
        assertTrue(s.server.patches.isEmpty())
        profile = profile.copy(pushToken = "token-1", notificationsEnabled = true)
        s.sync.sync()
        assertEquals(listOf("token-1"), s.server.patches.map { it.pushToken })
        profile = profile.copy(locale = "fr")
        s.sync.sync()
        assertEquals("fr", s.server.patches.last().locale)
        s.sync.sync()
        assertEquals(2, s.server.patches.size)
        clock += Duration.ofHours(25)
        s.sync.sync()
        assertEquals(3, s.server.patches.size)
        // No token any more: it is removed with null.
        profile = profile.copy(pushToken = null, notificationsEnabled = false)
        s.sync.sync()
        assertNull(s.server.patches.last().pushToken)
        assertEquals(kotlinx.serialization.json.JsonNull, s.server.patches.last().toJson()["pushToken"])
    }

    @Test
    fun deletingTheDataForgetsTheInstallKeepsLocalFavoritesUntilTheAttendeeResumes() = runBlocking {
        val s = setup()
        s.model.toggleFavorite(key(0))
        s.sync.sync()
        val id = s.identities.load()!!.id
        s.server.offline = true
        s.model.toggleFavorite(key(1))
        try {
            s.sync.deleteData()
            fail("offline")
        } catch (_: IOException) {
        }
        assertNotNull("not deleted while the server cannot be reached", s.identities.load())
        s.server.offline = false
        s.sync.deleteData()
        assertEquals(listOf(id), s.server.deleted)
        assertNull(s.identities.load())
        assertEquals(DeviceStatus.Paused, s.sync.status.value)
        assertTrue(pending(s.store).isEmpty())
        assertEquals(setOf(key(0), key(1)), s.model.state.value.favorites)
        // No registration, not even after a favorite, until the attendee asks to sync again.
        s.model.toggleFavorite(key(2))
        s.model.toggleFavorite(key(2))
        s.sync.sync()
        assertTrue(s.server.devices.isEmpty())
        assertEquals(DeviceStatus.Paused, s.sync.status.value)
        s.sync.resume()
        assertEquals(DeviceStatus.Unregistered, s.sync.status.value)
        s.sync.sync()
        val again = s.identities.load()!!.id
        assertNotEquals(id, again)
        assertEquals(setOf(key(0), key(1)), s.server.on(again))
    }

    @Test
    fun theHttpClientSendsTheContractsRequestsAndReadsItsErrors() = runBlocking {
        val stub = Stub()
        val client = DeviceClient("https://odeon.test".toHttpUrl(), Fixtures.client, stub.client())
        val identity = DeviceIdentity("dev-1", "s3cret")
        stub.handler = { r ->
            val path = r.url.encodedPath
            when {
                path == "/v1/devices/challenge" -> Stub.Reply(body = Fixtures.json("challenge" to "c1", "bits" to 16))
                path == "/v1/devices" && r.method == "POST" -> Stub.Reply(201, Fixtures.json("id" to "dev-1", "secret" to "s3cret", "device" to mapOf("id" to "dev-1")))
                path == "/v1/devices/dev-1" && r.method == "PATCH" -> Stub.Reply(200, Fixtures.json("id" to "dev-1"))
                path == "/v1/devices/dev-1" && r.method == "DELETE" -> Stub.Reply(204, ByteArray(0))
                path == "/v1/devices/dev-1/favorites" -> Stub.Reply(400, Fixtures.json("error" to mapOf("code" to "invalid_body", "field" to "favorites.3.updatedAt")))
                else -> Stub.Reply(401, Fixtures.json("error" to mapOf("code" to "device_unauthorized")), mapOf("Retry-After" to "7"))
            }
        }
        assertEquals(DeviceChallenge("c1", 16), client.challenge("ev-1"))
        val profile = DeviceProfile("0.1.0", 1, "fr-CA", null, null, false)
        assertEquals(identity, client.register("ev-1", "c1:42", "android", profile))
        client.update(identity, profile.copy(pushToken = "t"))
        client.delete(identity)
        val err = try {
            client.mergeFavorites(identity, listOf(FavoriteEntry("session:a", true, 1, "dev-1")))
            null
        } catch (e: DeviceException) {
            e
        }
        assertEquals(400, err!!.status)
        assertEquals(3, err.index)
        val unauthorized = try {
            client.update(DeviceIdentity("other", "x"), profile)
            null
        } catch (e: DeviceException) {
            e
        }
        assertTrue(unauthorized!!.unauthorized)
        assertEquals(7L, unauthorized.retryAfterSeconds)

        val requests = stub.requests.toList()
        assertEquals("ev-1", requests[0].url.queryParameter("event"))
        val register = body(requests[1])
        assertEquals("ev-1", requests[1].url.queryParameter("event"))
        assertFalse("the event is the query's", "eventId" in register)
        assertEquals("c1:42", register["pow"]!!.jsonPrimitive.content)
        assertEquals("android", register["platform"]!!.jsonPrimitive.content)
        assertEquals("fr-CA", register["locale"]!!.jsonPrimitive.content)
        assertFalse("absent, not null, on registration", "pushToken" in register || "timeZone" in register)
        assertNull(requests[1].header("Authorization"))
        assertEquals("Bearer s3cret", requests[2].header("Authorization"))
        assertEquals("t", body(requests[2])["pushToken"]!!.jsonPrimitive.content)
        assertEquals("DELETE", requests[3].method)
        assertTrue(requests.all { it.header(ClientInfo.HEADER_NAME) == Fixtures.client.header })
    }

    private fun body(r: okhttp3.Request): JsonObject {
        val buffer = Buffer()
        r.body!!.writeTo(buffer)
        return OpenodeonJson.parseToJsonElement(buffer.readUtf8()).jsonObject
    }
}
