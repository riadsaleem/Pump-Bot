package com.riyad.pumpbot

import android.content.Context
import android.content.SharedPreferences

/**
 * Local-only SharedPreferences store for display settings, last visited page/tab,
 * and update check timestamps. Never leaves the device.
 */
object AppPrefs {

    private const val PREFS_NAME = "pump_bot_prefs"

    const val DEFAULT_URL = "https://bots.avsdex.com/"
    const val DEFAULT_TAB = "Funding Bots"
    const val DEFAULT_TEXT_ZOOM = 75
    const val DEFAULT_PAGE_ZOOM = 90

    private const val KEY_TEXT_ZOOM = "text_zoom"
    private const val KEY_PAGE_ZOOM = "page_zoom"
    private const val KEY_DESKTOP_MODE = "desktop_mode"
    private const val KEY_LAST_URL = "last_url"
    private const val KEY_LAST_TAB = "last_tab"
    private const val KEY_LAST_AUTO_UPDATE_MS = "last_auto_update_ms"
    private const val KEY_DISMISSED_UPDATE_VERSION = "dismissed_update_version"
    private const val KEY_DISMISSED_UPDATE_MS = "dismissed_update_ms"
    private const val KEY_PHONE_NOTIF_ENABLED = "phone_notif_enabled"
    private const val KEY_PHONE_CREATORS = "phone_notif_creators"
    private const val KEY_LAST_NOTIF_AT = "last_notif_at"
    private const val KEY_SEEN_NOTIF_IDS = "seen_notif_ids"
    private const val KEY_FCM_TOKEN = "fcm_token"

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getTextZoom(context: Context): Int =
        prefs(context).getInt(KEY_TEXT_ZOOM, DEFAULT_TEXT_ZOOM).coerceIn(50, 150)

    fun setTextZoom(context: Context, value: Int) {
        prefs(context).edit().putInt(KEY_TEXT_ZOOM, value.coerceIn(50, 150)).apply()
    }

    fun getPageZoom(context: Context): Int =
        prefs(context).getInt(KEY_PAGE_ZOOM, DEFAULT_PAGE_ZOOM).coerceIn(50, 150)

    fun setPageZoom(context: Context, value: Int) {
        prefs(context).edit().putInt(KEY_PAGE_ZOOM, value.coerceIn(50, 150)).apply()
    }

    fun isDesktopMode(context: Context): Boolean =
        prefs(context).getBoolean(KEY_DESKTOP_MODE, false)

    fun setDesktopMode(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_DESKTOP_MODE, enabled).apply()
    }

    fun getLastUrl(context: Context): String =
        prefs(context).getString(KEY_LAST_URL, DEFAULT_URL) ?: DEFAULT_URL

    fun setLastUrl(context: Context, url: String) {
        prefs(context).edit().putString(KEY_LAST_URL, url).apply()
    }

    fun getLastTab(context: Context): String =
        prefs(context).getString(KEY_LAST_TAB, DEFAULT_TAB) ?: DEFAULT_TAB

    fun setLastTab(context: Context, tabName: String) {
        prefs(context).edit().putString(KEY_LAST_TAB, tabName).apply()
    }

    fun getLastAutoUpdateCheckMs(context: Context): Long =
        prefs(context).getLong(KEY_LAST_AUTO_UPDATE_MS, 0L)

    fun setLastAutoUpdateCheckMs(context: Context, ms: Long) {
        prefs(context).edit().putLong(KEY_LAST_AUTO_UPDATE_MS, ms).apply()
    }

    /** Version the user dismissed with «لاحقاً», and when (v1.0.27). */
    fun getDismissedUpdateVersion(context: Context): String =
        prefs(context).getString(KEY_DISMISSED_UPDATE_VERSION, "") ?: ""

    fun getDismissedUpdateMs(context: Context): Long =
        prefs(context).getLong(KEY_DISMISSED_UPDATE_MS, 0L)

    fun setDismissedUpdate(context: Context, versionName: String, ms: Long) {
        prefs(context).edit()
            .putString(KEY_DISMISSED_UPDATE_VERSION, versionName)
            .putLong(KEY_DISMISSED_UPDATE_MS, ms)
            .apply()
    }

    fun isPhoneNotificationsEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_PHONE_NOTIF_ENABLED, false)

    fun setPhoneNotificationsEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_PHONE_NOTIF_ENABLED, enabled).apply()
    }

    fun getPhoneCreators(context: Context): Set<String> =
        prefs(context).getStringSet(KEY_PHONE_CREATORS, emptySet())?.toSet() ?: emptySet()

    fun isCreatorPhoneEnabled(context: Context, creator: String): Boolean {
        val clean = creator.trim().removePrefix("@").lowercase()
        if (clean.isEmpty()) return false
        return getPhoneCreators(context).contains(clean)
    }

    fun setCreatorPhoneEnabled(context: Context, creator: String, enabled: Boolean) {
        val clean = creator.trim().removePrefix("@").lowercase()
        if (clean.isEmpty()) return
        val cur = getPhoneCreators(context).toMutableSet()
        if (enabled) cur.add(clean) else cur.remove(clean)
        prefs(context).edit()
            .putStringSet(KEY_PHONE_CREATORS, cur)
            .putBoolean(KEY_PHONE_NOTIF_ENABLED, false)
            .apply()
    }

    fun clearAllPhoneNotifications(context: Context) {
        prefs(context).edit()
            .putStringSet(KEY_PHONE_CREATORS, emptySet())
            .putBoolean(KEY_PHONE_NOTIF_ENABLED, false)
            .apply()
    }

    fun hasAnyPhoneNotificationsEnabled(context: Context): Boolean =
        getPhoneCreators(context).isNotEmpty()

    fun getLastNotifiedAt(context: Context): Long =
        prefs(context).getLong(KEY_LAST_NOTIF_AT, 0L)

    fun setLastNotifiedAt(context: Context, ts: Long) {
        prefs(context).edit().putLong(KEY_LAST_NOTIF_AT, ts).apply()
    }

    fun getSeenNotifIds(context: Context): Set<String> =
        prefs(context).getStringSet(KEY_SEEN_NOTIF_IDS, emptySet())?.toSet() ?: emptySet()

    fun addSeenNotifIds(context: Context, ids: Collection<String>) {
        if (ids.isEmpty()) return
        val merged = getSeenNotifIds(context).toMutableList()
        for (id in ids) {
            if (!merged.contains(id)) merged.add(id)
        }
        val trimmed = if (merged.size > 100) merged.takeLast(100).toSet() else merged.toSet()
        prefs(context).edit().putStringSet(KEY_SEEN_NOTIF_IDS, trimmed).apply()
    }

    fun getFcmToken(context: Context): String =
        prefs(context).getString(KEY_FCM_TOKEN, "") ?: ""

    fun setFcmToken(context: Context, token: String) {
        prefs(context).edit().putString(KEY_FCM_TOKEN, token.trim()).apply()
    }
}
