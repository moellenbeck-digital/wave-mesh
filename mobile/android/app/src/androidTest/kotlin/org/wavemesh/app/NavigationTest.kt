package org.wavemesh.app

import android.app.Application
import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import java.io.File
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Before
import org.junit.Rule
import org.junit.Test

/** Cached status only: these UI tests never start a VPN or register a real node. */
class NavigationTest {
    @get:Rule val compose = createComposeRule()
    private val restoration = StateRestorationTester(compose)
    private val store = ViewModelStore()
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Before fun setUp() {
        prefs(app).edit().putString("lastStatus", """{"running":false,"port":0,"waves":[
          {"id":"one","controlUrl":"https://control.example","label":"First","hostname":"phone","dnsName":"phone.first","ipv4":"10.1.0.1","enabled":true,"connected":true,
           "peers":[{"hostname":"server","dnsName":"server.first","ipv4":"10.1.0.2","online":true,"via":"relay"}],
           "services":[{"name":"Demo","dnsName":"demo.first","ipv4":"10.1.0.3","url":"https://demo.first"}]},
          {"id":"two","controlUrl":"https://control.example","label":"Second","enabled":false,"peers":[],"services":[]}] }""").commit()
        restoration.setContent {
            val model = androidx.compose.runtime.remember { WaveModel(app).also { store.put("wave", it) } }
            WaveTheme { WaveScreen(model, onOpenLog = {}, onCheck = {}, onLeave = {}) }
        }
    }

    @After fun tearDown() { compose.runOnIdle { store.clear() }; prefs(app).edit().remove("lastStatus").commit() }

    private fun snapshot(name: String) {
        val file = File(app.getExternalFilesDir(null), "ui-qa/$name.png")
        file.parentFile?.mkdirs()
        file.outputStream().use { compose.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun servicesSearchDetailsAndWaveIdentity() {
        compose.onNodeWithText("demo.first").assertIsDisplayed()
        snapshot("01-services")
        compose.onNodeWithText(app.getString(R.string.service_details)).performClick()
        compose.onNodeWithText("https://demo.first").assertIsDisplayed()
        snapshot("02-service-detail")
        compose.onNodeWithText(app.getString(R.string.close_details)).performClick()
        compose.onNodeWithText(app.getString(R.string.directory_search)).performTextInput("absent")
        compose.onNode(hasScrollAction()).performScrollToNode(hasText(app.getString(R.string.no_services)))
        compose.onNodeWithText(app.getString(R.string.no_services)).assertIsDisplayed()
        compose.onNodeWithText("First").performClick()
        compose.onNodeWithText("Second").performClick()
        compose.onNode(hasScrollAction()).performScrollToNode(hasText(app.getString(R.string.no_services)))
        compose.onNodeWithText(app.getString(R.string.no_services)).assertIsDisplayed()
        compose.onNodeWithText("demo.first").assertDoesNotExist()
    }

    @Test fun restoringTheUiKeepsSearchAndOpenDetails() {
        compose.onNodeWithText(app.getString(R.string.directory_search)).performTextInput("demo")
        restoration.emulateSavedInstanceStateRestore()
        compose.onNode(hasSetTextAction()).assertTextContains("demo")
        compose.onNodeWithText(app.getString(R.string.service_details)).performClick()
        restoration.emulateSavedInstanceStateRestore()
        compose.onNodeWithText("https://demo.first").assertIsDisplayed()
        compose.onNodeWithText(app.getString(R.string.close_details)).performClick()
        compose.onNodeWithText("demo.first").assertIsDisplayed()
    }

    @Test fun cachedDevicesNeverClaimCurrentReachabilityAndAllTasksRemainAccessible() {
        compose.onNode(hasText(app.getString(R.string.nav_devices)) and hasClickAction()).performClick()
        compose.onNodeWithText(app.getString(R.string.status_unavailable), substring = true).assertIsDisplayed()
        snapshot("03-devices")
        compose.onNodeWithText(app.getString(R.string.device_details)).performClick()
        compose.onNodeWithText(app.getString(R.string.share_address)).assertIsDisplayed()
        compose.onNodeWithText(app.getString(R.string.close_details)).performClick()
        compose.onNode(hasText(app.getString(R.string.nav_diagnostics)) and hasClickAction()).performClick()
        compose.onNodeWithText(app.getString(R.string.diagnostic_scope)).assertIsDisplayed()
        snapshot("04-diagnostics")
        compose.onNode(hasText(app.getString(R.string.nav_settings)) and hasClickAction()).performClick()
        compose.onNodeWithContentDescription("wavemesh").assertIsDisplayed()
        snapshot("06-wordmark-settings")
        compose.onNode(hasScrollAction()).performScrollToNode(hasText(app.getString(R.string.address_placeholder)))
        compose.onNodeWithText(app.getString(R.string.address_placeholder)).assertIsDisplayed()
        snapshot("05-settings")
    }
}
