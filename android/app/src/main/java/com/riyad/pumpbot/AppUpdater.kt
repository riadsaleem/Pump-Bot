package com.riyad.pumpbot

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean

/**
 * GitHub Releases In-App Auto-Updater (Adhkar-app pattern):
 * - Queries https://api.github.com/repos/riadsaleem/Pump-Bot/releases/latest
 * - Compares SemVer (tag_name) and optional versionCode in release notes against installed version
 * - Auto-checks at most once per 24 hours on launch, plus manual check from the 3-dots menu
 * - Downloads APK with live progress %, speed, and Range resume support
 * - Installs via FileProvider + REQUEST_INSTALL_PACKAGES and exits cleanly after launching installer
 * - Never downloads or installs without explicit user approval
 */
object AppUpdater {

    private const val RELEASES_API_URL =
        "https://api.github.com/repos/riadsaleem/Pump-Bot/releases/latest"
    private const val AUTO_CHECK_INTERVAL_MS = 24L * 60 * 60 * 1000L

    private val checking = AtomicBoolean(false)
    private val downloading = AtomicBoolean(false)

    data class ReleaseInfo(
        val versionName: String,
        val versionCode: Int?,
        val notes: String,
        val apkUrl: String,
        val apkSize: Long,
    )

    fun checkForUpdate(activity: Activity, manual: Boolean) {
        val now = System.currentTimeMillis()
        if (!manual) {
            val lastCheck = AppPrefs.getLastAutoUpdateCheckMs(activity)
            if (now - lastCheck < AUTO_CHECK_INTERVAL_MS) return
        }
        if (!checking.compareAndSet(false, true)) {
            if (manual) {
                Toast.makeText(activity, "جارٍ فحص التحديثات بالفعل...", Toast.LENGTH_SHORT).show()
            }
            return
        }
        if (manual) {
            Toast.makeText(activity, "جارٍ فحص التحديثات...", Toast.LENGTH_SHORT).show()
        }

        Thread({
            try {
                val release = fetchLatestRelease()
                if (!manual) {
                    AppPrefs.setLastAutoUpdateCheckMs(activity, System.currentTimeMillis())
                }
                if (release == null) {
                    if (manual) {
                        runOnUi(activity) {
                            Toast.makeText(activity, "لا توجد إصدارات منشورة بعد.", Toast.LENGTH_SHORT).show()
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

                if (isNewer) {
                    runOnUi(activity) {
                        showUpdatePrompt(activity, installedName, release)
                    }
                } else if (manual) {
                    runOnUi(activity) {
                        Toast.makeText(
                            activity,
                            "لديك أحدث إصدار بالفعل (v$installedName)",
                            Toast.LENGTH_SHORT,
                        ).show()
                    }
                }
            } catch (_: Throwable) {
                if (manual) {
                    runOnUi(activity) {
                        Toast.makeText(
                            activity,
                            "تعذر الاتصال بخادم التحديثات. تحقق من الإنترنت.",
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
            val name = info.versionName ?: "1.0.0"
            @Suppress("DEPRECATION")
            val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode.toInt()
            } else {
                info.versionCode
            }
            name to code
        } catch (_: Throwable) {
            "1.0.0" to 1
        }
    }

    private fun fetchLatestRelease(): ReleaseInfo? {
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

            val assets = json.optJSONArray("assets") ?: return null
            var apkUrl = ""
            var apkSize = 0L
            for (i in 0 until assets.length()) {
                val asset = assets.optJSONObject(i) ?: continue
                val name = asset.optString("name", "")
                if (name.endsWith(".apk", ignoreCase = true)) {
                    apkUrl = asset.optString("browser_download_url", "").trim()
                    apkSize = asset.optLong("size", 0L)
                    break
                }
            }
            if (!apkUrl.startsWith("https://")) return null

            return ReleaseInfo(
                versionName = tag,
                versionCode = parsedCode,
                notes = notes.ifEmpty { "تحديث جديد متاح لتطبيق Pump Bot." },
                apkUrl = apkUrl,
                apkSize = apkSize,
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
        if (remoteCode != null && remoteCode > localCode) return true
        return compareSemVer(remoteName, localName) > 0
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
            .setPositiveButton("تحديث الآن") { _, _ ->
                startResumableDownload(activity, release)
            }
            .setNegativeButton("لاحقاً", null)
            .show()
    }

    private fun startResumableDownload(activity: Activity, release: ReleaseInfo) {
        if (!downloading.compareAndSet(false, true)) return

        val cancelled = AtomicBoolean(false)
        val density = activity.resources.displayMetrics.density
        val pad = (20 * density).toInt()

        val container = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, (12 * density).toInt())
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }

        val statusTv = TextView(activity).apply {
            text = "جارٍ بدء التحميل..."
            textSize = 14f
            setTextColor(Color.WHITE)
            gravity = Gravity.START
        }

        val progressBar = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply {
                topMargin = (14 * density).toInt()
                bottomMargin = (8 * density).toInt()
            }
        }

        val speedTv = TextView(activity).apply {
            text = "0%  •  0 KB/s"
            textSize = 13f
            setTextColor(Color.parseColor("#F59E0B"))
            gravity = Gravity.START
        }

        container.addView(statusTv)
        container.addView(progressBar)
        container.addView(speedTv)

        val dialog = AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("تحميل التحديث v${release.versionName}")
            .setView(container)
            .setCancelable(false)
            .setNegativeButton("إلغاء") { d, _ ->
                cancelled.set(true)
                d.dismiss()
            }
            .show()

        Thread({
            var conn: HttpURLConnection? = null
            try {
                val baseCache = activity.externalCacheDir ?: activity.cacheDir
                val updatesDir = File(baseCache, "updates").apply { mkdirs() }
                val safeVer = release.versionName.replace(Regex("[^0-9A-Za-z._-]"), "_")
                val partFile = File(updatesDir, "Pump-Bot-$safeVer.apk.part")
                val finalFile = File(updatesDir, "Pump-Bot-$safeVer.apk")

                // If final APK already matches expected size, install directly
                if (finalFile.exists() && release.apkSize > 0 && finalFile.length() == release.apkSize) {
                    runOnUi(activity) {
                        dialog.dismiss()
                        installApkAndExit(activity, finalFile)
                    }
                    return@Thread
                }

                var existingBytes = if (partFile.exists()) partFile.length() else 0L
                conn = openRedirectableConnection(release.apkUrl, existingBytes)
                val responseCode = conn.responseCode
                val resumed = responseCode == HttpURLConnection.HTTP_PARTIAL && existingBytes > 0
                if (!resumed && responseCode != HttpURLConnection.HTTP_OK) {
                    throw IllegalStateException("HTTP $responseCode")
                }
                if (!resumed) {
                    existingBytes = 0L
                }

                val contentLen = conn.contentLengthLong
                val totalBytes = when {
                    resumed && contentLen > 0 -> existingBytes + contentLen
                    contentLen > 0 -> contentLen
                    release.apkSize > 0 -> release.apkSize
                    else -> -1L
                }

                var downloaded = existingBytes
                var lastUiAt = 0L
                var lastSpeedBytes = downloaded
                var lastSpeedAt = System.currentTimeMillis()
                var smoothedSpeedBps = 0.0

                conn.inputStream.use { input ->
                    FileOutputStream(partFile, resumed).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (!cancelled.get()) {
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            downloaded += read

                            val now = System.currentTimeMillis()
                            if (now - lastUiAt >= 200L) {
                                val dt = (now - lastSpeedAt).coerceAtLeast(1L)
                                val instantBps = ((downloaded - lastSpeedBytes) * 1000.0) / dt
                                smoothedSpeedBps = if (smoothedSpeedBps == 0.0) {
                                    instantBps
                                } else {
                                    smoothedSpeedBps * 0.65 + instantBps * 0.35
                                }
                                lastSpeedBytes = downloaded
                                lastSpeedAt = now
                                lastUiAt = now

                                val pct = if (totalBytes > 0) {
                                    ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 100)
                                } else 0
                                val dlMb = formatMb(downloaded)
                                val totMb = if (totalBytes > 0) formatMb(totalBytes) else "?"
                                val speedStr = formatSpeed(smoothedSpeedBps)

                                runOnUi(activity) {
                                    progressBar.isIndeterminate = totalBytes <= 0
                                    progressBar.progress = pct
                                    statusTv.text = "تم تحميل $dlMb / $totMb"
                                    speedTv.text = "$pct%  •  $speedStr"
                                }
                            }
                        }
                        output.flush()
                    }
                }

                if (cancelled.get()) {
                    // Keep .part file so the next attempt resumes from where it stopped
                    runOnUi(activity) {
                        Toast.makeText(activity, "تم إيقاف التحميل مؤقتاً (يمكن استئنافه لاحقاً)", Toast.LENGTH_SHORT).show()
                    }
                    return@Thread
                }

                if (finalFile.exists()) finalFile.delete()
                if (!partFile.renameTo(finalFile)) {
                    partFile.copyTo(finalFile, overwrite = true)
                    partFile.delete()
                }

                runOnUi(activity) {
                    dialog.dismiss()
                    installApkAndExit(activity, finalFile)
                }
            } catch (_: Throwable) {
                runOnUi(activity) {
                    dialog.dismiss()
                    Toast.makeText(
                        activity,
                        "تعذر إكمال التحميل. أعد المحاولة للاستئناف.",
                        Toast.LENGTH_LONG,
                    ).show()
                }
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {
                }
                downloading.set(false)
            }
        }, "PumpBotUpdaterDownload").start()
    }

    private fun openRedirectableConnection(urlStr: String, resumeFromByte: Long): HttpURLConnection {
        var currentUrl = urlStr
        var redirects = 0
        while (redirects < 6) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                requestMethod = "GET"
                setRequestProperty("User-Agent", "PumpBot-Android")
                if (resumeFromByte > 0) {
                    setRequestProperty("Range", "bytes=$resumeFromByte-")
                }
                connectTimeout = 15_000
                readTimeout = 20_000
                useCaches = false
            }
            val code = conn.responseCode
            if (code in listOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw IllegalStateException("Empty redirect")
                currentUrl = loc
                redirects++
                continue
            }
            return conn
        }
        throw IllegalStateException("Too many redirects")
    }

    private fun installApkAndExit(activity: Activity, apkFile: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("إذن تثبيت التطبيقات")
                .setMessage("يرجى السماح لتطبيق Pump Bot بتثبيت التحديثات من الإعدادات، ثم اضغط «تحديث الآن» مجدداً (الملف محمّل وجاهز).")
                .setPositiveButton("فتح الإعدادات") { _, _ ->
                    try {
                        val settingsIntent = Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:${activity.packageName}"),
                        )
                        activity.startActivity(settingsIntent)
                    } catch (_: Throwable) {
                    }
                }
                .setNegativeButton("إلغاء", null)
                .show()
            return
        }

        try {
            val apkUri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                apkFile,
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(installIntent)
            // Exit app cleanly after launching installer
            KeepAliveService.stop(activity)
            activity.finishAffinity()
        } catch (_: Throwable) {
            Toast.makeText(activity, "تعذر فتح مثبّت التحديث.", Toast.LENGTH_LONG).show()
        }
    }

    private fun formatMb(bytes: Long): String =
        String.format(Locale.US, "%.2f MB", bytes / (1024.0 * 1024.0))

    private fun formatSpeed(bytesPerSec: Double): String {
        return if (bytesPerSec >= 1024.0 * 1024.0) {
            String.format(Locale.US, "%.2f MB/s", bytesPerSec / (1024.0 * 1024.0))
        } else {
            String.format(Locale.US, "%.0f KB/s", (bytesPerSec / 1024.0).coerceAtLeast(0.0))
        }
    }

    private fun runOnUi(activity: Activity, block: () -> Unit) {
        activity.runOnUiThread {
            if (!activity.isFinishing && !activity.isDestroyed) {
                block()
            }
        }
    }
}
