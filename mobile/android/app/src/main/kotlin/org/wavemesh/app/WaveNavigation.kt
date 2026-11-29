package org.wavemesh.app

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.text.style.TextOverflow

/** Only navigation state is saved here. The tunnel and its Go status remain in WaveModel. */
@Composable
fun WaveScreen(model: WaveModel, onOpenLog: () -> Unit, onCheck: (WaveStatus) -> Unit, onLeave: (WaveStatus) -> Unit) {
    var destination by rememberSaveable { mutableStateOf("services") }
    var selectedWave by rememberSaveable { mutableStateOf("") }
    var query by rememberSaveable { mutableStateOf("") }
    var detail by rememberSaveable { mutableStateOf("") }
    var detailContext by rememberSaveable { mutableStateOf("") }
    var waveMenu by remember { mutableStateOf(false) }
    val wave = model.status.waves.firstOrNull { it.id == selectedWave } ?: model.status.waves.firstOrNull()
    val colors = LocalWaveColors.current
    val destinations = listOf("services", "devices", "diagnostics", "settings")
    val labels = listOf(R.string.nav_services, R.string.nav_devices, R.string.nav_diagnostics, R.string.nav_settings)
    val icons = listOf(WaveIcons.OpenInNew, WaveIcons.Globe, Icons.Outlined.Search, Icons.Outlined.Settings)
    val contextKey = "${wave?.id.orEmpty()}/$destination"
    LaunchedEffect(contextKey) {
        if (detailContext != contextKey) {
            detail = ""
            query = ""
            detailContext = contextKey
        }
    }
    BackHandler(enabled = detail.isNotEmpty()) { detail = "" }
    BoxWithConstraints(Modifier.fillMaxSize().background(colors.background).safeDrawingPadding()) {
        val wide = maxWidth >= 720.dp
        Row(Modifier.fillMaxSize()) {
            if (wide) NavigationRail {
                destinations.forEachIndexed { index, target ->
                    NavigationRailItem(selected = destination == target, onClick = { destination = target },
                        icon = { Icon(icons[index], null) }, label = { Text(stringResource(labels[index]), maxLines = 1, overflow = TextOverflow.Ellipsis) })
                }
            }
            Column(Modifier.weight(1f).fillMaxHeight()) {
                Box(Modifier.weight(1f)) {
                    if (destination == "settings") {
                        WaveSettingsScreen(model, onOpenLog, onCheck, onLeave)
                    } else {
                        Column {
                            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(stringResource(labels[destinations.indexOf(destination)]), style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
                                TextButton(onClick = { if (model.tunnelUp) model.disconnect() else model.connect() }) {
                                    Text(stringResource(if (model.tunnelUp) R.string.disconnect else R.string.connect))
                                }
                            }
                            Box(Modifier.padding(horizontal = 16.dp)) {
                                OutlinedButton(onClick = { waveMenu = true }) { Text(wave?.label ?: stringResource(R.string.join_header)); Icon(Icons.Default.ArrowDropDown, null) }
                                DropdownMenu(expanded = waveMenu, onDismissRequest = { waveMenu = false }) {
                                    model.status.waves.forEach { entry ->
                                        DropdownMenuItem(text = { Text(entry.label) }, onClick = { selectedWave = entry.id; waveMenu = false })
                                    }
                                    DropdownMenuItem(text = { Text(stringResource(R.string.add_header)) }, onClick = { destination = "settings"; waveMenu = false })
                                }
                            }
                            if (wave != null && destination != "diagnostics") {
                                OutlinedTextField(query, { query = it }, label = { Text(stringResource(R.string.directory_search)) },
                                    singleLine = true, modifier = Modifier.fillMaxWidth().padding(16.dp))
                            }
                            Row(Modifier.weight(1f)) {
                                val showList = wide || detail.isEmpty()
                                if (showList) LazyColumn(Modifier.weight(1f).fillMaxHeight()) {
                                    model.failure?.let { failure -> item("failure") {
                                        Section { row { Text(failure, modifier = Modifier.padding(16.dp), color = colors.red) }
                                            row { ButtonRow(stringResource(R.string.dismiss)) { model.failure = null } } }
                                    } }
                                    if (!model.tunnelUp && model.status.waves.isNotEmpty()) item("offline") {
                                        Text(stringResource(R.string.tunnel_off), modifier = Modifier.padding(16.dp), color = colors.secondary)
                                    }
                                    item("login") { LoginProgress(model) }
                                    if (wave == null) item("empty") {
                                        Text(stringResource(R.string.no_wave_yet), modifier = Modifier.padding(16.dp))
                                        TextButton(onClick = { destination = "settings" }) { Text(stringResource(R.string.join_header)) }
                                    } else when (destination) {
                                        "services" -> {
                                            val services = wave.services.filter { query.isBlank() || "${it.name} ${it.dnsName} ${it.url}".contains(query, ignoreCase = true) }
                                            item("scope") { Text(stringResource(R.string.service_scope), modifier = Modifier.padding(16.dp), style = MaterialTheme.typography.bodySmall) }
                                            if (!wave.enabled) item("paused") { Text(stringResource(R.string.paused), modifier = Modifier.padding(16.dp)) }
                                            if (services.isEmpty()) item("none") { Text(stringResource(R.string.no_services), modifier = Modifier.padding(16.dp)) }
                                            items(services, key = { "${wave.id}/${it.key}" }) { service ->
                                                Section {
                                                    row { ServiceRow(service) }
                                                    row { ButtonRow(stringResource(R.string.service_details)) { detail = "service:${service.key}" } }
                                                }
                                            }
                                        }
                                        "devices" -> {
                                            item("self") { Section(header = stringResource(R.string.this_device)) { row { CopyableRow(wave.dnsName.ifEmpty { wave.hostname }, wave.ipv4) } } }
                                            val peers = wave.peers.filter { query.isBlank() || "${it.hostname} ${it.dnsName} ${it.ipv4}".contains(query, ignoreCase = true) }
                                            if (peers.isEmpty()) item("none") { Text(stringResource(R.string.no_devices), modifier = Modifier.padding(16.dp)) }
                                            items(peers, key = { "${wave.id}/${it.key}" }) { peer ->
                                                Section { row { PeerRow(peer, model.tunnelUp && wave.enabled && wave.connected) }
                                                    row { ButtonRow(stringResource(R.string.device_details)) { detail = "device:${peer.key}" } } }
                                            }
                                        }
                                        "diagnostics" -> {
                                            item("wave") { WaveSection(wave, model.tunnelUp,
                                                onToggle = { model.setEnabled(wave, it) }, onLeave = { onLeave(wave) },
                                                onLoginAgain = { model.loginAgain(wave) }, onAddWave = { model.addWave(wave) },
                                                onCheck = { onCheck(wave) }, showDirectory = false, showManagement = false) }
                                            item("scope") { Text(stringResource(R.string.diagnostic_scope), modifier = Modifier.padding(16.dp)) }
                                            item("log") { Section { row { ButtonRow(stringResource(R.string.log), onClick = onOpenLog) } } }
                                        }
                                    }
                                }
                                if (detail.isNotEmpty() && wave != null) {
                                    val service = wave.services.firstOrNull { "service:${it.key}" == detail }
                                    val peer = wave.peers.firstOrNull { "device:${it.key}" == detail }
                                    if (service == null && peer == null) LaunchedEffect(detail) { detail = "" }
                                    else Column(Modifier.weight(1f).fillMaxHeight()) {
                                        TextButton(onClick = { detail = "" }) { Text(stringResource(R.string.close_details)) }
                                        DirectoryDetail(wave, service, peer, model.tunnelUp && wave.enabled && wave.connected)
                                    }
                                }
                            }
                        }
                    }
                }
                if (!wide) NavigationBar {
                    destinations.forEachIndexed { index, target ->
                        NavigationBarItem(selected = destination == target, onClick = { destination = target },
                            icon = { Icon(icons[index], null) }, label = { Text(stringResource(labels[index]), maxLines = 1, overflow = TextOverflow.Ellipsis) })
                    }
                }
            }
        }
    }
}

@Composable
private fun DirectoryDetail(wave: WaveStatus, service: ServiceStatus?, peer: PeerStatus?, live: Boolean) {
    val context = LocalContext.current
    val address = service?.url ?: peer?.dnsName?.ifEmpty { peer.ipv4 }.orEmpty()
    LazyColumn {
        item { Text(wave.label, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(16.dp)) }
        item { Section {
            if (service != null) {
                row { CopyableRow(service.name, service.dnsName) }
                row { CopyableRow(service.url, service.ipv4) }
                if (Uri.parse(service.url).scheme?.lowercase() in listOf("http", "https")) row {
                    ButtonRow(stringResource(R.string.open_service)) { openUrl(context, service.url) }
                }
            }
            if (peer != null) { row { CopyableRow(peer.hostname, peer.dnsName) }; row { PeerRow(peer, live) } }
            row { ButtonRow(stringResource(R.string.share_address)) {
                context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).apply {
                    type = "text/plain"; putExtra(Intent.EXTRA_TEXT, address)
                }, null))
            } }
        } }
        item { Text(stringResource(R.string.service_scope), modifier = Modifier.padding(16.dp)) }
    }
}
