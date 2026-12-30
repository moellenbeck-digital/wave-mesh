package org.wavemesh.app

import android.content.ContentResolver
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.provider.OpenableColumns
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.ConnectException
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.security.MessageDigest
import javax.net.SocketFactory

// Filedrop (#230), the sending side on the phone. The protocol is the one in
// packages/ipc/src/filedrop/wire.ts, and this file is its third implementation
// beside the TypeScript client and the Swift one:
//
//   sender   -> {"type":"offer","v":1,"name":"a.pdf","size":123}\n
//   receiver -> {"type":"accept"}\n   or   {"type":"reject","reason":"declined"}\n
//   sender   -> <size bytes> <32 bytes: SHA-256 of them>
//   receiver -> {"type":"done"}\n     or   {"type":"error","reason":"digest"}\n
//
// The phone only sends. The app is kept out of its own tunnel (see
// WaveVpnService), so the socket is bound to the VPN network explicitly, the
// way "Check connection" does it.

object Filedrop {
    /** The TCP port on the target's wave address. */
    const val PORT = 47474

    /** The receiver gives another user's offer 60 s; 15 s more, so the refusal reported is its word. */
    const val ANSWER_TIMEOUT_MS = 75_000
    const val CONNECT_TIMEOUT_MS = 10_000
    const val CONFIRM_TIMEOUT_MS = 5 * 60_000
    const val MAX_LINE = 4096
    const val CHUNK = 1 shl 20

    fun offerLine(name: String, size: Long): ByteArray =
        (JSONObject().put("type", "offer").put("v", 1).put("name", name).put("size", size).toString() + "\n")
            .toByteArray(Charsets.UTF_8)

    sealed interface Answer {
        data object Accept : Answer
        data class Reject(val reason: String) : Answer
        data object Invalid : Answer
    }

    fun parseAnswer(line: String): Answer = runCatching {
        val json = JSONObject(line)
        when (json.optString("type")) {
            "accept" -> Answer.Accept
            "reject" -> Answer.Reject(json.optString("reason", "declined").ifEmpty { "declined" })
            else -> Answer.Invalid
        }
    }.getOrDefault(Answer.Invalid)

    /** Why a file did not arrive; the share screen words each. */
    sealed interface Failure {
        /** The person said no. */
        data object Declined : Failure
        /** Nobody answered in time: the receiver counts that as no. */
        data object Timeout : Failure
        /** The control server says the device is not connected, and nothing answered. */
        data object Offline : Failure
        /** Nothing answered: off the wave's network, or its policy does not let this device in. */
        data object Unreachable : Failure
        /** The device is there, and no tray is running that could receive. */
        data object NoReceiver : Failure
        data object UnknownPeer : Failure
        data object Busy : Failure
        data object NoSpace : Failure
        /** The tunnel is not up, so there is no network to send through. */
        data object TunnelDown : Failure
        data object Unreadable : Failure
        data class Other(val detail: String) : Failure
    }

    fun failureForReject(reason: String): Failure = when (reason) {
        "declined" -> Failure.Declined
        "timeout" -> Failure.Timeout
        "unknown-peer" -> Failure.UnknownPeer
        "busy" -> Failure.Busy
        "no-space" -> Failure.NoSpace
        else -> Failure.Other(reason)
    }

    /** "Connection refused" proves the device is up; any other silence is offline when the wave said so. */
    fun connectFailure(error: Exception, reportedOnline: Boolean): Failure = when {
        // Android says ECONNREFUSED, a desktop JVM "Connection refused".
        error is ConnectException &&
            error.message?.let { it.contains("ECONNREFUSED") || it.contains("refused", ignoreCase = true) } == true ->
            Failure.NoReceiver
        reportedOnline -> Failure.Unreachable
        else -> Failure.Offline
    }

    sealed interface Result {
        data class Sent(val bytes: Long) : Result
        data class Failed(val reason: Failure) : Result
    }

    /** What is sent: a name, how many bytes, and a way to read them. */
    interface Source {
        val name: String
        val size: Long
        fun open(): InputStream
    }

    /**
     * Sends one file over a socket the caller opened (and bound where it must
     * be). `reportedOnline` only chooses the word for a silence.
     */
    fun send(
        connect: () -> Socket,
        source: Source,
        reportedOnline: Boolean,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
    ): Result {
        val socket = try {
            connect()
        } catch (error: Exception) {
            return Result.Failed(connectFailure(error, reportedOnline))
        }
        return socket.use {
            try {
                it.tcpNoDelay = true
                val out = it.getOutputStream()
                val input = it.getInputStream()
                out.write(offerLine(source.name, source.size))
                out.flush()
                it.soTimeout = ANSWER_TIMEOUT_MS
                when (val answer = parseAnswer(readLine(input))) {
                    Answer.Accept -> Unit
                    is Answer.Reject -> return@use Result.Failed(failureForReject(answer.reason))
                    Answer.Invalid -> return@use Result.Failed(Failure.Other("the receiver answered nonsense"))
                }

                val digest = MessageDigest.getInstance("SHA-256")
                var sent = 0L
                val buffer = ByteArray(CHUNK)
                source.open().use { file ->
                    while (sent < source.size) {
                        val wanted = minOf(buffer.size.toLong(), source.size - sent).toInt()
                        val n = file.read(buffer, 0, wanted)
                        if (n < 0) break
                        digest.update(buffer, 0, n)
                        out.write(buffer, 0, n)
                        sent += n
                        onProgress(sent, source.size)
                    }
                }
                if (sent != source.size) return@use Result.Failed(Failure.Unreadable)
                out.write(digest.digest())
                out.flush()

                it.soTimeout = CONFIRM_TIMEOUT_MS
                val done = runCatching { JSONObject(readLine(input)).optString("type") == "done" }.getOrDefault(false)
                if (done) Result.Sent(source.size) else Result.Failed(Failure.Other("no confirmation"))
            } catch (error: SocketTimeoutException) {
                Result.Failed(Failure.Timeout)
            } catch (error: IOException) {
                Result.Failed(Failure.Other(error.message ?: error.javaClass.simpleName))
            }
        }
    }

