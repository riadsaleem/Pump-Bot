package com.riyad.pumpbot

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Pure Firebase Cloud Messaging (FCM) receiver.
 * Wakes ONLY when Google Play Services delivers an instant push from our Render server
 * (< 0.3s latency), displays the native Pump Bot notification, and exits immediately.
 */
class PumpBotMessagingService : FirebaseMessagingService() {

    override fun onNewToken(token: String) {
        super.onNewToken(token)
        FcmSyncManager.syncToken(applicationContext, token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        super.onMessageReceived(message)
        val appCtx = applicationContext
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            appCtx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }

        val data = message.data
        val roundId = data["roundId"]?.trim().orEmpty()
        if (roundId.isEmpty()) return

        val seen = AppPrefs.getSeenNotifIds(appCtx)
        if (seen.contains(roundId)) return

        val creator = data["creator"]?.trim()?.removePrefix("@").orEmpty()
        val creatorNorm = data["creatorNorm"]?.trim()?.lowercase()
            ?.ifEmpty { creator.lowercase() }
            ?: creator.lowercase()

        val enabledCreators = AppPrefs.getPhoneCreators(appCtx)
        if (creatorNorm.isEmpty() || !enabledCreators.contains(creatorNorm)) {
            return
        }

        val botName = data["name"]?.trim().orEmpty().ifEmpty { "جولة جديدة" }
        val targetUrl = data["url"]?.trim().orEmpty()
            .ifEmpty { "https://bots.avsdex.com/round/$roundId" }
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
    }
}
