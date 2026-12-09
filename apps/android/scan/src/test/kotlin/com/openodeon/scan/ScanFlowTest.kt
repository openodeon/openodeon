package com.openodeon.scan

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import com.openodeon.core.CheckInOutcome
import com.openodeon.core.ScanConnectivity
import com.openodeon.core.ScanDecidedBy
import com.openodeon.core.ScanEngine
import com.openodeon.core.ScanHttpMethod
import com.openodeon.core.ScanLocalReason
import com.openodeon.core.ScanRequest
import com.openodeon.core.ScanResponse
import com.openodeon.core.ScanUndoResult
import com.openodeon.core.ScanUnpairReason
import java.io.File
import java.time.Instant

/**
 * openodeon Scan's flow over the real engine (the core for this machine, through the Kotlin
 * bindings) against a fake server: pairing by code and by invite link, the online answer, a timeout decided on the device
 * with the scan's own nonce and uploaded with it, local-first after three misses, undo, and a
 * revoked device back on pairing with its token gone. The ticket is a vector of
 * packages/schema/vectors/checkin.json, signed for its edition.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ScanFlowTest {
    @get:Rule val dir = TemporaryFolder()

    private val vectors = File(System.getProperty("odeon.vectors"), "checkin.json").readText()

    /** The vector group's edition, first key, and the secret of "pass on the edition's list". */
    private val editionId = "01977c2e-5b1a-7d3e-9a4f-3c2b1a0e9d8c"
    private val publicKey = "YbUN2B5AsBoym3BqIYVyGRDWY6O5MIPL8lTiOowLxdU"
    private val secret: String = Regex("\"name\":\\s*\"pass on the edition's list\".*?\"secret\":\\s*\"([0-9A-Z $%*+\\-./:]+)\"", RegexOption.DOT_MATCHES_ALL)
        .find(vectors)?.groupValues?.get(1) ?: error("vector not found")
    private val list = "01977c2e-0000-7000-8000-00000000011a"
    private val pairingQr = """{"openodeonScan":1,"api":"https://api.test/v1","token":"odeon_cp_123"}"""

    /** What an invite link's button opens: the link `https://api.test/scan/pair/odeon_cp_123`, whose API is [pairingQr]'s. */
    private val inviteLink = "openodeon-scan://pair?link=https%3A%2F%2Fapi.test%2Fscan%2Fpair%2Fodeon_cp_123"

    private var now = Instant.parse("2027-07-09T18:00:00Z").toEpochMilli()

    /** The fake server: what each call answers, and every call made. */
    private inner class Server : ScanTransport {
        val calls = mutableListOf<Pair<ScanRequest, String?>>()
        var scanAnswer: (String) -> ScanResponse? = { nonce -> ok("""{"outcome":"ok","nonce":"$nonce","recorded":true,"scanId":"01977c2e-0000-7000-8000-0000000c0001","ticket":{"id":"01977c2e-0000-7000-8000-00000000f001","typeShortId":1,"typeName":"Pass","holderName":null}}""") }
        var syncAnswer: () -> ScanResponse? = { ok(sync()) }
        var counts: ScanResponse? = null

        override suspend fun send(request: ScanRequest, token: String?): ScanResponse? {
            calls += request to token
            val url = request.url
            val nonce = request.body?.let { Regex("\"nonce\":\"([^\"]+)\"").find(it)?.groupValues?.get(1) }
            return when {
                url.endsWith("/checkin/pair") -> ScanResponse(201u, """{"token":"odeon_cd_secret","device":${device()}}""")
                url.contains("/checkin/device/sync") -> syncAnswer()
                url.endsWith("/checkin/device/scans") || url.contains("/checkin/device/scans?") -> scanAnswer(nonce!!)
                url.endsWith("/checkin/device/uploads") -> {
                    val nonces = Regex("\"nonce\":\"([^\"]+)\"").findAll(request.body!!).map { it.groupValues[1] }
                    ok("""{"results":[${nonces.joinToString(",") { """{"kind":"scan","nonce":"$it","result":"recorded","scanId":"01977c2e-0000-7000-8000-0000000c0009"}""" }}]}""")
                }
                url.endsWith("/checkin/device/undo") -> ok("""{"result":"undone"}""")
                url.contains("/counts") -> counts
                url.endsWith("/checkin/device") -> ok(device())
                else -> null
            }
        }

        fun scanCalls() = calls.map { it.first }.filter { it.url.contains("/checkin/device/scans") }
        fun uploads() = calls.map { it.first }.filter { it.url.endsWith("/checkin/device/uploads") }
    }

    private fun ok(body: String) = ScanResponse(200u, body)

    private fun device() =
        """{"id":"01977c2e-0000-7000-8000-0000000000d1","eventId":"01977c2e-0000-7000-8000-000000000001","editionId":"$editionId","name":"Door 1","gate":"North","profile":"gate","listIds":[],"expiresAt":"2027-08-01T00:00:00Z"}"""

    private fun sync() = """{"reset":true,"cursor":"c1","more":false,"device":${device()},
        "edition":{"id":"$editionId","eventId":"01977c2e-0000-7000-8000-000000000001","timeZone":"Europe/Paris","dayStartsAt":"06:00","startsOn":"2027-07-08","endsOn":"2027-07-11"},
        "keys":[{"kid":1,"publicKey":"$publicKey"}],
        "types":[{"id":"01977c2e-0000-7000-8000-0000000000a1","shortId":1,"kind":"admission","scope":"edition","name":"Pass"},
                 {"id":"01977c2e-0000-7000-8000-0000000000a2","shortId":2,"kind":"admission","scope":"edition","name":"Day"},
                 {"id":"01977c2e-0000-7000-8000-0000000000a3","shortId":3,"kind":"admission","scope":"edition","name":"Other"},
                 {"id":"01977c2e-0000-7000-8000-0000000000a4","shortId":4,"kind":"addon","scope":"edition","name":"Parking"}],
        "sessions":[],
        "lists":[{"id":"$list","name":"Main gate","automatic":false,"admits":{"kind":"edition"},"fastMode":false}],
        "revoked":[],"unrevoked":[],"scannedTickets":[],"scans":[]}"""

    private fun TestScope.rig(server: Server, tokens: MemoryTokenStore = MemoryTokenStore()): ScanController {
        val path = File(dir.root, "checkin.sqlite").path
        return ScanController(
            openEngine = { ScanEngine.open(path) },
            transport = server,
            tokens = tokens,
            scope = this,
            engineDispatcher = StandardTestDispatcher(testScheduler),
            clock = { now },
            platform = "android test",
            appVersion = "0.1.0",
        )
    }

    private fun TestScope.pairAndOpen(server: Server, tokens: MemoryTokenStore = MemoryTokenStore()): ScanController {
        val c = rig(server, tokens)
        c.start()
        runCurrent()
        assertEquals(Phase.Pairing, c.state.value.phase)
        c.onCode(pairingQr)
        runCurrent()
        c.openList(list)
        runCurrent()
        return c
    }

    /** The type's `checkInText` keeps a result up on an admission only: amber and sticky; a test or a refusal clears by itself. */
    @Test
    fun aCheckStaysOnAnAdmissionOnly() {
        fun shown(outcome: CheckInOutcome, text: String?) = ShownResult(
            1,
            com.openodeon.core.ScanResult(
                outcome, ScanDecidedBy.Server, "n1", outcome == CheckInOutcome.OK, false, "t1", "seed", 1u.toUShort(), "Concert", text, null,
                null, null, null, null, 0u, 0u,
            ),
        )
        assertTrue(shown(CheckInOutcome.OK, "Check the student card").stays)
        assertEquals(Feedback.Attention, shown(CheckInOutcome.OK, "Check the student card").feedback)
        assertEquals(Feedback.Ok, shown(CheckInOutcome.OK, null).feedback)
        assertFalse(shown(CheckInOutcome.OK, null).stays)
        assertFalse(shown(CheckInOutcome.TEST, "Check the student card").stays)
        assertEquals(Feedback.Attention, shown(CheckInOutcome.TEST, null).feedback)
        assertFalse(shown(CheckInOutcome.ALREADY_USED, "Check the student card").stays)
        assertEquals(Feedback.Refused, shown(CheckInOutcome.ALREADY_USED, "Check the student card").feedback)
        assertEquals(Feedback.Refused, shown(CheckInOutcome.WRONG_LIST, null).feedback)
    }

    @Test
    fun pairingStoresTheTokenAndSyncsTheLists() = runTest {
        val server = Server()
        val tokens = MemoryTokenStore()
        val c = rig(server, tokens)
        c.start()
        runCurrent()
        c.pair("  $pairingQr\n")
        runCurrent()
        val s = c.state.value
        assertEquals(Phase.Paired, s.phase)
        assertEquals("odeon_cd_secret", tokens.load())
        assertEquals(listOf(list), s.lists.map { it.id })
        assertEquals("Door 1", s.status?.device?.name)
        assertNotNull(s.status?.lastSyncAtMs)
        // Pairing is public; the sync carries the token the pairing returned.
        val (pair, pairToken) = server.calls.first()
        assertEquals(ScanHttpMethod.POST, pair.method)
        assertFalse(pair.authorized)
        assertNull(pairToken)
        val (syncCall, syncToken) = server.calls.first { it.first.url.contains("/sync") }
        assertTrue(syncCall.authorized)
        assertEquals("odeon_cd_secret", syncToken)
    }

    @Test
    fun aCodeThatIsNotAPairingCodeOrIsRefusedSaysSo() = runTest {
        val server = object : ScanTransport {
            override suspend fun send(request: ScanRequest, token: String?) =
                ScanResponse(401u, """{"error":{"code":"pairing_invalid","message":"x"}}""")
        }
        val c = ScanController({ ScanEngine.open(File(dir.root, "a.sqlite").path) }, server, MemoryTokenStore(), this, StandardTestDispatcher(testScheduler), { now })
        c.start()
        runCurrent()
        c.pair("https://example.com")
        runCurrent()
        assertEquals(PairingProblem.NotACode, c.state.value.pairing.problem)
        c.pair(pairingQr)
        runCurrent()
        assertEquals(PairingProblem.Invalid, c.state.value.pairing.problem)
        assertEquals(Phase.Pairing, c.state.value.phase)
        val unreachable = ScanController({ ScanEngine.open(File(dir.root, "b.sqlite").path) }, { _, _ -> null }, MemoryTokenStore(), this, StandardTestDispatcher(testScheduler), { now })
        unreachable.start()
        runCurrent()
        unreachable.pair(pairingQr)
        runCurrent()
        assertEquals(PairingProblem.Unreachable, unreachable.state.value.pairing.problem)
    }

    @Test
    fun anInviteLinkPairsOnThePairingScreen() = runTest {
        val server = Server()
        val tokens = MemoryTokenStore()
        val c = rig(server, tokens)
        c.start()
        runCurrent()
        c.openLink(inviteLink)
        runCurrent()
        val s = c.state.value
        assertEquals(Phase.Paired, s.phase)
        assertFalse(s.linkWhilePaired)
        assertEquals("odeon_cd_secret", tokens.load())
        assertEquals(listOf(list), s.lists.map { it.id })
        // The API is the link's server, and the code its last segment.
        val pair = server.calls.first().first
        assertEquals("https://api.test/v1/checkin/pair", pair.url)
        assertTrue(pair.body!!.contains("odeon_cp_123"))
    }

    @Test
    fun anInviteLinkOnAPairedScannerDoesNotPair() = runTest {
        val server = Server()
        val tokens = MemoryTokenStore()
        val c = pairAndOpen(server, tokens)
        c.setOffline(true)
        runCurrent()
        c.onCode(secret)
        runCurrent()
        assertEquals(1u, c.state.value.status!!.queued)
        val calls = server.calls.size
        c.openLink(inviteLink)
        runCurrent()
        val s = c.state.value
        assertTrue(s.linkWhilePaired)
        assertEquals(Phase.Paired, s.phase)
        assertEquals(calls, server.calls.size)
        // The pairing and the scan waiting to upload are as they were.
        assertEquals("odeon_cd_secret", tokens.load())
        assertEquals(1u, s.status!!.queued)
        c.dismissLinkWhilePaired()
        assertFalse(c.state.value.linkWhilePaired)
    }

    @Test
    fun anInviteLinkThatArrivesWhileOpeningIsUsedOnceTheStoreIsOpen() = runTest {
        val server = Server()
        val tokens = MemoryTokenStore()
        val c = rig(server, tokens)
        c.start()
        c.openLink(inviteLink)
        assertEquals(Phase.Opening, c.state.value.phase)
        assertTrue(server.calls.isEmpty())
        runCurrent()
        assertEquals(Phase.Paired, c.state.value.phase)
        assertEquals(1, server.calls.count { it.first.url.endsWith("/checkin/pair") })
        // The same store opening paired: a link that launches the app pairs nothing and says so.
        val pairs = { server.calls.count { it.first.url.endsWith("/checkin/pair") } }
        val again = rig(server, tokens)
        again.start()
        again.openLink(inviteLink)
        runCurrent()
        assertEquals(Phase.Paired, again.state.value.phase)
        assertTrue(again.state.value.linkWhilePaired)
        assertEquals(1, pairs())
    }

    @Test
    fun theServerAnswersAnOnlineScan() = runTest {
        val server = Server()
        val c = pairAndOpen(server)
        c.onCode(secret)
        runCurrent()
        val r = c.state.value.result!!.result
        assertEquals(CheckInOutcome.OK, r.outcome)
        assertEquals(ScanDecidedBy.Server, r.decidedBy)
        assertTrue(r.recorded)
        assertFalse(r.queued)
        assertEquals("Pass", r.typeName)
        assertEquals(Feedback.Ok, c.state.value.result!!.feedback)
        val ask = server.scanCalls().single()
        assertEquals(800u, ask.timeoutMs)
        assertTrue(ask.body!!.contains(r.nonce))
        // The same code held under the camera within 2.5 s shows nothing new.
        now += 1_000
        c.onCode(secret)
        runCurrent()
        assertEquals(1, server.scanCalls().size)
    }

    @Test
    fun aTimeoutDecidesOnTheDeviceWithTheSameNonceAndUploadsIt() = runTest {
        val server = Server()
        val c = pairAndOpen(server)
        server.scanAnswer = { null }
        c.onCode(secret)
        runCurrent()
        val r = c.state.value.result!!.result
        assertEquals(CheckInOutcome.OK, r.outcome)
        assertEquals(ScanDecidedBy.Device(ScanLocalReason.NO_ANSWER), r.decidedBy)
        assertTrue(r.recorded)
        val asked = server.scanCalls().single().body!!
        assertTrue("the ask carried the scan's nonce", asked.contains("\"${r.nonce}\""))
        // Queued while online, so a sync round follows at once and uploads it under that nonce.
        runCurrent()
        val upload = server.uploads().single().body!!
        assertTrue(upload.contains("\"${r.nonce}\""))
        assertEquals(0u, c.state.value.status!!.queued)
    }

    @Test
    fun threeMissesSwitchToLocalFirstAndTheManualSwitchDecidesOnTheDevice() = runTest {
        val server = Server()
        val c = pairAndOpen(server)
        server.scanAnswer = { null }
        server.syncAnswer = { null }
        repeat(3) {
            c.onCode(secret)
            runCurrent()
            now += 3_000
        }
        assertTrue(c.state.value.status!!.connectivity is ScanConnectivity.LocalFirst)
        val asked = server.scanCalls().size
        c.onCode(secret)
        runCurrent()
        val r = c.state.value.result!!.result
        assertEquals(ScanDecidedBy.Device(ScanLocalReason.LOCAL_FIRST), r.decidedBy)
        // A ticket admitted on this list before is already used, as the device knows it.
        assertEquals(CheckInOutcome.ALREADY_USED, r.outcome)
        assertEquals(Feedback.Refused, c.state.value.result!!.feedback)
        assertEquals(asked, server.scanCalls().size)

        c.setOffline(true)
        runCurrent()
        assertEquals(ScanConnectivity.Offline, c.state.value.status!!.connectivity)
        now += 3_000
        c.onCode("NOT-A-TICKET")
        runCurrent()
        assertEquals(CheckInOutcome.UNKNOWN, c.state.value.result!!.result.outcome)
        assertEquals(ScanDecidedBy.Device(ScanLocalReason.OFFLINE), c.state.value.result!!.result.decidedBy)
        assertEquals(asked, server.scanCalls().size)
    }

    @Test
    fun undoAsksTheServerAndFreesTheTicket() = runTest {
        val server = Server()
        val c = pairAndOpen(server)
        c.onCode(secret)
        runCurrent()
        val nonce = c.state.value.result!!.result.nonce
        assertEquals(listOf(nonce), c.state.value.recent.map { it.scan.nonce })
        c.undoLast()
        runCurrent()
        assertEquals(Notice.Undo(ScanUndoResult.UNDONE), c.state.value.notice)
        assertTrue(server.calls.any { it.first.url.endsWith("/checkin/device/undo") && it.first.body!!.contains(nonce) })
        assertTrue(c.state.value.recent.isEmpty())
    }

    @Test
    fun countsFallBackToTheDevicesOwn() = runTest {
        val server = Server()
        val c = pairAndOpen(server)
        server.counts = ok("""{"listId":"$list","admitted":12,"expected":300,"types":[]}""")
        c.onCode(secret)
        runCurrent()
        assertEquals(12u, c.state.value.counts!!.admitted)
        assertEquals(300u, c.state.value.counts!!.expected)
        c.setOffline(true)
        runCurrent()
        c.openList(list)
        runCurrent()
        assertEquals(1u, c.state.value.counts!!.admitted)
    }

    @Test
    fun aRevokedDeviceIsWipedAndBackOnPairingWithoutItsToken() = runTest {
        val server = Server()
        val tokens = MemoryTokenStore()
        val c = pairAndOpen(server, tokens)
        assertEquals("odeon_cd_secret", tokens.load())
        server.syncAnswer = { ScanResponse(401u, """{"error":{"code":"device_revoked","message":"x"}}""") }
        c.sync()
        runCurrent()
        val s = c.state.value
        assertEquals(Phase.Pairing, s.phase)
        assertEquals(PairingProblem.Unpaired(ScanUnpairReason.REVOKED), s.pairing.problem)
        assertNull(tokens.load())
        assertTrue(s.lists.isEmpty())
        // The store holds nothing of the device either: a new launch opens on pairing.
        val again = rig(server, tokens)
        again.start()
        runCurrent()
        assertEquals(Phase.Pairing, again.state.value.phase)
    }

    @Test
    fun unpairingErasesEverything() = runTest {
        val server = Server()
        val tokens = MemoryTokenStore()
        val c = pairAndOpen(server, tokens)
        c.unpair()
        runCurrent()
        assertEquals(Phase.Pairing, c.state.value.phase)
        assertNull(c.state.value.pairing.problem)
        assertNull(tokens.load())
    }

    @Test
    fun theTokenNeverReachesTheStoreFile() = runTest {
        val server = Server()
        pairAndOpen(server)
        val bytes = dir.root.listFiles()!!.filter { it.name.startsWith("checkin.sqlite") }.flatMap { it.readBytes().toList() }.toByteArray()
        assertFalse(String(bytes, Charsets.ISO_8859_1).contains("odeon_cd_secret"))
    }
}
