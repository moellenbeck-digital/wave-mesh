package org.wavemesh.app

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.io.InputStream
import java.net.ConnectException
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import kotlin.concurrent.thread

/// Filedrop on the phone (#230): the sender against a receiver written the way
/// the protocol says (packages/ipc/src/filedrop/wire.ts), on loopback. What is
/// not here is the tunnel -- the transfer through a VPN is accepted by hand.
class FiledropTest {
    private class Bytes(override val name: String, private val content: ByteArray) : Filedrop.Source {
        override val size: Long get() = content.size.toLong()
        override fun open(): InputStream = ByteArrayInputStream(content)
    }

    /** What the fake receiver saw, and what it was told to answer. */
    private class Receiver(private val answer: String?, private val outcomeOk: Boolean = true) : AutoCloseable {
        val server = ServerSocket(0, 1, java.net.InetAddress.getLoopbackAddress())
        @Volatile var offer: JSONObject? = null
        @Volatile var body: ByteArray? = null
        @Volatile var digestOk: Boolean? = null
        private val worker = thread {
            runCatching {
                server.accept().use { socket ->
                    val input = socket.getInputStream()
                    offer = JSONObject(Filedrop.readLine(input))
                    if (answer != null) socket.getOutputStream().write((answer + "\n").toByteArray())
                    if (answer?.contains("accept") != true) return@runCatching
                    val size = offer!!.getLong("size")
                    val content = ByteArray(size.toInt())
                    var read = 0
                    while (read < content.size) {
                        val n = input.read(content, read, content.size - read)
                        if (n < 0) break
                        read += n
                    }
                    val digest = input.readNBytes(32)
                    body = content
                    digestOk = MessageDigest.isEqual(digest, MessageDigest.getInstance("SHA-256").digest(content))
                    val reply = if (outcomeOk && digestOk == true) """{"type":"done"}""" else """{"type":"error","reason":"digest"}"""
                    socket.getOutputStream().write((reply + "\n").toByteArray())
                }
            }
        }
        val port: Int get() = server.localPort
        fun connect(): Socket = Socket("127.0.0.1", port)
        override fun close() {
            server.close()
            worker.join(2000)
        }
    }

    @Test
    fun theOfferIsOneJsonLine() {
        val line = String(Filedrop.offerLine("Bericht Ä.pdf", 3_200_000_000L), Charsets.UTF_8)
        assertTrue(line.endsWith("\n"))
        val json = JSONObject(line.trimEnd())
        assertEquals("offer", json.getString("type"))
        assertEquals(1, json.getInt("v"))
        assertEquals("Bericht Ä.pdf", json.getString("name"))
        // Beyond 32 bits: a multi-gigabyte file must not wrap.
        assertEquals(3_200_000_000L, json.getLong("size"))
    }

    @Test
    fun readsTheReceiversAnswers() {
        assertEquals(Filedrop.Answer.Accept, Filedrop.parseAnswer("""{"type":"accept"}"""))
        assertEquals(Filedrop.Answer.Reject("timeout"), Filedrop.parseAnswer("""{"type":"reject","reason":"timeout"}"""))
        assertEquals(Filedrop.Answer.Reject("declined"), Filedrop.parseAnswer("""{"type":"reject"}"""))
        assertEquals(Filedrop.Answer.Invalid, Filedrop.parseAnswer("nonsense"))
        assertEquals(Filedrop.Answer.Invalid, Filedrop.parseAnswer("""{"type":"done"}"""))
    }

    @Test
    fun everyRefusalHasItsOwnFailure() {
        assertEquals(Filedrop.Failure.Declined, Filedrop.failureForReject("declined"))
        assertEquals(Filedrop.Failure.Timeout, Filedrop.failureForReject("timeout"))
        assertEquals(Filedrop.Failure.UnknownPeer, Filedrop.failureForReject("unknown-peer"))
        assertEquals(Filedrop.Failure.Busy, Filedrop.failureForReject("busy"))
        assertEquals(Filedrop.Failure.NoSpace, Filedrop.failureForReject("no-space"))
        assertEquals(Filedrop.Failure.Other("weird"), Filedrop.failureForReject("weird"))
    }

    @Test
    fun aSilenceIsOfflineOnlyWhenTheWaveSaidSo() {
        val silent = java.net.SocketTimeoutException("connect timed out")
        assertEquals(Filedrop.Failure.Offline, Filedrop.connectFailure(silent, reportedOnline = false))
        assertEquals(Filedrop.Failure.Unreachable, Filedrop.connectFailure(silent, reportedOnline = true))
        val refused = ConnectException("failed to connect: ECONNREFUSED (Connection refused)")
        assertEquals(Filedrop.Failure.NoReceiver, Filedrop.connectFailure(refused, reportedOnline = false))
    }

