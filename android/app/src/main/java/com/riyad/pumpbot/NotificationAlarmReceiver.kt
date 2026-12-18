package com.riyad.pumpbot

import android.Manifest
import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock

/**
 * Lightweight 1-minute wake receiver (NO 24/7 RAM foreground service).
 * Wakes briefly (~300ms) once per minute, checks creator-notify over HTTP,
 * posts a native Android notification if there is a new alert, schedules the
 * next 1-minute alarm, and exits immediately so Android can reclaim the process.
 */
class NotificationAlarmReceiver : BroadcastReceiver() {

    companion object {
        const val ACTION_POLL_ALARM = "com.riyad.pumpbot.ACTION_POLL_NOTIF_ALARM"
        private const val REQUEST_CODE = 4202
        private const val INTERVAL_MS = 60_000L // 1 minute

        private fun buildPendingIntent(context: Context): PendingIntent {
            val intent = Intent(context.applicationContext, NotificationAlarmReceiver::class.java).apply {
                action = ACTION_POLL_ALARM
            }
            return PendingIntent.getBroadcast(
                context.applicationContext,
                REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        }

        fun scheduleNext(context: Context) {
            val appCtx = context.applicationContext
            if (!AppPrefs.hasAnyPhoneNotificationsEnabled(appCtx)) {
                cancel(appCtx)
                return
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                appCtx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                cancel(appCtx)
                return
            }
            val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            val pi = buildPendingIntent(appCtx)
            val triggerAt = SystemClock.elapsedRealtime() + INTERVAL_MS

            try {
                val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
                if (canExact) {
                    am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
            } catch (_: SecurityException) {
                try {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } catch (_: Throwable) {
                }
            } catch (_: Throwable) {
            }
        }

        fun cancel(context: Context) {
            val appCtx = context.applicationContext
            val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            try {
                am.cancel(buildPendingIntent(appCtx))
            } catch (_: Throwable) {
            }
        }
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val appCtx = context.applicationContext
        val action = intent?.action ?: return

        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            if (AppPrefs.hasAnyPhoneNotificationsEnabled(appCtx)) {
                NotificationPollJobService.schedule(appCtx)
            }
            return
        }

        if (action != ACTION_POLL_ALARM) return

        if (!AppPrefs.hasAnyPhoneNotificationsEnabled(appCtx)) {
            cancel(appCtx)
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            appCtx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            cancel(appCtx)
            return
        }

        val pendingResult = goAsync()
        Thread({
            try {
                NotificationPollJobService.checkNow(appCtx, seedOnly = false)
            } finally {
                if (AppPrefs.hasAnyPhoneNotificationsEnabled(appCtx)) {
                    scheduleNext(appCtx)
                }
                try {
                    pendingResult.finish()
                } catch (_: Throwable) {
                }
            }
        }, "PumpBotNotifAlarm").start()
    }
}