    /** One line, byte by byte: nothing follows it that a buffered reader could swallow. */
    internal fun readLine(input: InputStream): String {
        val line = ByteArrayOutputStream()
        while (line.size() <= MAX_LINE) {
            val byte = input.read()
            if (byte < 0) throw IOException("connection closed")
            if (byte == '\n'.code) return line.toString(Charsets.UTF_8.name())
            line.write(byte)
        }
        throw IOException("line too long")
    }

    /** A TCP connection to the target through the tunnel; the tunnel not being up is its own failure. */
    fun vpnSocketFactory(context: Context): SocketFactory? {
        val manager = context.getSystemService(ConnectivityManager::class.java) ?: return null
        @Suppress("DEPRECATION")
        val vpn = manager.allNetworks.firstOrNull {
            manager.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
        }
        return vpn?.socketFactory
    }

    fun connectThrough(factory: SocketFactory, host: String): Socket {
        val socket = factory.createSocket()
        try {
            socket.connect(InetSocketAddress(host, PORT), CONNECT_TIMEOUT_MS)
        } catch (error: Exception) {
            socket.close()
            throw error
        }
        return socket
    }

    /** A shared item, read through the content resolver. */
    class UriSource private constructor(
        override val name: String,
        override val size: Long,
        private val opener: () -> InputStream,
    ) : Source {
        override fun open(): InputStream = opener()

        companion object {
            /**
             * The name and size come from the provider; a provider that does not
             * know the size gets its file copied into the cache once, because the
             * offer says how many bytes follow.
             */
            suspend fun resolve(context: Context, uri: Uri): UriSource? = withContext(Dispatchers.IO) {
                val resolver: ContentResolver = context.contentResolver
                var name: String? = null
                var size = -1L
                runCatching {
                    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                        if (cursor.moveToFirst()) {
                            name = cursor.getString(0)
                            if (!cursor.isNull(1)) size = cursor.getLong(1)
                        }
                    }
                }
                val shown = name?.takeIf { it.isNotBlank() } ?: uri.lastPathSegment ?: "file"
                if (size >= 0) {
                    return@withContext UriSource(shown, size) { resolver.openInputStream(uri) ?: throw IOException("cannot open $uri") }
                }
                val copy = File.createTempFile("share", null, context.cacheDir)
                val copied = runCatching {
                    resolver.openInputStream(uri)?.use { input -> copy.outputStream().use { input.copyTo(it) } }
                    copy.length()
                }.getOrNull()
                if (copied == null) {
                    copy.delete()
                    return@withContext null
                }
                UriSource(shown, copied) { copy.inputStream() }
            }
        }
    }
}

/** A device the file can go to. */
data class ShareTarget(
    val waveLabel: String,
    val hostname: String,
    val dnsName: String,
    val address: String,
    /** What the control server last said; a warning, not a bar. */
    val online: Boolean,
) {
    val key: String get() = "$waveLabel|$address|$hostname"
}

object ShareTargets {
    /**
     * The peers of the waves that are on: a device the wave's policy hides is not
     * in a netmap and so not here, which is what "not reachable by the ACL"
     * means for the list. Online ones first.
     */
    fun from(status: Status): List<ShareTarget> = status.waves
        .filter { it.enabled && it.problem.isEmpty() }
        .flatMap { wave ->
            wave.peers.filter { it.ipv4.isNotEmpty() }.map {
                ShareTarget(wave.label, it.hostname, it.dnsName, it.ipv4, it.online)
            }
        }
        .sortedWith(compareBy<ShareTarget> { !it.online }.thenBy(String.CASE_INSENSITIVE_ORDER) { it.hostname })

    /**
     * The waves for the drop-down (#241), as the tray's picker has them: each wave
     * once, by name, and its devices in the order they came (online first). A wave
     * with no device is not here; there is nothing to choose in it.
     */
    fun byWave(targets: List<ShareTarget>): List<ShareWave> = targets
        .groupBy { it.waveLabel }
        .map { (label, devices) -> ShareWave(label, devices) }
        .sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.label })

    /** The wave called [label], or the first one when there is none of that name (or none was chosen yet). */
    fun selected(waves: List<ShareWave>, label: String?): ShareWave? =
        waves.firstOrNull { it.label == label } ?: waves.firstOrNull()
}

/** One wave in the drop-down and the devices the list shows once it is chosen. */
data class ShareWave(val label: String, val targets: List<ShareTarget>)
