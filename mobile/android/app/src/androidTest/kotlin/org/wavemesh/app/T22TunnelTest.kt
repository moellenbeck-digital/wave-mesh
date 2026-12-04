package org.wavemesh.app

import android.app.Application
import android.os.Bundle
import android.util.Log
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.test.platform.app.InstrumentationRegistry
import java.net.CookieManager
import java.net.CookiePolicy
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test

/**
 * Ticket #22: the real tunnel against the test system, in the emulator.
 *
 * Signs in through the app's own model (tunnel up, register, wait for
 * approval), approves the device as the wave's owner over HTTP -- the same
 * form the approval page posts, so no browser has to be driven -- and then
 * checks what a person would: the device is online in the web interface as
 * Android, a target in the wave answers through the tunnel, and leaving
 * removes the device again.
 *
 * The access comes as instrumentation arguments (e2e.sh passes WAVE_TEST_*),
 * never from the repo:
 *   waveTestControlUrl     control server (default https://control.test.wave-mesh.net)
 *   waveTestLoginEmail     the wave owner's account
 *   waveTestLoginPassword
 *   waveTestWave           id of the wave the device joins (w_…)
 *   waveTestTarget         host:port in that wave that has to answer through the tunnel
 * Without them the case is skipped and says which one is missing.
 */