    @Test
    fun sendsTheFileWithItsDigest() {
        val content = ByteArray(3 * Filedrop.CHUNK + 17) { (it * 31).toByte() }
        Receiver("""{"type":"accept"}""").use { receiver ->
            val progress = mutableListOf<Long>()
            val result = Filedrop.send(receiver::connect, Bytes("big.bin", content), reportedOnline = true) { sent, _ -> progress += sent }
            assertEquals(Filedrop.Result.Sent(content.size.toLong()), result)
            receiver.close()
            assertEquals("big.bin", receiver.offer!!.getString("name"))
            assertEquals(content.size.toLong(), receiver.offer!!.getLong("size"))
            assertTrue(content.contentEquals(receiver.body))
            assertEquals(true, receiver.digestOk)
            assertEquals(content.size.toLong(), progress.last())
        }
    }

    @Test
    fun anEmptyFileArrivesToo() {
        Receiver("""{"type":"accept"}""").use { receiver ->
            assertEquals(Filedrop.Result.Sent(0), Filedrop.send(receiver::connect, Bytes("empty", ByteArray(0)), true))
        }
    }

    @Test
    fun aRefusalIsTheReceiversWord() {
        for ((reason, failure) in listOf(
            "declined" to Filedrop.Failure.Declined,
            "timeout" to Filedrop.Failure.Timeout,
            "unknown-peer" to Filedrop.Failure.UnknownPeer,
        )) {
            Receiver("""{"type":"reject","reason":"$reason"}""").use { receiver ->
                val result = Filedrop.send(receiver::connect, Bytes("a", byteArrayOf(1)), true)
                assertEquals(Filedrop.Result.Failed(failure), result)
                receiver.close()
                assertEquals(null, receiver.body)
            }
        }
    }

    @Test
    fun aDeviceWithNoReceiverSaysSo() {
        val port = ServerSocket(0).use { it.localPort }
        val result = Filedrop.send({ Socket("127.0.0.1", port) }, Bytes("a", byteArrayOf(1)), reportedOnline = false)
        assertEquals(Filedrop.Result.Failed(Filedrop.Failure.NoReceiver), result)
    }

    @Test
    fun aFileThatShrankIsNotSent() {
        val liar = object : Filedrop.Source {
            override val name = "liar"
            override val size = 100L
            override fun open(): InputStream = ByteArrayInputStream(ByteArray(10))
        }
        Receiver("""{"type":"accept"}""").use { receiver ->
            assertEquals(Filedrop.Result.Failed(Filedrop.Failure.Unreadable), Filedrop.send(receiver::connect, liar, true))
        }
    }

    @Test
    fun offersTheDevicesOfTheWavesThatAreOn() {
        val fixture = File("../../core/waveengine/testdata/status.json").readText()
        val targets = ShareTargets.from(Status.parse(fixture)!!)
        // Only the first wave is on and has a peer; the others are paused or ended.
        assertEquals(listOf("laptop"), targets.map { it.hostname })
        assertEquals("10.77.0.2", targets.first().address)
        assertEquals("a.wave.example.com", targets.first().waveLabel)
        assertTrue(targets.first().online)
    }

    private fun target(wave: String, host: String, online: Boolean = true) =
        ShareTarget(wave, host, "$host.$wave", "10.0.0.${host.length}", online)

    @Test
    fun theDropDownHasEachWaveOnceByName() {
        val waves = ShareTargets.byWave(
            listOf(target("work", "a"), target("Home", "b"), target("work", "c"), target("alpha", "d")),
        )
        assertEquals(listOf("alpha", "Home", "work"), waves.map { it.label })
    }

    @Test
    fun aWaveListsOnlyItsOwnDevicesInTheOrderTheyCame() {
        // ShareTargets.from has put the online ones first; the grouping keeps that.
        val waves = ShareTargets.byWave(
            listOf(target("work", "x"), target("home", "y"), target("work", "z", online = false), target("home", "w", online = false)),
        )
        assertEquals(listOf("x", "z"), waves.first { it.label == "work" }.targets.map { it.hostname })
        assertEquals(listOf("y", "w"), waves.first { it.label == "home" }.targets.map { it.hostname })
        assertEquals(listOf(true, false), waves.first { it.label == "work" }.targets.map { it.online })
    }

    @Test
    fun theFirstWaveIsChosenUntilAnotherIs() {
        val waves = ShareTargets.byWave(listOf(target("work", "a"), target("home", "b")))
        assertEquals("home", ShareTargets.selected(waves, null)?.label)
        assertEquals("work", ShareTargets.selected(waves, "work")?.label)
        // A name that is gone (say, the status changed) falls back to the first.
        assertEquals("home", ShareTargets.selected(waves, "gone")?.label)
    }

    @Test
    fun oneWaveStillMakesAChoiceAndNoDeviceMakesNone() {
        val one = ShareTargets.byWave(listOf(target("work", "a")))
        assertEquals(1, one.size)
        assertEquals("work", ShareTargets.selected(one, null)?.label)
        assertEquals(emptyList<ShareWave>(), ShareTargets.byWave(emptyList()))
        assertEquals(null, ShareTargets.selected(emptyList(), null))
    }
}
