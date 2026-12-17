package com.riyad.pumpbot

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.widget.Toast
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Browser-only GitHub Releases updater (preserving v1.0.10–v1.0.13 behavior):
 * - Checks https://api.github.com/repos/riadsaleem/Pump-Bot/releases/latest
 * - If GitHub API rate-limits (403/429), automatically falls back to the public
 *   releases/latest redirect page so update checks never fail.
 * - Tapping "تحديث" opens the APK / release download directly in the browser.
 * - Manual check on latest version displays Toast: "أنت الآن في آخر تحديث".
 * - v1.0.27 promptness: auto-check on every cold start and on resume when the
 *   last auto-check was over 30 minutes ago (was 24h, so a same-day release
 *   could go unannounced). Dismissing a version with «لاحقاً» suppresses that
 *   same version for the rest of the day; a newer version alerts immediately.
 */
object AppUpdater {

    private const val RELEASES_API_URL =
        "https://api.github.com/repos/riadsaleem/Pump-Bot/releases/latest"
    private const val RELEASES_WEB_URL =
        "https://github.com/riadsaleem/Pump-Bot/releases/latest"
    private const val AUTO_CHECK_INTERVAL_MS = 30L * 60 * 1000L

    private val checking = AtomicBoolean(false)

    /** First auto-check after process start always runs (cold start). */
    @Volatile
    private var coldStartChecked = false

    /** Pure throttle logic (unit-testable): cold start always, else 30 min. */
    internal fun shouldAutoCheck(nowMs: Long, lastCheckMs: Long, coldStart: Boolean): Boolean =
        coldStart || lastCheckMs <= 0L || nowMs - lastCheckMs >= AUTO_CHECK_INTERVAL_MS

    /**
     * Pure dismissal logic (unit-testable): manual always shows; a version
     * dismissed today stays hidden today; any other (newer) version shows.
     */
    internal fun shouldShowUpdate(
        manual: Boolean,
        remoteVersion: String,
        dismissedVersion: String,
        dismissedAtMs: Long,
        dayStartMs: Long,
    ): Boolean {
        if (manual) return true
        if (dismissedVersion.isEmpty() || dismissedVersion != remoteVersion) return true
        return dismissedAtMs < dayStartMs
    }

    private fun startOfTodayMs(): Long {
        val cal = java.util.Calendar.getInstance()
        cal.set(java.util.Calendar.HOUR_OF_DAY, 0)
        cal.set(java.util.Calendar.MINUTE, 0)
        cal.set(java.util.Calendar.SECOND, 0)
        cal.set(java.util.Calendar.MILLISECOND, 0)
        return cal.timeInMillis
    }

    data class ReleaseInfo(
        val versionName: String,
        val versionCode: Int?,
        val notes: String,
        val downloadUrl: String,
    )

    fun checkForUpdate(activity: Activity, manual: Boolean) {
        val now = System.currentTimeMillis()
        if (!manual) {
            val coldStart = !coldStartChecked
            coldStartChecked = true
            val lastCheck = AppPrefs.getLastAutoUpdateCheckMs(activity)
            if (!shouldAutoCheck(now, lastCheck, coldStart)) return
        }
        if (!checking.compareAndSet(false, true)) {
            if (manual) {
                Toast.makeText(activity, "جارٍ فحص التحديثات بالفعل...", Toast.LENGTH_SHORT).show()
            }
            return
        }

        Thread({
            try {
                val release = fetchLatestReleaseWithFallback()
                if (!manual) {
                    AppPrefs.setLastAutoUpdateCheckMs(activity, System.currentTimeMillis())
                }
                if (release == null) {
                    if (manual) {
                        runOnUi(activity) {
                            Toast.makeText(activity, "أنت الآن في آخر تحديث", Toast.LENGTH_SHORT).show()
                        }
                    }
                    return@Thread
                }

                val (installedName, installedCode) = getInstalledVersion(activity)
                val isNewer = isRemoteNewer(
                    remoteName = release.versionName,
                    remoteCode = release.versionCode,
                    localName = installedName,
                    localCode = installedCode,
                )

                val show = isNewer && shouldShowUpdate(
                    manual = manual,
                    remoteVersion = release.versionName,
                    dismissedVersion = AppPrefs.getDismissedUpdateVersion(activity),
                    dismissedAtMs = AppPrefs.getDismissedUpdateMs(activity),
                    dayStartMs = startOfTodayMs(),
                )
                if (show) {
                    runOnUi(activity) {
                        showUpdatePrompt(activity, installedName, release)
                    }
                } else if (manual && !isNewer) {
                    runOnUi(activity) {
                        Toast.makeText(activity, "أنت الآن في آخر تحديث", Toast.LENGTH_SHORT).show()
                    }
                }
            } catch (_: Throwable) {
                if (manual) {
                    runOnUi(activity) {
                        Toast.makeText(
                            activity,
                            "تعذر فحص التحديثات. تحقق من الاتصال بالإنترنت.",
                            Toast.LENGTH_SHORT,
                        ).show()
                    }
                }
            } finally {
                checking.set(false)
            }
        }, "PumpBotUpdaterCheck").start()
    }

