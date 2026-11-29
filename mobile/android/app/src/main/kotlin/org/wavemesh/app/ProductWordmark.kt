package org.wavemesh.app

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp

/** Transparent artwork: Android selects white wave from the night resource in dark mode. */
@Composable
fun ProductWordmark(modifier: Modifier = Modifier) {
    Image(painterResource(R.drawable.wordmark), contentDescription = "wavemesh", modifier = modifier.width(160.dp))
}
