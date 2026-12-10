package com.riyad.pumpbot

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup
import android.view.Window
import android.view.WindowInsets
import android.webkit.CookieManager
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.SeekBar
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import java.io.File
import java.io.FileOutputStream
import kotlin.math.abs

/**
 * Main Activity for Pump Bot (https://bots.avsdex.com/).
 *
 * - Retained live WebView in RAM via [KeepAliveService] for 0ms resume from recents.
 * - Instant snapshot/splash overlay on cold starts.
 * - Sleek 3-dots floating menu (tappable + draggable) providing browser-like:
 *   • Text Size slider (default 75%)
 *   • Web Page Zoom slider (default 90%)
 *   • Desktop Mode toggle ("عرض ككمبيوتر")
 *   • Page reload & reset zoom
 *   • Manual GitHub Releases update check ("فحص التحديثات")
 */
class MainActivity : Activity(), WebViewHolder.UiListener {

    private lateinit var pullToRefresh: PullToRefreshLayout
    private lateinit var webViewContainer: FrameLayout
    private lateinit var progressBar: ProgressBar
    private lateinit var snapshotView: ImageView
    private lateinit var splashView: View
    private lateinit var moreMenuButton: ImageButton

    private var overlayVisible = false
    private val overlayHandler = Handler(Looper.getMainLooper())
    private val hideOverlayRunnable = Runnable { hideOverlay() }

