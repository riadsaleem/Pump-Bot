package com.riyad.pumpbot

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.os.Build
import android.webkit.CookieManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Lightweight OS-scheduled periodic JobService (NO 24/7 RAM foreground service,
 * NO battery-unrestricted permission required).
 *
 * Wakes briefly (~200ms) when Android schedules it with network available, checks
 * https://bots.avsdex.com/avs/v2/bots/creator-notify using the user's saved WebView
 * session cookie, posts a standard native Android notification for any new unread
 * creator alert, and exits immediately.
 */
class NotificationPollJobService : JobService() {

    companion object {
        private const val JOB_ID = 4201
        private const val CHANNEL_ID = "pumpbot_creator_alerts_v1"
        private const val NOTIFY_URL = "https://bots.avsdex.com/avs/v2/bots/creator-notify"
        private const val RENDER_STATUS_URL = "https://avs-pump-radar.onrender.com/api/pumpbot/status"
        const val EXTRA_TARGET_URL = "pumpbot_target_url"

        private fun toMs(ts: Long): Long {
            if (ts <= 0L) return 0L
            return if (ts > 1_000_000_000_000L) ts else ts * 1000L
        }

        fun schedule(context: Context) {
            val appCtx = context.applicationContext
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                appCtx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                cancel(appCtx)
                return
            }
            ensureChannel(appCtx)
            val js = appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
            val info = JobInfo.Builder(
                JOB_ID,
                ComponentName(appCtx, NotificationPollJobService::class.java),
            )
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15L * 60L * 1000L) // Android standard minimum 15m OS-managed window
                .setPersisted(true)
                .build()
            try {
                js.schedule(info)
            } catch (_: Throwable) {
            }
            NotificationAlarmReceiver.scheduleNext(appCtx)
            PumpBotAlertStreamService.start(appCtx)
        }

        fun cancel(context: Context) {
            val appCtx = context.applicationContext
            PumpBotAlertStreamService.stop(appCtx)
            NotificationAlarmReceiver.cancel(appCtx)
            val js = appCtx.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler
            try {
                js?.cancel(JOB_ID)
            } catch (_: Throwable) {
            }
        }

        fun ensureChannel(context: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "إشعارات Pump Bot",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = "إشعارات الجولات الجديدة من الصناع الذين تتابعهم"
                    enableVibration(true)
                    enableLights(true)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                }
                nm.createNotificationChannel(channel)
            }
        }

        /**
         * Fetches latest creator alerts once; if seedOnly == true, marks existing
         * alerts as seen so enabling notifications only alerts on NEW rounds.
         */
        fun checkNow(context: Context, seedOnly: Boolean = false) {
            val appCtx = context.applicationContext
            val globalEnabled = AppPrefs.isPhoneNotificationsEnabled(appCtx)
            val enabledCreators = AppPrefs.getPhoneCreators(appCtx)
            if (!seedOnly && !globalEnabled && enabledCreators.isEmpty()) return

            // Fallback check against Render's live WS buffer (works even when creator is set to phone-only / native=off)
            checkRenderRecentRounds(appCtx, seedOnly, globalEnabled, enabledCreators)

            val cookie = try {
                CookieManager.getInstance().getCookie("https://bots.avsdex.com")
            } catch (_: Throwable) {
                null
            }
            if (cookie.isNullOrBlank()) return

            var conn: HttpURLConnection? = null
            try {
                conn = (URL(NOTIFY_URL).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    setRequestProperty("Cookie", cookie)
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("User-Agent", "PumpBot-Android")
                    connectTimeout = 10_000
                    readTimeout = 10_000
                    useCaches = false
                }
                if (conn.responseCode != HttpURLConnection.HTTP_OK) return
                val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val json = JSONObject(body)
                if (json.optBoolean("ok", true) == false) return
                val alerts = json.optJSONArray("alerts") ?: return

                val lastAt = AppPrefs.getLastNotifiedAt(appCtx)
                val seen = AppPrefs.getSeenNotifIds(appCtx)
                val newlySeen = mutableListOf<String>()
                var maxCreatedAt = lastAt

                for (i in 0 until alerts.length()) {
                    val a = alerts.optJSONObject(i) ?: continue
                    val roundId = a.optString("round", "").trim()
                    val createdAt = toMs(a.optLong("createdAt", 0L))
                    val read = a.optBoolean("read", false)
                    if (createdAt > maxCreatedAt) maxCreatedAt = createdAt
                    if (roundId.isEmpty()) continue

                    if (seedOnly || lastAt == 0L) {
                        newlySeen.add(roundId)
                        continue
                    }

                    if (!read && !seen.contains(roundId) && createdAt > lastAt) {
                        val creator = a.optString("creator", "").trim()
                        val creatorNorm = creator.removePrefix("@").lowercase()
                        val allowedForCreator = globalEnabled ||
                            (creatorNorm.isNotEmpty() && enabledCreators.contains(creatorNorm))
                        if (!allowedForCreator) {
                            newlySeen.add(roundId)
                            continue
                        }
                        val botName = a.optString("name", "").trim().ifEmpty { "جولة جديدة" }
                        val creatorId = a.optString("creatorId", "").trim()
                        val newRound = a.optString("newRound", "").trim()
                        val labRound = a.optString("labRound", "").trim()

                        val targetPath = when {
                            newRound.isNotEmpty() -> "/round/$newRound"
                            labRound.isNotEmpty() -> "/round/$labRound"
                            creatorId.isNotEmpty() -> "/creator/$creatorId"
                            else -> "/"
                        }
                        val title = if (creator.isNotEmpty()) {
                            "@$creator فتح جولة جديدة"
                        } else {
                            "جولة جديدة من صانع تتابعه"
                        }
                        showNotification(
                            context = appCtx,
                            notifId = roundId.hashCode(),
                            title = title,
                            text = "$botName — اضغط للفتح في Pump Bot",
                            targetUrl = "https://bots.avsdex.com$targetPath",
                        )
                        newlySeen.add(roundId)
                    }
                }

                if (maxCreatedAt > lastAt) {
                    AppPrefs.setLastNotifiedAt(appCtx, maxCreatedAt)
                } else if (lastAt == 0L) {
                    AppPrefs.setLastNotifiedAt(appCtx, System.currentTimeMillis())
                }
                if (newlySeen.isNotEmpty()) {
                    AppPrefs.addSeenNotifIds(appCtx, newlySeen)
                }
            } catch (_: Throwable) {
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                }
            }
        }

        private fun checkRenderRecentRounds(
            appCtx: Context,
            seedOnly: Boolean,
            globalEnabled: Boolean,
            enabledCreators: Set<String>,
        ) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(RENDER_STATUS_URL).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    setRequestProperty("Accept", "application/json")
                    setRequestProperty("User-Agent", "PumpBot-Android")
                    connectTimeout = 8_000
                    readTimeout = 8_000
                    useCaches = false
                }
                if (conn.responseCode != HttpURLConnection.HTTP_OK) return
                val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val json = JSONObject(body)
                val recent = json.optJSONArray("recent") ?: return

                val lastAt = AppPrefs.getLastNotifiedAt(appCtx)
                val seen = AppPrefs.getSeenNotifIds(appCtx)
                val newlySeen = mutableListOf<String>()
                var maxTs = lastAt

                for (i in 0 until recent.length()) {
                    val r = recent.optJSONObject(i) ?: continue
                    val roundId = r.optString("roundId", r.optString("id", "")).trim()
                    if (roundId.isEmpty()) continue
                    val ts = toMs(r.optLong("timestamp", 0L))
                    if (ts > maxTs) maxTs = ts

                    if (seedOnly || lastAt == 0L) {
                        newlySeen.add(roundId)
                        continue
                    }
                    if (!seen.contains(roundId) && ts > lastAt) {
                        val creator = r.optString("creator", "").trim().removePrefix("@")
                        val creatorNorm = r.optString("creatorNorm", creator.lowercase()).trim().lowercase()
                        // Strictly alert ONLY for creators explicitly enabled for Phone notifications
                        val allowed = creatorNorm.isNotEmpty() && enabledCreators.contains(creatorNorm)
                        if (!allowed) {
                            newlySeen.add(roundId)
                            continue
                        }
                        val botName = r.optString("name", "").trim().ifEmpty { "جولة جديدة" }
                        val targetUrl = r.optString("url", "https://bots.avsdex.com/round/$roundId")
                        val title = if (creator.isNotEmpty()) "@$creator فتح جولة جديدة" else "جولة جديدة من صانع تتابعه"
                        showNotification(
                            context = appCtx,
                            notifId = roundId.hashCode(),
                            title = title,
                            text = "$botName — اضغط للفتح في Pump Bot",
                            targetUrl = targetUrl,
                        )
                        newlySeen.add(roundId)
                    }
                }
                if (maxTs > lastAt) AppPrefs.setLastNotifiedAt(appCtx, maxTs)
                if (newlySeen.isNotEmpty()) AppPrefs.addSeenNotifIds(appCtx, newlySeen)
            } catch (_: Throwable) {
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                }
            }
        }

        internal fun showNotification(
            context: Context,
            notifId: Int,
            title: String,
            text: String,
            targetUrl: String,
        ) {
            ensureChannel(context)
            val openIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                putExtra(EXTRA_TARGET_URL, targetUrl)
            }
            val pi = PendingIntent.getActivity(
                context,
                notifId,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )

            val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                Notification.Builder(context, CHANNEL_ID)
            } else {
                @Suppress("DEPRECATION")
                Notification.Builder(context).setPriority(Notification.PRIORITY_HIGH)
            }

            val largeIcon = try {
                BitmapFactory.decodeResource(context.resources, R.mipmap.ic_launcher)
            } catch (_: Throwable) {
                null
            }

            val notif = builder
                .setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(R.drawable.ic_stat_pumpbot)
                .apply {
                    if (largeIcon != null) setLargeIcon(largeIcon)
                    setColor(0xFFF97316.toInt())
                }
                .setContentIntent(pi)
                .setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .build()

            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            try {
                nm.notify(notifId, notif)
            } catch (_: Throwable) {
            }
        }
    }

    override fun onStartJob(params: JobParameters?): Boolean {
        if (!AppPrefs.hasAnyPhoneNotificationsEnabled(applicationContext)) {
            NotificationAlarmReceiver.cancel(applicationContext)
            return false
        }
        NotificationAlarmReceiver.scheduleNext(applicationContext)
        Thread({
            try {
                checkNow(applicationContext, seedOnly = false)
            } finally {
                jobFinished(params, false)
            }
        }, "PumpBotNotifJob").start()
        return true
    }

    override fun onStopJob(params: JobParameters?): Boolean = false
}
