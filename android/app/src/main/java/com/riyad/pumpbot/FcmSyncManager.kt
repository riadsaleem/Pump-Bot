package com.riyad.pumpbot

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.job.JobScheduler
import android.content.Context
import android.content.Intent
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Syncs this phone's Firebase Cloud Messaging (FCM) token + selected creator handles
 * to https://avs-pump-radar.onrender.com/api/pumpbot/register.
 *
 * Zero background alarms, zero foreground service, zero RAM when closed — identical to
 * Binance / WhatsApp / Telegram push delivery.
 */
object FcmSyncManager {

    private const val REGISTER_URL = "https://avs-pump-radar.onrender.com/api/pumpbot/register"
    private const val LEGACY_JOB_ID = 4201
    private const val LEGACY_ALARM_REQ_CODE = 4202
    private const val LEGACY_ALARM_ACTION = "com.riyad.pumpbot.ACTION_POLL_NOTIF_ALARM"

    fun cancelLegacyBackgroundPolling(context: Context) {
        val appCtx = context.applicationContext
        try {
            val js = appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler
            js?.cancel(LEGACY_JOB_ID)
        } catch (_: Throwable) {
        }
        try {
            val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            val intent = Intent(LEGACY_ALARM_ACTION).setPackage(appCtx.packageName)
            val pi = PendingIntent.getBroadcast(
                appCtx,
                LEGACY_ALARM_REQ_CODE,
                intent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
            )
            if (pi != null) {
                am?.cancel(pi)
                pi.cancel()
            }
        } catch (_: Throwable) {
        }
    }

    fun syncNow(context: Context) {
        val appCtx = context.applicationContext
        cancelLegacyBackgroundPolling(appCtx)
        NotificationPollJobService.ensureChannel(appCtx)

        try {
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                val token = if (task.isSuccessful) {
                    task.result?.trim().orEmpty()
                } else {
                    AppPrefs.getFcmToken(appCtx)
                }
                if (token.isNotEmpty()) {
                    AppPrefs.setFcmToken(appCtx, token)
                    postRegistrationAsync(appCtx, token)
                }
            }
        } catch (_: Throwable) {
            val cached = AppPrefs.getFcmToken(appCtx)
            if (cached.isNotEmpty()) {
                postRegistrationAsync(appCtx, cached)
            }
        }
    }

    fun syncToken(context: Context, token: String) {
        val appCtx = context.applicationContext
        val clean = token.trim()
        if (clean.isEmpty()) return
        AppPrefs.setFcmToken(appCtx, clean)
        postRegistrationAsync(appCtx, clean)
    }

    private fun postRegistrationAsync(appCtx: Context, token: String) {
        val creators = AppPrefs.getPhoneCreators(appCtx)
        Thread({
            var conn: HttpURLConnection? = null
            try {
                val arr = JSONArray()
                for (c in creators) arr.put(c)
                val body = JSONObject()
                    .put("token", token)
                    .put("creators", arr)
                    .toString()
                    .toByteArray(Charsets.UTF_8)

                conn = (URL(REGISTER_URL).openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("User-Agent", "PumpBot-Android-FCM")
                    connectTimeout = 12_000
                    readTimeout = 12_000
                    useCaches = false
                }
                conn.outputStream.use { it.write(body) }
                conn.responseCode
            } catch (_: Throwable) {
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                }
            }
        }, "PumpBotFcmSync").start()
    }
}
