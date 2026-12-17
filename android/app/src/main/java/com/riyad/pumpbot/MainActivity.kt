package com.riyad.pumpbot

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowInsets
import android.webkit.CookieManager
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast

/**
 * Main Activity for Pump Bot (https://bots.avsdex.com/) — exact v1.0.13 UI & lifecycle
 * + native All Rounds mode on top of the real My Positions page.
 */
class MainActivity : Activity(), WebViewHolder.UiListener {

    private lateinit var webViewContainer: FrameLayout
    private lateinit var progressBar: ProgressBar
    private lateinit var splashView: View
    private lateinit var displayMenuButton: TextView
    private lateinit var displayPanel: View
    private lateinit var textZoomValue: TextView
    private lateinit var pageZoomValue: TextView
    private lateinit var desktopModeState: TextView
    private lateinit var desktopModeSwitch: Switch

    private var overlayVisible = false
    private val overlayHandler = Handler(Looper.getMainLooper())
    private val hideOverlayRunnable = Runnable { hideSplash() }

    companion object {
        private const val OVERLAY_HIDE_TIMEOUT_MS = 8_000L
        private const val OVERLAY_FADE_MS = 200L
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val root = findViewById<FrameLayout>(R.id.root)
        webViewContainer = findViewById(R.id.webview_container)
        progressBar = findViewById(R.id.progress_bar)
        splashView = findViewById(R.id.splash_layer)
        displayMenuButton = findViewById(R.id.display_menu_button)
        displayPanel = findViewById(R.id.display_panel)
        textZoomValue = findViewById(R.id.text_zoom_value)
        pageZoomValue = findViewById(R.id.page_zoom_value)
        desktopModeState = findViewById(R.id.desktop_mode_state)
        desktopModeSwitch = findViewById(R.id.desktop_mode_switch)

        setupDisplayPanel()

        root.setOnApplyWindowInsetsListener { v, insets ->
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bars = insets.getInsets(
                    WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
                )
                val ime = insets.getInsets(WindowInsets.Type.ime())
                v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            } else {
                @Suppress("DEPRECATION")
                v.setPadding(
                    insets.systemWindowInsetLeft,
                    insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight,
                    insets.systemWindowInsetBottom,
                )
            }
            insets
        }
        root.requestApplyInsets()

        WebViewHolder.setUiListener(this)
        WebViewHolder.setActivity(this)
        WebViewHolder.getOrCreate(applicationContext)
        WebViewHolder.attachTo(webViewContainer)

