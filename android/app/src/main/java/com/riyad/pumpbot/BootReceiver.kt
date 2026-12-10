package com.riyad.pumpbot

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Restarts KeepAliveService after device reboot so Pump Bot preloads the
 * last saved page and tab before the user's first tap.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
            KeepAliveService.start(context)
        }
    }
}