    fun getInstalledVersion(context: Context): Pair<String, Int> {
        return try {
            @Suppress("DEPRECATION")
            val info = context.packageManager.getPackageInfo(context.packageName, 0)
            val name = info.versionName ?: "1.0.14"
            @Suppress("DEPRECATION")
            val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode.toInt()
            } else {
                info.versionCode
            }
            name to code
        } catch (_: Throwable) {
            "1.0.14" to 15
        }
    }

    private fun fetchLatestReleaseWithFallback(): ReleaseInfo? {
        try {
            return fetchFromApi()
        } catch (_: Throwable) {
            // Fallback to public HTML redirect when GitHub API rate-limits
            return fetchFromPublicRedirect()
        }
    }

    private fun fetchFromApi(): ReleaseInfo? {
        val conn = (URL(RELEASES_API_URL).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            setRequestProperty("Accept", "application/vnd.github+json")
            setRequestProperty("User-Agent", "PumpBot-Android")
            connectTimeout = 10_000
            readTimeout = 10_000
            useCaches = false
        }
        try {
            val code = conn.responseCode
            if (code == HttpURLConnection.HTTP_NOT_FOUND) return null
            if (code != HttpURLConnection.HTTP_OK) throw IllegalStateException("HTTP $code")

            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val json = JSONObject(body)
            val tag = json.optString("tag_name", "").trim().removePrefix("v").removePrefix("V")
            if (tag.isEmpty()) return null

            val notes = json.optString("body", "").trim()
            val parsedCode = Regex("""(?i)version[_]?code\s*[:=]\s*(\d+)""")
                .find(notes)
                ?.groupValues
                ?.getOrNull(1)
                ?.toIntOrNull()

            val assets = json.optJSONArray("assets")
            var downloadUrl = json.optString("html_url", RELEASES_WEB_URL).trim()
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val asset = assets.optJSONObject(i) ?: continue
                    val name = asset.optString("name", "")
                    if (name.endsWith(".apk", ignoreCase = true)) {
                        val url = asset.optString("browser_download_url", "").trim()
                        if (url.startsWith("https://")) {
                            downloadUrl = url
                            break
                        }
                    }
                }
            }

            return ReleaseInfo(
                versionName = tag,
                versionCode = parsedCode,
                notes = notes.ifEmpty { "تحديث جديد متاح لتطبيق Pump Bot." },
                downloadUrl = downloadUrl,
            )
        } finally {
            conn.disconnect()
        }
    }

    private fun fetchFromPublicRedirect(): ReleaseInfo? {
        val conn = (URL(RELEASES_WEB_URL).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = false
            requestMethod = "GET"
            setRequestProperty("User-Agent", "PumpBot-Android")
            connectTimeout = 10_000
            readTimeout = 10_000
            useCaches = false
        }
        try {
            val code = conn.responseCode
            if (code !in listOf(301, 302, 303, 307, 308)) return null
            val location = conn.getHeaderField("Location") ?: return null
            val tag = location.substringAfterLast("/tag/", "").trim().removePrefix("v").removePrefix("V")
            if (tag.isEmpty()) return null
            return ReleaseInfo(
                versionName = tag,
                versionCode = null,
                notes = "يتوفر إصدار جديد ($tag). اضغط تحديث للتحميل من المتصفح.",
                downloadUrl = location,
            )
        } finally {
            conn.disconnect()
        }
    }

    internal fun isRemoteNewer(
        remoteName: String,
        remoteCode: Int?,
        localName: String,
        localCode: Int,
    ): Boolean {
        val cmp = compareSemVer(remoteName, localName)
        if (cmp != 0) return cmp > 0
        if (remoteCode != null && remoteCode > localCode) return true
        return false
    }

    internal fun compareSemVer(a: String, b: String): Int {
        val partsA = a.removePrefix("v").removePrefix("V").split(".").map {
            it.takeWhile { ch -> ch.isDigit() }.toIntOrNull() ?: 0
        }
        val partsB = b.removePrefix("v").removePrefix("V").split(".").map {
            it.takeWhile { ch -> ch.isDigit() }.toIntOrNull() ?: 0
        }
        val maxLen = maxOf(partsA.size, partsB.size)
        for (i in 0 until maxLen) {
            val va = partsA.getOrElse(i) { 0 }
            val vb = partsB.getOrElse(i) { 0 }
            if (va != vb) return va.compareTo(vb)
        }
        return 0
    }

    private fun showUpdatePrompt(activity: Activity, currentName: String, release: ReleaseInfo) {
        AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("يتوفر تحديث جديد (v${release.versionName})")
            .setMessage("الإصدار الحالي: v$currentName\nالإصدار الجديد: v${release.versionName}\n\n${release.notes}")
            .setPositiveButton("تحديث") { _, _ ->
                try {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(release.downloadUrl)))
                } catch (_: Throwable) {
                    Toast.makeText(activity, "تعذر فتح رابط التحديث في المتصفح.", Toast.LENGTH_SHORT).show()
                }
            }
            .setNegativeButton("لاحقاً") { _, _ ->
                AppPrefs.setDismissedUpdate(
                    activity, release.versionName, System.currentTimeMillis(),
                )
            }
            .setOnCancelListener {
                AppPrefs.setDismissedUpdate(
                    activity, release.versionName, System.currentTimeMillis(),
                )
            }
            .show()
    }

    private fun runOnUi(activity: Activity, block: () -> Unit) {
        activity.runOnUiThread {
            if (!activity.isFinishing && !activity.isDestroyed) {
                block()
            }
        }
    }
}
