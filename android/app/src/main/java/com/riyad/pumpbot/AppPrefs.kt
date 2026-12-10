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
}
