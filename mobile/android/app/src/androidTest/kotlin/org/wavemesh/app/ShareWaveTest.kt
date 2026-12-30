package org.wavemesh.app

import android.app.Application
import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Rule
import org.junit.Test

/**
 * @t241 -- "Send with wave": the wave first, then its devices. Cached status only, like NavigationTest: no VPN, no
 * transfer. The activity is started the way the share sheet starts it (ACTION_SEND with a stream); the file is never
 * read, because no device is tapped.
 */
class ShareWaveTest {
    @get:Rule val compose = createEmptyComposeRule()
    private val app: Application = ApplicationProvider.getApplicationContext()

    private fun wave(id: String, label: String, peers: String) =
        """{"id":"$id","controlUrl":"https://control.example","label":"$label","hostname":"phone","dnsName":"phone.$label",
           "ipv4":"10.1.0.1","enabled":true,"connected":true,"peers":[$peers],"services":[]}"""

    private fun peer(host: String, ip: String, online: Boolean) =
        """{"hostname":"$host","dnsName":"$host.x","ipv4":"$ip","online":$online,"via":"relay"}"""

    private fun launch(vararg waves: String): ActivityScenario<ShareActivity> {
        prefs(app).edit().putString("lastStatus", """{"running":true,"port":0,"waves":[${waves.joinToString(",")}]}""").commit()
        val intent = Intent(app, ShareActivity::class.java)
            .setAction(Intent.ACTION_SEND)
            .putExtra(Intent.EXTRA_STREAM, Uri.parse("content://org.wavemesh.test/none.txt"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        return ActivityScenario.launch(intent)
    }

    @After fun tearDown() { prefs(app).edit().remove("lastStatus").commit() }

    @Test fun theFirstWaveIsChosenAndItsDevicesAreListed() {
        launch(
            wave("b", "Second", peer("other", "10.2.0.2", true)),
            wave("a", "First", peer("server", "10.1.0.2", true) + "," + peer("nas", "10.1.0.3", false)),
        ).use {
            compose.onNodeWithTag("share-wave-picker").assertIsDisplayed()
            compose.onNodeWithTag("share-wave-picker").assertTextContains("First")
            compose.onNodeWithText("server").assertIsDisplayed()
            // Offline stays marked.
            compose.onNodeWithText(app.getString(R.string.share_offline, "First")).assertIsDisplayed()
            compose.onNodeWithText("other").assertDoesNotExist()
        }
    }

    @Test fun anotherWaveShowsOnlyItsOwnDevices() {
        launch(
            wave("a", "First", peer("server", "10.1.0.2", true)),
            wave("b", "Second", peer("other", "10.2.0.2", true)),
        ).use {
            compose.onNodeWithTag("share-wave-picker").performClick()
            compose.onNodeWithTag("share-wave-Second").performClick()
            compose.onNodeWithText("other").assertIsDisplayed()
            compose.onNodeWithText("server").assertDoesNotExist()
        }
    }

    @Test fun theDropDownIsThereForOneWaveToo() {
        launch(wave("a", "First", peer("server", "10.1.0.2", true))).use {
            compose.onNodeWithTag("share-wave-picker").assertIsDisplayed()
            compose.onNodeWithText("server").assertIsDisplayed()
        }
    }

    @Test fun withoutDevicesTheOldHintStays() {
        launch(wave("a", "First", "")).use {
            compose.onNodeWithText(app.getString(R.string.share_no_targets)).assertIsDisplayed()
            compose.onNodeWithTag("share-wave-picker").assertDoesNotExist()
        }
    }
}