class T22TunnelTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val args: Bundle = InstrumentationRegistry.getArguments()
    private val store = ViewModelStore()
    private val cookies = CookieManager(null, CookiePolicy.ACCEPT_ALL)
    private lateinit var model: WaveModel

    private lateinit var controlUrl: String
    private lateinit var email: String
    private lateinit var password: String
    private lateinit var waveId: String
    private lateinit var targetHost: String
    private var targetPort = 0

    // Unique per run, so a device left over from an aborted run is never ours.
    private val hostname = "t22-android-${System.currentTimeMillis().toString(36)}"
    private var joinedWave: String? = null

    @Before fun setUp() {
        val missing = listOf("waveTestLoginEmail", "waveTestLoginPassword", "waveTestWave", "waveTestTarget")
            .filter { args.getString(it).isNullOrBlank() }
        assumeTrue(
            "t22 skipped: no access to the test system (missing instrumentation arguments: ${missing.joinToString()}; " +
                "set WAVE_TEST_LOGIN_EMAIL, WAVE_TEST_LOGIN_PASSWORD, WAVE_TEST_WAVE, WAVE_TEST_TARGET)",
            missing.isEmpty(),
        )
        controlUrl = (args.getString("waveTestControlUrl")?.takeIf { it.isNotBlank() }
            ?: "https://control.test.wave-mesh.net").trimEnd('/')
        email = args.getString("waveTestLoginEmail")!!
        password = args.getString("waveTestLoginPassword")!!
        waveId = args.getString("waveTestWave")!!
        val target = args.getString("waveTestTarget")!!
        targetHost = target.substringBeforeLast(':')
        targetPort = target.substringAfterLast(':').toInt()

        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            model = WaveModel(app).also { store.put("wave", it) }
            model.updateDeviceName(hostname)
        }
    }

    @After fun tearDown() {
        if (!::model.isInitialized) return
        // Leave, even after a failure: the test system is shared.
        runCatching { joinedWave?.let { WaveVpnService.instance?.logout(it) } }
        runCatching { removeLeftovers() }
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            runCatching { model.disconnect() }
            store.clear()
        }
    }

    @Test fun t22_anmelden_und_erreichen() = runBlocking {
        // 1. Sign in: the tunnel comes up and the app waits for approval.
        val taken = withContext(Dispatchers.Main) { model.join(controlUrl) }
        assertTrue("the app did not take the login: ${model.failure}", taken)
        val authUrl = waitFor(90_000, "an approval link") { WaveState.pendingAuthURL(app) }
        val request = android.net.Uri.parse(authUrl).getQueryParameter("request")
        assertNotNull("approval link without a request: $authUrl", request)

        // 2. Approved by the owner, through the form the approval page posts.
        signIn()
        val approve = post("/machine/authorize", mapOf("request" to request!!, "wave" to waveId))
        assertTrue("approval refused: HTTP $approve", approve in 200..399)

        // 3. In the wave, with an address, connected.
        val wave = waitFor(120_000, "the wave connected in the app's status") {
            val status = WaveVpnService.instance?.status() ?: return@waitFor null
            Status.parse(status)?.waves?.firstOrNull { it.hostname == hostname && it.connected && it.ipv4.isNotEmpty() }
                ?: Status.parse(status)?.waves?.firstOrNull { it.connected && it.ipv4.isNotEmpty() }
        }
        joinedWave = wave.id
        Log.i(TAG, "joined ${wave.label} as ${wave.hostname} ${wave.ipv4}")

        // 4. Online in the web interface, as Android.
        val node = waitFor(60_000, "the device online in the web interface") {
            nodes().firstOrNull { it.optString("ipv4") == wave.ipv4 && it.optBoolean("online") }
        }
        assertEquals("platform in the web interface", "android", node.optString("clientPlatform"))

        // 5. A target in the wave, through the tunnel. A refusal counts: it
        // came back through the tunnel, so the path works.
        val probe = waitFor(60_000, "an answer from $targetHost:$targetPort") {
            model.probe(targetHost, targetPort).takeIf { it !is Probe.Silent }
        }
        Log.i(TAG, "target $targetHost:$targetPort: $probe")

        // 6. Leave: the device is gone from the wave.
        val left = WaveVpnService.instance?.logout(wave.id)
        assertEquals("leaving failed", "", left)
        joinedWave = null
        waitFor(30_000, "the device gone from the web interface") {
            true.takeIf { nodes().none { it.optString("id") == node.optString("id") } }
        }
        Unit
    }

    // --- the web side, as the owner ---------------------------------------

    private fun signIn() {
        val code = post("/auth/password/login", mapOf("email" to email, "password" to password))
        assertTrue("sign-in at $controlUrl failed: HTTP $code", code in 200..399)
        assertTrue("sign-in at $controlUrl gave no session", cookies.cookieStore.cookies.any { it.name == "wave_session" })
    }

    private fun nodes(): List<JSONObject> {
        val connection = open("/api/waves/$waveId/nodes")
        val body = connection.inputStream.bufferedReader().use { it.readText() }
        val list = JSONObject(body).getJSONArray("nodes")
        return (0 until list.length()).map { list.getJSONObject(it) }
    }

    private fun removeLeftovers() {
        if (cookies.cookieStore.cookies.none { it.name == "wave_session" }) return
        nodes().filter { it.optString("hostname") == hostname }.forEach {
            post("/waves/$waveId/nodes/${it.optString("id")}/remove", emptyMap())
        }
    }

    private fun open(path: String): HttpURLConnection {
        val connection = URL(controlUrl + path).openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 15_000
        connection.readTimeout = 30_000
        val uri = connection.url.toURI()
        cookies.get(uri, emptyMap()).forEach { (k, v) -> v.forEach { connection.addRequestProperty(k, it) } }
        return connection
    }

    private fun post(path: String, form: Map<String, String>): Int {
        val connection = open(path)
        connection.requestMethod = "POST"
        connection.doOutput = true
        connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
        connection.setRequestProperty("Origin", controlUrl)
        val body = form.entries.joinToString("&") { "${enc(it.key)}=${enc(it.value)}" }
        connection.outputStream.use { it.write(body.toByteArray()) }
        val code = connection.responseCode
        cookies.put(connection.url.toURI(), connection.headerFields.filterKeys { it != null })
        connection.disconnect()
        return code
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    private suspend fun <T : Any> waitFor(ms: Long, what: String, check: suspend () -> T?): T {
        val until = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < until) {
            val value = withContext(Dispatchers.IO) { runCatching { check() }.getOrNull() }
            if (value != null) return value
            kotlinx.coroutines.delay(1000)
        }
        throw AssertionError("timed out after ${ms / 1000}s waiting for $what (app: ${model.failure ?: "no error"})")
    }

    private companion object { const val TAG = "T22TunnelTest" }
}
