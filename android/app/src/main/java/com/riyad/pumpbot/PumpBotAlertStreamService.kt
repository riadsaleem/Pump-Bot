package com.riyad.pumpbot

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.IBinder
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Ultra-lightweight sub-second SSE alert listener (NO WebView in RAM).
 * Connects to https://avs-pump-radar.onrender.com/api/pumpbot/stream which watches
 * wss://bots.avsdex.com/avs/v2/pb2/socket 24/7 and pushes new creator funding rounds
 * in a fraction of a second, with automatic catch-up (?since=...) so no alert is missed.
 */
class PumpBotAlertStreamService : Service() {

    companion object {
        private const val STREAM_BASE_URL = "https://avs-pump-radar.onrender.com/api/pumpbot/stream"
        private const val STATUS_CHANNEL_ID = "pumpbot_stream_status_v1"
        private const val FOREGROUND_NOTIF_ID = 4209

        fun start(context: Context) {
            val appCtx = context.applicationContext
            if (!AppPrefs.hasAnyPhoneNotificationsEnabled(appCtx)) {
                stop(appCtx)
                return
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                appCtx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
            ) {
                stop(appCtx)
                return
            }
            val intent = Intent(appCtx, PumpBotAlertStreamService::class.java)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    appCtx.startForegroundService(intent)
                } else {
                    appCtx.startService(intent)
                }
            } catch (_: Throwable) {
            }
        }

        fun stop(context: Context) {
            val appCtx = context.applicationContext
            try {
                appCtx.stopService(Intent(appCtx, PumpBotAlertStreamService::class.java))
            } catch (_: Throwable) {
            }
        }
    }

    private val running = AtomicBoolean(false)
    @Volatile
    private var activeConn: HttpURLConnection? = null
    private var workerThread: Thread? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureStatusChannel()
        registerNetworkWatcher()
    }

    private fun registerNetworkWatcher() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                // Immediately interrupt stale socket/sleep when Wi-Fi <-> 4G switches
                try {
                    activeConn?.disconnect()
                } catch (_: Throwable) {
                }
            }
        }
        try {
            cm.registerDefaultNetworkCallback(cb)
            networkCallback = cb
        } catch (_: Throwable) {
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!AppPrefs.hasAnyPhoneNotificationsEnabled(applicationContext)) {
            stopSelf()
            return START_NOT_STICKY
        }
        val notif = buildForegroundNotification()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    FOREGROUND_NOTIF_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
                )
            } else {
                startForeground(FOREGROUND_NOTIF_ID, notif)
            }
        } catch (_: Throwable) {
            stopSelf()
            return START_NOT_STICKY
        }

        if (running.compareAndSet(false, true)) {
            workerThread = Thread({ runSseLoop() }, "PumpBotSseStream").apply {
                isDaemon = true
                start()
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        running.set(false)
        networkCallback?.let { cb ->
            try {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                cm?.unregisterNetworkCallback(cb)
            } catch (_: Throwable) {
            }
        }
        networkCallback = null
        try {
            activeConn?.disconnect()
        } catch (_: Throwable) {
        }
        activeConn = null
        workerThread?.interrupt()
        workerThread = null
        super.onDestroy()
    }

    private fun ensureStatusChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val ch = NotificationChannel(
                STATUS_CHANNEL_ID,
                "خدمة الإشعارات الفورية",
                NotificationManager.IMPORTANCE_MIN,
            ).apply {
                description = "اتصال خفيف لاستقبال إشعارات الجولات في جزء من الثانية"
                setShowBadge(false)
                enableLights(false)
                enableVibration(false)
                setSound(null, null)
            }
            nm.createNotificationChannel(ch)
        }
    }

    private fun buildForegroundNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pi = PendingIntent.getActivity(
            this,
            FOREGROUND_NOTIF_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, STATUS_CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this).setPriority(Notification.PRIORITY_MIN)
        }
        return builder
            .setContentTitle("Pump Bot — الإشعارات الفورية مفعّلة")
            .setContentText("متصل لاستقبال الجولات الجديدة لحظياً")
            .setSmallIcon(R.drawable.ic_stat_pumpbot)
            .setColor(0xFFF97316.toInt())
            .setOngoing(true)
            .setContentIntent(pi)
            .build()
    }

    private fun runSseLoop() {
        var backoffMs = 2_000L
        var lastEventTs = AppPrefs.getLastNotifiedAt(applicationContext).let {
            if (it > 0L) it else System.currentTimeMillis()
        }

        while (running.get()) {
            if (!AppPrefs.hasAnyPhoneNotificationsEnabled(applicationContext)) {
                stopSelf()
                return
            }

            var conn: HttpURLConnection? = null
            try {
                val urlStr = "$STREAM_BASE_URL?since=$lastEventTs"
                conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    setRequestProperty("Accept", "text/event-stream")
                    setRequestProperty("Cache-Control", "no-cache")
                    setRequestProperty("User-Agent", "PumpBot-Android-SSE")
                    connectTimeout = 15_000
                    readTimeout = 45_000 // server sends keepalive every 20s
                    useCaches = false
                }
                activeConn = conn

                if (conn.responseCode != HttpURLConnection.HTTP_OK) {
                    throw RuntimeException("HTTP ${conn.responseCode}")
                }

                backoffMs = 2_000L
                val reader = BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8))
                var currentEvent = ""
                val dataBuf = StringBuilder()

                while (running.get()) {
                    val line = reader.readLine() ?: break
                    when {
                        line.startsWith(":") -> {
                            // keepalive comment
                        }
                        line.startsWith("event:") -> {
                            currentEvent = line.substring(6).trim()
                        }
                        line.startsWith("data:") -> {
                            if (dataBuf.isNotEmpty()) dataBuf.append('\n')
                            dataBuf.append(line.substring(5).trim())
                        }
                        line.isEmpty() -> {
                            if (dataBuf.isNotEmpty()) {
                                if (currentEvent == "round" || currentEvent.isEmpty()) {
                                    val ts = handleRoundJson(dataBuf.toString())
                                    if (ts > lastEventTs) lastEventTs = ts
                                }
                                dataBuf.setLength(0)
                            }
                            currentEvent = ""
                        }
                    }
                }
            } catch (_: InterruptedException) {
                return
            } catch (_: Throwable) {
                // reconnect with backoff
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                }
                if (activeConn === conn) activeConn = null
            }

            if (!running.get()) break
            try {
                Thread.sleep(backoffMs)
            } catch (_: InterruptedException) {
                return
            }
            backoffMs = (backoffMs * 2L).coerceAtMost(20_000L)
        }
    }

    private fun handleRoundJson(raw: String): Long {
        val appCtx = applicationContext
        return try {
            val obj = JSONObject(raw)
            val roundId = obj.optString("roundId", obj.optString("id", "")).trim()
            if (roundId.isEmpty()) return 0L
            val ts = obj.optLong("timestamp", System.currentTimeMillis())

            val seen = AppPrefs.getSeenNotifIds(appCtx)
            if (seen.contains(roundId)) return ts

            val creator = obj.optString("creator", "").trim().removePrefix("@")
            val creatorNorm = obj.optString("creatorNorm", creator.lowercase()).trim().lowercase()
            val enabledCreators = AppPrefs.getPhoneCreators(appCtx)

            // Strictly alert ONLY for creators the user explicitly enabled Phone notifications for!
            val allowed = creatorNorm.isNotEmpty() && enabledCreators.contains(creatorNorm)
            if (!allowed) {
                return ts
            }

            val botName = obj.optString("name", "").trim().ifEmpty { "جولة جديدة" }
            val targetUrl = obj.optString("url", "https://bots.avsdex.com/round/$roundId")
            val title = if (creator.isNotEmpty()) {
                "@$creator فتح جولة جديدة"
            } else {
                "جولة جديدة من صانع تتابعه"
            }

            NotificationPollJobService.showNotification(
                context = appCtx,
                notifId = roundId.hashCode(),
                title = title,
                text = "$botName — اضغط للفتح في Pump Bot",
                targetUrl = targetUrl,
            )

            AppPrefs.addSeenNotifIds(appCtx, listOf(roundId))
            val prevAt = AppPrefs.getLastNotifiedAt(appCtx)
            if (ts > prevAt) AppPrefs.setLastNotifiedAt(appCtx, ts)
            ts
        } catch (_: Throwable) {
            0L
        }
    }
}
