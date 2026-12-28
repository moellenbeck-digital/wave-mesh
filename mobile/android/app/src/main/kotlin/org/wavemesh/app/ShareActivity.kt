package org.wavemesh.app

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.content.IntentCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/// "Send with wave" in the system share sheet (#230): the files the person
/// shared, a list of the devices in their waves, and the transfer. It reads the
/// devices from the status the app saved last -- this activity has no tunnel of
/// its own and nothing to ask -- and sends through the VPN network, bound
/// explicitly because the app is kept out of its own tunnel.
///
/// The transfer runs while this window is open. A very large file is therefore
/// a reason to keep it in front; there is no service that carries on behind it.
class ShareActivity : ComponentActivity() {
    private sealed interface Phase {
        data object Choosing : Phase
        data class Sending(val name: String, val fraction: Float) : Phase
        data class Finished(val text: String) : Phase
    }

    private var phase by mutableStateOf<Phase>(Phase.Choosing)
    private var targets by mutableStateOf<List<ShareTarget>>(emptyList())
    private var uris: List<Uri> = emptyList()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        uris = sharedUris(intent)
        targets = prefs(this).getString(WaveModel.LAST_STATUS, null)
            ?.let(Status::parse)
            ?.let(ShareTargets::from)
            .orEmpty()
        // A long transfer is not one to let the screen end.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContent {
            WaveTheme {
                Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    ShareScreen()
                }
            }
        }
    }

    @Composable
    private fun ShareScreen() {
        Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.share_title), style = MaterialTheme.typography.titleLarge)
            when (val current = phase) {
                Phase.Choosing -> if (uris.isEmpty()) {
                    Text(stringResource(R.string.share_nothing))
                } else if (targets.isEmpty()) {
                    Text(stringResource(R.string.share_no_targets))
                } else {
                    Text(stringResource(R.string.share_choose_target))
                    LazyColumn(Modifier.fillMaxWidth()) {
                        items(targets, key = { it.key }) { target ->
                            ListItem(
                                headlineContent = { Text(target.hostname) },
                                supportingContent = {
                                    Text(
                                        if (target.online) target.waveLabel
                                        else stringResource(R.string.share_offline, target.waveLabel),
                                    )
                                },
                                modifier = Modifier.clickable { send(target) },
                            )
                        }
                    }
                }
                is Phase.Sending -> {
                    Text(stringResource(R.string.share_sending, current.name))
                    LinearProgressIndicator(progress = { current.fraction }, modifier = Modifier.fillMaxWidth())
                }
                is Phase.Finished -> Text(current.text)
            }
            if (phase is Phase.Sending) CircularProgressIndicator()
            TextButton(onClick = { finish() }) {
                Text(stringResource(if (phase is Phase.Finished) R.string.done else R.string.cancel))
            }
        }
    }

    private fun send(target: ShareTarget) {
        if (phase != Phase.Choosing) return
        lifecycleScope.launch {
            val factory = Filedrop.vpnSocketFactory(this@ShareActivity)
            if (factory == null) {
                phase = Phase.Finished(failureText(Filedrop.Failure.TunnelDown, "", target.hostname))
                return@launch
            }
            val problems = mutableListOf<String>()
            var lastName = ""
            for ((index, uri) in uris.withIndex()) {
                val source = Filedrop.UriSource.resolve(this@ShareActivity, uri)
                if (source == null) {
                    problems += failureText(Filedrop.Failure.Unreadable, uri.lastPathSegment ?: "", target.hostname)
                    continue
                }
                lastName = source.name
                phase = Phase.Sending(source.name, 0f)
                val result = withContext(Dispatchers.IO) {
                    Filedrop.send(
                        connect = { Filedrop.connectThrough(factory, target.address) },
                        source = source,
                        reportedOnline = target.online,
                        onProgress = { sent, total ->
                            val part = if (total > 0) sent.toFloat() / total else 1f
                            phase = Phase.Sending(source.name, (index + part) / uris.size)
                        },
                    )
                }
                if (result is Filedrop.Result.Failed) problems += failureText(result.reason, source.name, target.hostname)
            }
            phase = Phase.Finished(
                if (problems.isEmpty()) {
                    getString(R.string.share_sent, if (uris.size == 1) lastName else uris.size.toString(), target.hostname)
                } else {
                    problems.joinToString("\n")
                },
            )
        }
    }

    private fun failureText(failure: Filedrop.Failure, name: String, to: String): String = when (failure) {
        Filedrop.Failure.Declined -> getString(R.string.share_failure_declined, to, name)
        Filedrop.Failure.Timeout -> getString(R.string.share_failure_timeout, to, name)
        Filedrop.Failure.Offline -> getString(R.string.share_failure_offline, to)
        Filedrop.Failure.Unreachable -> getString(R.string.share_failure_unreachable, to)
        Filedrop.Failure.NoReceiver -> getString(R.string.share_failure_no_receiver, to)
        Filedrop.Failure.UnknownPeer -> getString(R.string.share_failure_unknown_peer, to)
        Filedrop.Failure.Busy -> getString(R.string.share_failure_busy, to)
        Filedrop.Failure.NoSpace -> getString(R.string.share_failure_no_space, to, name)
        Filedrop.Failure.TunnelDown -> getString(R.string.share_failure_tunnel_down)
        Filedrop.Failure.Unreadable -> getString(R.string.share_failure_unreadable, name)
        is Filedrop.Failure.Other -> getString(R.string.share_failure_other, name, to, failure.detail)
    }

    private fun sharedUris(intent: Intent): List<Uri> = when (intent.action) {
        Intent.ACTION_SEND ->
            listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
        Intent.ACTION_SEND_MULTIPLE ->
            IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
        else -> emptyList()
    }
}