        val targetUrl = intent?.getStringExtra(NotificationPollJobService.EXTRA_TARGET_URL)
        when {
            !targetUrl.isNullOrBlank() -> {
                showSplash()
                WebViewHolder.openUrl(targetUrl)
            }
            savedInstanceState != null -> {
                if (!WebViewHolder.restoreState(savedInstanceState)) {
                    showSplash()
                    WebViewHolder.loadLastOrHome()
                }
            }
            else -> {
                showSplash()
                WebViewHolder.loadLastOrHome()
            }
        }
    }

    private fun setupDisplayPanel() {
        refreshPanelState()

        displayMenuButton.setOnClickListener {
            if (displayPanel.visibility == View.VISIBLE) {
                displayPanel.visibility = View.GONE
            } else {
                refreshPanelState()
                displayPanel.visibility = View.VISIBLE
            }
        }

        findViewById<Button>(R.id.text_zoom_minus).setOnClickListener {
            val next = (AppPrefs.getTextZoom(this) - 5).coerceIn(50, 150)
            AppPrefs.setTextZoom(this, next)
            WebViewHolder.applyTextZoom(next)
            refreshPanelState()
        }

        findViewById<Button>(R.id.text_zoom_plus).setOnClickListener {
            val next = (AppPrefs.getTextZoom(this) + 5).coerceIn(50, 150)
            AppPrefs.setTextZoom(this, next)
            WebViewHolder.applyTextZoom(next)
            refreshPanelState()
        }

        findViewById<Button>(R.id.page_zoom_minus).setOnClickListener {
            val next = (AppPrefs.getPageZoom(this) - 5).coerceIn(50, 150)
            AppPrefs.setPageZoom(this, next)
            WebViewHolder.applyPageZoom(next)
            refreshPanelState()
        }

        findViewById<Button>(R.id.page_zoom_plus).setOnClickListener {
            val next = (AppPrefs.getPageZoom(this) + 5).coerceIn(50, 150)
            AppPrefs.setPageZoom(this, next)
            WebViewHolder.applyPageZoom(next)
            refreshPanelState()
        }

        desktopModeSwitch.setOnCheckedChangeListener { _, checked ->
            if (AppPrefs.isDesktopMode(this) != checked) {
                AppPrefs.setDesktopMode(this, checked)
                WebViewHolder.applyDesktopMode(checked, reload = true)
                refreshPanelState()
            }
        }

        findViewById<Button>(R.id.display_check_update).setOnClickListener {
            displayPanel.visibility = View.GONE
            AppUpdater.checkForUpdate(this, manual = true)
        }

        findViewById<Button>(R.id.display_reset).setOnClickListener {
            AppPrefs.setTextZoom(this, AppPrefs.DEFAULT_TEXT_ZOOM)
            AppPrefs.setPageZoom(this, AppPrefs.DEFAULT_PAGE_ZOOM)
            WebViewHolder.applyTextZoom(AppPrefs.DEFAULT_TEXT_ZOOM)
            WebViewHolder.applyPageZoom(AppPrefs.DEFAULT_PAGE_ZOOM)
            if (AppPrefs.isDesktopMode(this)) {
                AppPrefs.setDesktopMode(this, false)
                WebViewHolder.applyDesktopMode(false, reload = true)
            }
            refreshPanelState()
        }

        findViewById<Button>(R.id.display_close).setOnClickListener {
            displayPanel.visibility = View.GONE
        }
    }

    private fun refreshPanelState() {
        textZoomValue.text = "${AppPrefs.getTextZoom(this)}%"
        pageZoomValue.text = "${AppPrefs.getPageZoom(this)}%"
        val desktop = AppPrefs.isDesktopMode(this)
        desktopModeSwitch.isChecked = desktop
        desktopModeState.text = getString(
            if (desktop) R.string.display_desktop_on else R.string.display_desktop_off
        )
    }

    private fun showSplash() {
        splashView.visibility = View.VISIBLE
        overlayVisible = true
        overlayHandler.postDelayed(hideOverlayRunnable, OVERLAY_HIDE_TIMEOUT_MS)
    }

    private fun hideSplash() {
        if (!overlayVisible) return
        overlayVisible = false
        overlayHandler.removeCallbacks(hideOverlayRunnable)
        if (splashView.visibility == View.VISIBLE) {
            splashView.animate()
                .alpha(0f)
                .setDuration(OVERLAY_FADE_MS)
                .withEndAction {
                    splashView.visibility = View.GONE
                    splashView.alpha = 1f
                }
                .start()
        }
    }

    override fun onProgressChanged(progress: Int) {
        if (progress < 100) {
            progressBar.visibility = View.VISIBLE
            progressBar.progress = progress
        } else {
            progressBar.visibility = View.GONE
        }
    }

    override fun onPageFinished() {
        hideSplash()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val targetUrl = intent.getStringExtra(NotificationPollJobService.EXTRA_TARGET_URL)
        if (!targetUrl.isNullOrBlank()) {
            WebViewHolder.openUrl(targetUrl)
        }
    }

    fun enablePhoneNotificationsWithPermission() {
        AppPrefs.setPhoneNotificationsEnabled(this, true)
        ensurePhoneNotifPermissionAndSchedule(showToast = true)
    }

    fun ensurePhoneNotifPermissionAndSchedule(showToast: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 3001)
            return
        }
        activatePhoneNotifications(showToast)
    }

    private fun activatePhoneNotifications(showToast: Boolean = true) {
        CookieManager.getInstance().flush()
        NotificationPollJobService.schedule(this)
        Thread({ NotificationPollJobService.checkNow(this, seedOnly = true) }, "PumpBotNotifSeed").start()
        if (showToast) {
            Toast.makeText(this, "تم تفعيل إشعارات الهاتف الرسمية 🔔", Toast.LENGTH_SHORT).show()
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 3001) {
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                activatePhoneNotifications(showToast = true)
            } else {
                AppPrefs.setPhoneNotificationsEnabled(this, false)
                NotificationPollJobService.cancel(this)
                Toast.makeText(this, "يرجى السماح بإذن الإشعارات لتفعيل إشعارات الهاتف.", Toast.LENGTH_LONG).show()
            }
        }
    }

    override fun onResume() {
        super.onResume()
        WebViewHolder.setUiListener(this)
        WebViewHolder.setActivity(this)
        if (!WebViewHolder.isAlive) {
            WebViewHolder.getOrCreate(applicationContext)
            WebViewHolder.attachTo(webViewContainer)
            showSplash()
            WebViewHolder.loadLastOrHome()
        }
        WebViewHolder.onResume()
        if (AppPrefs.hasAnyPhoneNotificationsEnabled(this)) {
            NotificationPollJobService.schedule(this)
        }
        AppUpdater.checkForUpdate(this, manual = false)
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        WebViewHolder.onPause()
        super.onPause()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        WebViewHolder.saveState(outState)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == WebViewHolder.FILE_CHOOSER_REQUEST) {
            WebViewHolder.deliverFileChooserResult(resultCode, data)
        }
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (displayPanel.visibility == View.VISIBLE) {
            displayPanel.visibility = View.GONE
            return
        }
        if (WebViewHolder.closeAllRoundsIfOpen()) {
            return
        }
        if (WebViewHolder.canGoBack()) {
            WebViewHolder.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        overlayHandler.removeCallbacks(hideOverlayRunnable)
        WebViewHolder.cancelFileChooser()
        WebViewHolder.clearUiListener(this)
        WebViewHolder.clearActivity(this)
        WebViewHolder.destroy()
        super.onDestroy()
    }
}