    companion object {
        private const val SNAPSHOT_FILE = "pumpbot_snapshot.jpg"
        private const val SNAPSHOT_MAX_WIDTH = 1080
        private const val SNAPSHOT_JPEG_QUALITY = 80
        private const val OVERLAY_HIDE_TIMEOUT_MS = 10_000L
        private const val OVERLAY_FADE_MS = 220L
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1001)
        }

        val root = findViewById<FrameLayout>(R.id.root)
        pullToRefresh = findViewById(R.id.pull_to_refresh)
        webViewContainer = findViewById(R.id.webview_container)
        progressBar = findViewById(R.id.progress_bar)
        snapshotView = findViewById(R.id.snapshot_image)
        splashView = findViewById(R.id.splash_layer)
        moreMenuButton = findViewById(R.id.btn_more_menu)

        pullToRefresh.canChildScrollUp = {
            val wv = WebViewHolder.currentWebView()
            wv != null && (wv.scrollY > 0 || wv.canScrollVertically(-1))
        }
        pullToRefresh.onRefresh = {
            WebViewHolder.reloadCurrent()
        }

        setupDraggableMenuButton()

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

        KeepAliveService.start(this)

        when {
            WebViewHolder.hasUrl && WebViewHolder.pageLoaded -> {
                // Live WebView already loaded in RAM: show immediately with zero reload
            }
            WebViewHolder.hasUrl -> {
                showSnapshotOrSplash()
            }
            savedInstanceState != null -> {
                if (!WebViewHolder.restoreState(savedInstanceState)) {
                    showSnapshotOrSplash()
                    WebViewHolder.loadLastOrHome()
                }
            }
            else -> {
                showSnapshotOrSplash()
                WebViewHolder.loadLastOrHome()
            }
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private fun setupDraggableMenuButton() {
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        var downRawX = 0f
        var downRawY = 0f
        var startTransX = 0f
        var startTransY = 0f
        var moved = false

        moreMenuButton.setOnTouchListener { v, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downRawX = event.rawX
                    downRawY = event.rawY
                    startTransX = v.translationX
                    startTransY = v.translationY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = event.rawX - downRawX
                    val dy = event.rawY - downRawY
                    if (abs(dx) > touchSlop || abs(dy) > touchSlop) {
                        moved = true
                    }
                    if (moved) {
                        v.translationX = startTransX + dx
                        v.translationY = startTransY + dy
                    }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (!moved) {
                        showThreeDotsMenu()
                    }
                    true
                }
                else -> false
            }
        }
    }

    private fun showThreeDotsMenu() {
        val dialog = createBottomSheetDialog()
        val density = resources.displayMetrics.density
        val pad = (18 * density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(pad, (16 * density).toInt(), pad, (20 * density).toInt())
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#1A1D26"))
                cornerRadii = floatArrayOf(
                    24 * density, 24 * density,
                    24 * density, 24 * density,
                    0f, 0f, 0f, 0f,
                )
            }
        }

        // Top handle
        val handle = View(this).apply {
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#475569"))
                cornerRadius = 4 * density
            }
            layoutParams = LinearLayout.LayoutParams(
                (40 * density).toInt(),
                (4 * density).toInt(),
            ).apply {
                gravity = Gravity.CENTER_HORIZONTAL
                bottomMargin = (14 * density).toInt()
            }
        }
        root.addView(handle)

        val (installedVer, _) = AppUpdater.getInstalledVersion(this)
        val header = TextView(this).apply {
            text = "إعدادات العرض — Pump Bot v$installedVer"
            textSize = 15f
            setTextColor(Color.parseColor("#F59E0B"))
            setPadding(0, 0, 0, (12 * density).toInt())
        }
        root.addView(header)

        // 1. Text Size (حجم النص)
        val curTextZoom = AppPrefs.getTextZoom(this)
        root.addView(
            createMenuItemRow(
                title = "حجم النص",
                subtitle = "الحالي: $curTextZoom%",
                onClick = {
                    dialog.dismiss()
                    showZoomSliderDialog(
                        title = "حجم النص",
                        initialValue = AppPrefs.getTextZoom(this),
                        onLivePreview = { WebViewHolder.applyTextZoom(it) },
                        onConfirm = {
                            AppPrefs.setTextZoom(this, it)
                            WebViewHolder.applyTextZoom(it)
                        },
                        onCancel = {
                            WebViewHolder.applyTextZoom(AppPrefs.getTextZoom(this))
                        },
                    )
                },
            ),
        )

        // 2. Page Zoom (تكبير/تصغير صفحة الويب)
        val curPageZoom = AppPrefs.getPageZoom(this)
        root.addView(
            createMenuItemRow(
                title = "تكبير/تصغير صفحة الويب",
                subtitle = "الحالي: $curPageZoom%",
                onClick = {
                    dialog.dismiss()
                    showZoomSliderDialog(
                        title = "تكبير/تصغير صفحة الويب",
                        initialValue = AppPrefs.getPageZoom(this),
                        onLivePreview = { WebViewHolder.applyPageZoom(it) },
                        onConfirm = {
                            AppPrefs.setPageZoom(this, it)
                            WebViewHolder.applyPageZoom(it)
                        },
                        onCancel = {
                            WebViewHolder.applyPageZoom(AppPrefs.getPageZoom(this))
                        },
                    )
                },
            ),
        )

        // 3. Desktop Mode Toggle (عرض ككمبيوتر)
        val desktopRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding((12 * density).toInt(), (12 * density).toInt(), (12 * density).toInt(), (12 * density).toInt())
            background = createRowBackground()
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = (8 * density).toInt() }
        }
        val desktopTextCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        desktopTextCol.addView(TextView(this).apply {
            text = "عرض ككمبيوتر (وضع سطح المكتب)"
            textSize = 15f
            setTextColor(Color.WHITE)
        })
        desktopTextCol.addView(TextView(this).apply {
            text = if (AppPrefs.isDesktopMode(this@MainActivity)) "مفعّل — عرض سطح المكتب" else "معطّل — عرض الهاتف"
            textSize = 12f
            setTextColor(Color.parseColor("#94A3B8"))
        })
        val desktopSwitch = Switch(this).apply {
            isChecked = AppPrefs.isDesktopMode(this@MainActivity)
            setOnCheckedChangeListener { _, checked ->
                AppPrefs.setDesktopMode(this@MainActivity, checked)
                WebViewHolder.applyDesktopMode(checked, reload = true)
                dialog.dismiss()
                Toast.makeText(
                    this@MainActivity,
                    if (checked) "تم تفعيل وضع الكمبيوتر 🖥" else "تم العودة لوضع الهاتف 📱",
                    Toast.LENGTH_SHORT,
                ).show()
            }
        }
        desktopRow.addView(desktopTextCol)
        desktopRow.addView(desktopSwitch)
        desktopRow.setOnClickListener { desktopSwitch.toggle() }
        root.addView(desktopRow)

        // 4. Reload Page
        root.addView(
            createMenuItemRow(
                title = "تحديث الصفحة",
                subtitle = "إعادة تحميل الصفحة الحالية",
                onClick = {
                    dialog.dismiss()
                    WebViewHolder.reloadCurrent()
                },
            ),
        )

        // 5. Reset Zoom to defaults (75% / 90%)
        root.addView(
            createMenuItemRow(
                title = "إعادة ضبط الحجم للافتراضي",
                subtitle = "حجم النص 75% • تكبير الصفحة 90%",
                onClick = {
                    AppPrefs.setTextZoom(this, AppPrefs.DEFAULT_TEXT_ZOOM)
                    AppPrefs.setPageZoom(this, AppPrefs.DEFAULT_PAGE_ZOOM)
                    WebViewHolder.applyTextZoom(AppPrefs.DEFAULT_TEXT_ZOOM)
                    WebViewHolder.applyPageZoom(AppPrefs.DEFAULT_PAGE_ZOOM)
                    dialog.dismiss()
                    Toast.makeText(this, "تمت إعادة الضبط (النص 75% • الصفحة 90%)", Toast.LENGTH_SHORT).show()
                },
            ),
        )

        // 6. Check for Updates (فحص التحديثات)
        root.addView(
            createMenuItemRow(
                title = "فحص التحديثات",
                subtitle = "التحقق من أحدث إصدار عبر GitHub",
                onClick = {
                    dialog.dismiss()
                    AppUpdater.checkForUpdate(this, manual = true)
                },
            ),
        )

        dialog.setContentView(root)
        dialog.show()
    }

    private fun showZoomSliderDialog(
        title: String,
        initialValue: Int,
        onLivePreview: (Int) -> Unit,
        onConfirm: (Int) -> Unit,
        onCancel: () -> Unit,
    ) {
        val dialog = createBottomSheetDialog()
        val density = resources.displayMetrics.density
        val pad = (22 * density).toInt()
        var currentVal = initialValue.coerceIn(50, 150)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(pad, (20 * density).toInt(), pad, (22 * density).toInt())
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#1E2028"))
                cornerRadii = floatArrayOf(
                    24 * density, 24 * density,
                    24 * density, 24 * density,
                    0f, 0f, 0f, 0f,
                )
            }
        }

        val titleTv = TextView(this).apply {
            text = title
            textSize = 17f
            setTextColor(Color.WHITE)
            gravity = Gravity.START
        }
        root.addView(titleTv)

        val percentTv = TextView(this).apply {
            text = "$currentVal%"
            textSize = 26f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, (16 * density).toInt(), 0, (14 * density).toInt())
        }
        root.addView(percentTv)

        // SeekBar from 50% to 150% in steps of 5% (0..20)
        val seekBar = SeekBar(this).apply {
            max = 20
            progress = ((currentVal - 50) / 5).coerceIn(0, 20)
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                    currentVal = 50 + (progress * 5)
                    percentTv.text = "$currentVal%"
                    onLivePreview(currentVal)
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {}
                override fun onStopTrackingTouch(sb: SeekBar?) {}
            })
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = (20 * density).toInt() }
        }
        root.addView(seekBar)

        val btnRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
        }
        val cancelBtn = TextView(this).apply {
            text = "إلغاء"
            textSize = 16f
            setTextColor(Color.parseColor("#CBD5E1"))
            gravity = Gravity.CENTER
            setPadding(0, (12 * density).toInt(), 0, (12 * density).toInt())
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                onCancel()
                dialog.dismiss()
            }
        }
        val divider = View(this).apply {
            setBackgroundColor(Color.parseColor("#334155"))
            layoutParams = LinearLayout.LayoutParams((1 * density).toInt(), (22 * density).toInt())
        }
        val okBtn = TextView(this).apply {
            text = "موافق"
            textSize = 16f
            setTextColor(Color.parseColor("#F59E0B"))
            gravity = Gravity.CENTER
            setPadding(0, (12 * density).toInt(), 0, (12 * density).toInt())
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener {
                onConfirm(currentVal)
                dialog.dismiss()
            }
        }
        btnRow.addView(cancelBtn)
        btnRow.addView(divider)
        btnRow.addView(okBtn)
        root.addView(btnRow)

        dialog.setOnCancelListener { onCancel() }
        dialog.setContentView(root)
        dialog.show()
    }

    private fun createBottomSheetDialog(): Dialog {
        return Dialog(this).apply {
            requestWindowFeature(Window.FEATURE_NO_TITLE)
            window?.apply {
                setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
                setGravity(Gravity.BOTTOM)
                setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            }
        }
    }

    private fun createRowBackground(): GradientDrawable {
        val density = resources.displayMetrics.density
        return GradientDrawable().apply {
            setColor(Color.parseColor("#242836"))
            cornerRadius = 12 * density
        }
    }

    private fun createMenuItemRow(title: String, subtitle: String, onClick: () -> Unit): LinearLayout {
        val density = resources.displayMetrics.density
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding((14 * density).toInt(), (11 * density).toInt(), (14 * density).toInt(), (11 * density).toInt())
            background = createRowBackground()
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = (8 * density).toInt() }
            addView(TextView(this@MainActivity).apply {
                text = title
                textSize = 15f
                setTextColor(Color.WHITE)
            })
            addView(TextView(this@MainActivity).apply {
                text = subtitle
                textSize = 12f
                setTextColor(Color.parseColor("#94A3B8"))
            })
            setOnClickListener { onClick() }
        }
    }

    private fun showSnapshotOrSplash() {
        if (!showSnapshotIfAvailable()) {
            showSplash()
        }
        overlayHandler.postDelayed(hideOverlayRunnable, OVERLAY_HIDE_TIMEOUT_MS)
    }

    private fun showSnapshotIfAvailable(): Boolean {
        return try {
            val file = File(filesDir, SNAPSHOT_FILE)
            if (!file.exists()) return false
            val bitmap = BitmapFactory.decodeFile(file.absolutePath) ?: return false
            snapshotView.setImageBitmap(bitmap)
            snapshotView.visibility = View.VISIBLE
            overlayVisible = true
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun showSplash() {
        splashView.visibility = View.VISIBLE
        overlayVisible = true
    }

    private fun hideOverlay() {
        if (!overlayVisible) return
        overlayVisible = false
        overlayHandler.removeCallbacks(hideOverlayRunnable)
        listOf(snapshotView, splashView).forEach { view ->
            if (view.visibility == View.VISIBLE) {
                view.animate()
                    .alpha(0f)
                    .setDuration(OVERLAY_FADE_MS)
                    .withEndAction {
                        view.visibility = View.GONE
                        view.alpha = 1f
                        if (view === snapshotView) snapshotView.setImageBitmap(null)
                    }
                    .start()
            }
        }
    }

    private fun captureSnapshot() {
        try {
            if (!WebViewHolder.pageLoaded || WebViewHolder.pageErrored) return
            val webView = WebViewHolder.currentWebView() ?: return
            val width = webView.width
            val height = webView.height
            if (width <= 0 || height <= 0) return

            val scale = minOf(1f, SNAPSHOT_MAX_WIDTH.toFloat() / width.toFloat())
            val bitmapWidth = (width * scale).toInt().coerceAtLeast(1)
            val bitmapHeight = (height * scale).toInt().coerceAtLeast(1)
            val bitmap = Bitmap.createBitmap(bitmapWidth, bitmapHeight, Bitmap.Config.RGB_565)
            try {
                val canvas = Canvas(bitmap)
                canvas.scale(scale, scale)
                webView.draw(canvas)
            } catch (t: Throwable) {
                bitmap.recycle()
                throw t
            }
            val outFile = File(filesDir, SNAPSHOT_FILE)
            Thread({
                try {
                    FileOutputStream(outFile).use { out ->
                        bitmap.compress(Bitmap.CompressFormat.JPEG, SNAPSHOT_JPEG_QUALITY, out)
                        out.flush()
                    }
                } catch (_: Throwable) {
                } finally {
                    bitmap.recycle()
                }
            }, "PumpBotSnapshotSave").start()
        } catch (_: Throwable) {
        }
    }

    override fun onProgressChanged(progress: Int) {
        if (progress < 100) {
            progressBar.visibility = View.VISIBLE
            progressBar.progress = progress
        } else {
            progressBar.visibility = View.GONE
            pullToRefresh.setRefreshing(false)
        }
    }

    override fun onPageFinished() {
        pullToRefresh.setRefreshing(false)
        hideOverlay()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        WebViewHolder.setUiListener(this)
        WebViewHolder.setActivity(this)
        if (!WebViewHolder.isAlive) {
            WebViewHolder.getOrCreate(applicationContext)
            WebViewHolder.attachTo(webViewContainer)
            KeepAliveService.start(this)
            showSnapshotOrSplash()
            WebViewHolder.loadLastOrHome()
        }
        WebViewHolder.onResume()
        // Auto-check updates at most once per 24 hours
        AppUpdater.checkForUpdate(this, manual = false)
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        captureSnapshot()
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
        if (WebViewHolder.canGoBack()) {
            WebViewHolder.goBack()
        } else {
            moveTaskToBack(true)
        }
    }

    override fun onDestroy() {
        overlayHandler.removeCallbacks(hideOverlayRunnable)
        WebViewHolder.cancelFileChooser()
        WebViewHolder.clearUiListener(this)
        WebViewHolder.clearActivity(this)
        WebViewHolder.detach()
        super.onDestroy()
    }
}
