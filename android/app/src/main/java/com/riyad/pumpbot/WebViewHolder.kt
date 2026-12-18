package com.riyad.pumpbot

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.JsPromptResult
import android.webkit.JsResult
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import org.json.JSONObject
import java.lang.ref.WeakReference

/**
 * Owns the single retained WebView in RAM for https://bots.avsdex.com/.
 * - Keeps the live page in RAM across swipe-from-recents via [KeepAliveService].
 * - Applies persistent text zoom (default 75%), page zoom (default 90%), and desktop mode.
 * - Auto-bypasses the "Continue as explorer" gate if shown.
 * - Defaults to the "Funding Bots" tab on first launch and remembers last URL + tab across restarts/reboots.
 */
object WebViewHolder {

    const val FILE_CHOOSER_REQUEST = 2001

    private const val DESKTOP_USER_AGENT =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    private val mainHandler = Handler(Looper.getMainLooper())

    interface UiListener {
        fun onProgressChanged(progress: Int)
        fun onPageFinished()
    }

    private var contextWrapper: MutableContextWrapper? = null
    private var webView: WebView? = null
    private var defaultMobileUa: String? = null
    private var loaded: Boolean = false
    private var errored: Boolean = false
    private var tabRestorePending: Boolean = true
    @Volatile
    private var allRoundsOpen: Boolean = false
    private var cachedAllRoundsJs: String? = null

    private var appContextRef: Context? = null
    private var attachedContainer: ViewGroup? = null
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    private var uiListener: UiListener? = null
    private var activityRef: WeakReference<Activity>? = null

    val pageLoaded: Boolean get() = loaded
    val pageErrored: Boolean get() = errored
    val isAlive: Boolean get() = webView != null
    val hasUrl: Boolean get() = webView?.url != null

    fun currentWebView(): WebView? = webView

    fun setUiListener(listener: UiListener?) {
        uiListener = listener
    }

    fun clearUiListener(listener: UiListener) {
        if (uiListener === listener) uiListener = null
    }

    fun setActivity(activity: Activity?) {
        activityRef = activity?.let { WeakReference(it) }
        val targetCtx = activity ?: appContextRef
        if (targetCtx != null) {
            contextWrapper?.baseContext = targetCtx
        }
    }

    fun clearActivity(activity: Activity) {
        if (activityRef?.get() === activity) {
            activityRef = null
            appContextRef?.let { appCtx ->
                contextWrapper?.baseContext = appCtx
            }
        }
    }

    fun isAvsHost(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        return try {
            val uri = Uri.parse(url)
            val host = uri.host?.lowercase() ?: return false
            (uri.scheme == "https" || uri.scheme == "http") &&
                (host == "bots.avsdex.com" || host == "avsdex.com" || host.endsWith(".avsdex.com"))
        } catch (_: Throwable) {
            false
        }
    }

    private fun isAuthPath(url: String?): Boolean {
        if (url.isNullOrBlank()) return false
        return try {
            val path = (Uri.parse(url).path ?: "").lowercase()
            path.startsWith("/login") || path.startsWith("/signup") ||
                path.startsWith("/forgot") || path.startsWith("/verify") ||
                path.startsWith("/reset-password")
        } catch (_: Throwable) {
            false
        }
    }

    private class PumpBotBridge {
        @JavascriptInterface
        fun onUrlChanged(url: String) {
            val ctx = appContextRef ?: return
            if (isAvsHost(url) && !isAuthPath(url)) {
                AppPrefs.setLastUrl(ctx, url)
            }
        }

        @JavascriptInterface
        fun onTabSelected(tabName: String) {
            val ctx = appContextRef ?: return
            val clean = tabName.trim()
            if (clean.isNotEmpty()) {
                AppPrefs.setLastTab(ctx, clean)
            }
        }

        @JavascriptInterface
        fun onTabRestored() {
            tabRestorePending = false
        }

        @JavascriptInterface
        fun onAllRoundsVisibility(visible: Boolean) {
            allRoundsOpen = visible
        }

        @JavascriptInterface
        fun isPhoneNotificationsEnabled(): Boolean {
            val ctx = appContextRef ?: return false
            return AppPrefs.hasAnyPhoneNotificationsEnabled(ctx)
        }

        @JavascriptInterface
        fun getPhoneCreatorCount(): Int {
            val ctx = appContextRef ?: return 0
            return AppPrefs.getPhoneCreators(ctx).size
        }

        @JavascriptInterface
        fun disableAllPhoneNotifications() {
            val ctx = appContextRef ?: return
            mainHandler.post {
                AppPrefs.clearAllPhoneNotifications(ctx)
                NotificationPollJobService.cancel(ctx)
            }
        }

        @JavascriptInterface
        fun isCreatorPhoneEnabled(creator: String): Boolean {
            val ctx = appContextRef ?: return false
            return AppPrefs.isCreatorPhoneEnabled(ctx, creator)
        }

        @JavascriptInterface
        fun setCreatorPhoneEnabled(creator: String, enabled: Boolean) {
            val ctx = appContextRef ?: return
            mainHandler.post {
                AppPrefs.setCreatorPhoneEnabled(ctx, creator, enabled)
                if (enabled) {
                    val act = currentActivity()
                    if (act is MainActivity) {
                        act.ensurePhoneNotifPermissionAndSchedule(showToast = false)
                    } else {
                        NotificationPollJobService.schedule(ctx)
                        Thread({ NotificationPollJobService.checkNow(ctx, seedOnly = true) }, "PumpBotNotifSeed").start()
                    }
                } else {
                    if (!AppPrefs.hasAnyPhoneNotificationsEnabled(ctx)) {
                        NotificationPollJobService.cancel(ctx)
                    }
                }
            }
        }

        @JavascriptInterface
        fun setPhoneNotificationsEnabled(enabled: Boolean) {
            val ctx = appContextRef ?: return
            mainHandler.post {
                val act = currentActivity()
                if (enabled && act is MainActivity) {
                    act.enablePhoneNotificationsWithPermission()
                } else {
                    AppPrefs.setPhoneNotificationsEnabled(ctx, enabled)
                    if (enabled) {
                        NotificationPollJobService.schedule(ctx)
                        Thread({ NotificationPollJobService.checkNow(ctx, seedOnly = true) }, "PumpBotNotifSeed").start()
                    } else if (!AppPrefs.hasAnyPhoneNotificationsEnabled(ctx)) {
                        NotificationPollJobService.cancel(ctx)
                    }
                }
            }
        }
    }

    fun getOrCreate(appContext: Context): WebView {
        appContextRef = appContext.applicationContext
        webView?.let { return it }
        return createWebView()
    }

    fun ensureLoaded(appContext: Context): WebView {
        val view = getOrCreate(appContext)
        if (view.url == null) {
            val target = AppPrefs.getLastUrl(appContext)
            view.loadUrl(if (isAvsHost(target)) target else AppPrefs.DEFAULT_URL)
        }
        return view
    }

    fun loadLastOrHome() {
        val ctx = appContextRef ?: return
        val view = webView ?: createWebView()
        mountIntoContainer()
        if (view.url == null) {
            val target = AppPrefs.getLastUrl(ctx)
            view.loadUrl(if (isAvsHost(target)) target else AppPrefs.DEFAULT_URL)
        }
    }

    fun openUrl(url: String) {
        if (!isAvsHost(url)) return
        val view = webView ?: appContextRef?.let { createWebView() } ?: return
        mountIntoContainer()
        view.loadUrl(url)
    }

    fun reloadCurrent() {
        val ctx = appContextRef ?: return
        val view = webView ?: return
        if (view.url == null) {
            view.loadUrl(AppPrefs.getLastUrl(ctx))
        } else {
            view.reload()
        }
    }

    fun applyTextZoom(percent: Int) {
        val clamped = percent.coerceIn(50, 150)
        webView?.settings?.textZoom = clamped
    }

    fun applyPageZoom(percent: Int) {
        val clamped = percent.coerceIn(50, 150)
        val view = webView ?: return
        val ctx = appContextRef ?: return
        val isDesktop = AppPrefs.isDesktopMode(ctx)
        if (isDesktop) {
            val scale = computeDesktopScale(ctx, clamped)
            view.evaluateJavascript(
                "(function(){try{window.__pumpBotPageZoom=100;var m=document.querySelector('meta[name=\"viewport\"]');if(!m){m=document.createElement('meta');m.name='viewport';if(document.head)document.head.appendChild(m);}var want='width=1280, initial-scale=$scale, minimum-scale=$scale, maximum-scale=3.0';if(m.getAttribute('content')!==want)m.setAttribute('content',want);if(document.documentElement)document.documentElement.style.zoom='100%';}catch(_){}})();",
                null,
            )
            return
        }
        view.evaluateJavascript(
            "(function(){try{window.__pumpBotPageZoom=${clamped};var s=document.getElementById('pumpbot-nav-fix');if(!s){s=document.createElement('style');s.id='pumpbot-nav-fix';s.textContent='.pbnav{bottom:10px !important;}.pbnav .pbn-fab{top:auto !important;bottom:0 !important;}';if(document.head){document.head.appendChild(s);}}if(document.documentElement){document.documentElement.style.zoom='${clamped}%';}}catch(_){}})();",
            null,
        )
    }

    private fun computeDesktopScale(context: Context, pageZoomPct: Int): String {
        val dm = context.resources.displayMetrics
        val widthDp = if (dm.density > 0f) dm.widthPixels / dm.density else 360f
        val baseFit = (widthDp / 1280f).coerceIn(0.22f, 1.0f)
        val adjusted = (baseFit * (pageZoomPct / 100f)).coerceIn(0.20f, 1.5f)
        return String.format(java.util.Locale.US, "%.4f", adjusted)
    }

    fun applyDesktopMode(enabled: Boolean, reload: Boolean = true) {
        val view = webView ?: return
        view.settings.apply {
            userAgentString = if (enabled) DESKTOP_USER_AGENT else (defaultMobileUa ?: userAgentString)
            useWideViewPort = true
            loadWithOverviewMode = enabled
            builtInZoomControls = enabled
            displayZoomControls = false
        }
        if (reload) {
            val cur = view.url
            if (!cur.isNullOrBlank()) {
                view.loadUrl(cur)
            }
        }
    }

    fun restoreState(bundle: Bundle): Boolean {
        val view = webView ?: return false
        return view.restoreState(bundle) != null
    }

    fun saveState(bundle: Bundle) {
        webView?.saveState(bundle)
    }

    fun attachTo(container: ViewGroup) {
        attachedContainer = container
        mountIntoContainer()
    }

    fun detach() {
        attachedContainer = null
        (webView?.parent as? ViewGroup)?.removeView(webView)
    }

    fun onResume() {
        webView?.onResume()
    }

    fun onPause() {
        webView?.onPause()
    }

    fun openAllRounds() {
        val view = webView ?: return
        val ctx = appContextRef ?: return
        val script = loadAllRoundsJs(ctx)
        if (script.isNotEmpty()) {
            view.evaluateJavascript(script, null)
        }
        view.evaluateJavascript("window.__pbOpenAllRounds && window.__pbOpenAllRounds();", null)
    }

    fun closeAllRoundsIfOpen(): Boolean {
        if (!allRoundsOpen) return false
        allRoundsOpen = false
        webView?.evaluateJavascript("window.__pbCloseAllRounds && window.__pbCloseAllRounds();", null)
        return true
    }

    private fun loadAllRoundsJs(context: Context): String {
        cachedAllRoundsJs?.let { return it }
        return try {
            context.assets.open("all_rounds.js").bufferedReader(Charsets.UTF_8).use { it.readText() }.also {
                cachedAllRoundsJs = it
            }
        } catch (_: Throwable) {
            ""
        }
    }

    fun canGoBack(): Boolean = webView?.canGoBack() == true

    fun goBack() {
        webView?.goBack()
    }

    fun deliverFileChooserResult(resultCode: Int, data: Intent?) {
        val result = WebChromeClient.FileChooserParams.parseResult(resultCode, data)
        fileChooserCallback?.onReceiveValue(result)
        fileChooserCallback = null
    }

    fun cancelFileChooser() {
        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = null
    }

    fun destroy() {
        cancelFileChooser()
        attachedContainer = null
        val view = webView
        webView = null
        contextWrapper = null
        loaded = false
        errored = false
        tabRestorePending = true
        allRoundsOpen = false
        if (view != null) {
            try {
                (view.parent as? ViewGroup)?.removeView(view)
                view.stopLoading()
                view.removeAllViews()
                view.destroy()
            } catch (_: Throwable) {
            }
        }
    }

    private fun mountIntoContainer() {
        val container = attachedContainer ?: return
        val view = webView ?: return

        for (i in container.childCount - 1 downTo 0) {
            val child = container.getChildAt(i)
            if (child !== view) {
                container.removeViewAt(i)
            }
        }
        if (view.parent !== container) {
            (view.parent as? ViewGroup)?.removeView(view)
            container.addView(
                view,
                ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                ),
            )
        }
        view.visibility = View.VISIBLE
        view.requestFocus()
    }

    private fun buildHelperJs(pageZoom: Int, desktopMode: Boolean, targetTab: String, shouldRestoreTab: Boolean): String {
        val quotedTab = JSONObject.quote(targetTab)
        val restoreFlag = if (shouldRestoreTab) "true" else "false"
        val desktopFlag = if (desktopMode) "true" else "false"
        val desktopScale = appContextRef?.let { computeDesktopScale(it, pageZoom) } ?: "0.3000"
        val effectiveCssZoom = if (desktopMode) 100 else pageZoom
        return """
            (function() {
              try {
                var navFix = document.getElementById('pumpbot-nav-fix');
                if (!navFix) {
                  navFix = document.createElement('style');
                  navFix.id = 'pumpbot-nav-fix';
                  navFix.textContent = '.pbnav{bottom:10px !important;}.pbnav .pbn-fab{top:auto !important;bottom:0 !important;}';
                  if (document.head) document.head.appendChild(navFix);
                }
                window.__pumpBotPageZoom = ${effectiveCssZoom};
                document.documentElement.style.zoom = window.__pumpBotPageZoom + '%';
                if ($desktopFlag) {
                  var vp = document.querySelector('meta[name="viewport"]');
                  if (!vp) {
                    vp = document.createElement('meta');
                    vp.name = 'viewport';
                    document.head && document.head.appendChild(vp);
                  }
                  var want = 'width=1280, initial-scale=$desktopScale, minimum-scale=$desktopScale, maximum-scale=3.0';
                  if (vp && vp.getAttribute('content') !== want) vp.setAttribute('content', want);
                }
              } catch (_) {}

              if (window.__pumpBotHelperInstalled) {
                if (window.__pumpBotTryActions) window.__pumpBotTryActions();
                return;
              }
              window.__pumpBotHelperInstalled = true;

              var knownTabs = ['funding bots', 'ranking bots', 'my bots', 'live trading'];
              var targetTab = ($quotedTab || 'Funding Bots').toLowerCase();
              var needRestoreTab = $restoreFlag;
              var lastExplorerClickAt = 0;

              var lastPathname = location.pathname;
              function notifyUrl() {
                try {
                  var curPath = location.pathname;
                  if (curPath !== lastPathname) {
                    // Returning from Dashboard/other page back to Explorer (/): restore user's last manual tab once
                    if (curPath === '/' || curPath === '') {
                      needRestoreTab = true;
                      setTimeout(function() { if (window.__pumpBotTryActions) window.__pumpBotTryActions(); }, 250);
                    }
                    lastPathname = curPath;
                  }
                  if (window.PumpBotBridge && window.PumpBotBridge.onUrlChanged) {
                    window.PumpBotBridge.onUrlChanged(location.href);
                  }
                } catch (_) {}
              }

              // Track SPA navigation
              try {
                var origPush = history.pushState;
                history.pushState = function() {
                  var r = origPush.apply(this, arguments);
                  notifyUrl();
                  return r;
                };
                var origReplace = history.replaceState;
                history.replaceState = function() {
                  var r = origReplace.apply(this, arguments);
                  notifyUrl();
                  return r;
                };
                window.addEventListener('popstate', notifyUrl);
                window.addEventListener('hashchange', notifyUrl);
                notifyUrl();
              } catch (_) {}

              function matchKnownTab(text) {
                var t = (text || '').replace(/\s+/g, ' ').trim().toLowerCase();
                for (var i = 0; i < knownTabs.length; i++) {
                  if (t === knownTabs[i] || t.indexOf(knownTabs[i]) === 0) {
                    return knownTabs[i];
                  }
                }
                return null;
              }

              function canonicalTabName(lower) {
                if (lower === 'funding bots') return 'Funding Bots';
                if (lower === 'ranking bots') return 'Ranking Bots';
                if (lower === 'my bots') return 'My Bots';
                if (lower === 'live trading') return 'Live Trading';
                return 'Funding Bots';
              }

              // Record user tab clicks
              document.addEventListener('click', function(e) {
                try {
                  var el = e.target;
                  var depth = 0;
                  while (el && el !== document.body && depth < 5) {
                    var matched = matchKnownTab(el.innerText || el.textContent || '');
                    if (matched) {
                      targetTab = matched;
                      needRestoreTab = false;
                      if (window.PumpBotBridge && window.PumpBotBridge.onTabSelected) {
                        window.PumpBotBridge.onTabSelected(canonicalTabName(matched));
                      }
                      break;
                    }
                    el = el.parentElement;
                    depth++;
                  }
                } catch (_) {}
              }, true);

              // Track manual clicks on Sign in / Log in / Profile so we NEVER auto-bypass when user wants to log in!
              document.addEventListener('click', function(e) {
                try {
                  var el = e.target && e.target.closest ? e.target.closest('a, button, [role="button"]') : null;
                  if (!el) return;
                  var href = (el.getAttribute('href') || '').toLowerCase();
                  var txt = (el.innerText || el.textContent || '').trim().toLowerCase();
                  var aria = (el.getAttribute('aria-label') || '').toLowerCase();
                  if (href.indexOf('/login') !== -1 || href.indexOf('/signup') !== -1 || href.indexOf('/profile') !== -1 ||
                      txt.indexOf('sign in') !== -1 || txt.indexOf('log in') !== -1 || txt.indexOf('sign up') !== -1 ||
                      aria.indexOf('profile') !== -1 || aria.indexOf('account') !== -1 || aria.indexOf('sign in') !== -1) {
                    try { sessionStorage.setItem('__pb_explorer_bypass_done', '1'); } catch (_) {}
                  }
                } catch (_) {}
              }, true);

              function tryBypassExplorer() {
                try {
                  // Only bypass the automatic cold-start login gate ONCE per session.
                  // Never kick the user out when they explicitly open Sign in / Sign up!
                  if (sessionStorage.getItem('__pb_explorer_bypass_done') === '1') return false;
                  var p = (location.pathname || '').toLowerCase();
                  if (p.indexOf('/signup') === 0 || p.indexOf('/forgot') === 0 || p.indexOf('/verify') !== -1) {
                    sessionStorage.setItem('__pb_explorer_bypass_done', '1');
                    return false;
                  }
                  var now = Date.now();
                  if (now - lastExplorerClickAt < 1500) return false;
                  var ex = document.querySelector('[data-testid="link-auth-explore"]');
                  if (ex && ex.offsetParent !== null) {
                    lastExplorerClickAt = now;
                    sessionStorage.setItem('__pb_explorer_bypass_done', '1');
                    ex.click();
                    return true;
                  }
                  var nodes = document.querySelectorAll('button, a, [role="button"]');
                  for (var i = 0; i < nodes.length; i++) {
                    var el = nodes[i];
                    if (el.offsetParent === null) continue;
                    var txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
                    if (txt.indexOf('continue as explorer') !== -1) {
                      lastExplorerClickAt = now;
                      sessionStorage.setItem('__pb_explorer_bypass_done', '1');
                      el.click();
                      return true;
                    }
                  }
                } catch (_) {}
                return false;
              }

              function tryRestoreTab() {
                if (!needRestoreTab) return false;
                var nodes = document.querySelectorAll('button, a, [role="tab"], [role="button"]');
                for (var i = 0; i < nodes.length; i++) {
                  var el = nodes[i];
                  if (el.offsetParent === null) continue;
                  var matched = matchKnownTab(el.innerText || el.textContent || '');
                  if (matched && matched === targetTab) {
                    needRestoreTab = false;
                    el.click();
                    try {
                      if (window.PumpBotBridge && window.PumpBotBridge.onTabRestored) {
                        window.PumpBotBridge.onTabRestored();
                      }
                    } catch (_) {}
                    return true;
                  }
                }
                return false;
              }

              window.__pumpBotTryActions = function() {
                try {
                  var z = (typeof window.__pumpBotPageZoom === 'number') ? window.__pumpBotPageZoom : ${effectiveCssZoom};
                  document.documentElement.style.zoom = z + '%';
                  if (!tryBypassExplorer()) {
                    tryRestoreTab();
                  }
                } catch (_) {}
              };

              window.__pumpBotTryActions();
              setTimeout(window.__pumpBotTryActions, 400);
              setTimeout(window.__pumpBotTryActions, 1200);
              setTimeout(window.__pumpBotTryActions, 2500);

              if (document.body) {
                var obs = new MutationObserver(function() {
                  window.__pumpBotTryActions();
                });
                obs.observe(document.body, { childList: true, subtree: true });
              }
            })();
        """.trimIndent()
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(): WebView {
        val appCtx = appContextRef!!
        val initialCtx: Context = currentActivity() ?: appCtx
        val wrapper = MutableContextWrapper(initialCtx)
        val view = WebView(wrapper)
        defaultMobileUa = view.settings.userAgentString

        view.addJavascriptInterface(PumpBotBridge(), "PumpBotBridge")

        val desktopMode = AppPrefs.isDesktopMode(appCtx)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            cacheMode = WebSettings.LOAD_DEFAULT
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(false)
            textZoom = AppPrefs.getTextZoom(appCtx)
            useWideViewPort = true
            loadWithOverviewMode = desktopMode
            builtInZoomControls = desktopMode
            displayZoomControls = false
            if (desktopMode) {
                userAgentString = DESKTOP_USER_AGENT
            }
        }

        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(view, true)
        }

        view.webViewClient = object : WebViewClient() {
            override fun onPageStarted(v: WebView, url: String, favicon: Bitmap?) {
                loaded = false
                errored = false
                // v1.0.25: inject all_rounds.js as early as possible so
                // its MutationObserver is armed before the profile
                // buttons render; the added buttons then appear together
                // with the page buttons instead of lagging behind.
                // Idempotent: the script guards against double-running
                // in the same document, and onPageFinished re-injects
                // if this early injection was lost.
                val ctx = appContextRef
                if (ctx != null && isAvsHost(url)) {
                    val arJs = loadAllRoundsJs(ctx)
                    if (arJs.isNotEmpty()) {
                        v.evaluateJavascript(arJs, null)
                    }
                }
            }

            override fun onPageFinished(v: WebView, url: String) {
                loaded = !errored
                val ctx = appContextRef
                if (ctx != null && isAvsHost(url)) {
                    if (!isAuthPath(url)) {
                        AppPrefs.setLastUrl(ctx, url)
                    }
                    val pageZoom = AppPrefs.getPageZoom(ctx)
                    val isDesktop = AppPrefs.isDesktopMode(ctx)
                    val savedTab = AppPrefs.getLastTab(ctx)
                    v.evaluateJavascript(
                        buildHelperJs(pageZoom, isDesktop, savedTab, tabRestorePending),
                        null,
                    )
                    val arJs = loadAllRoundsJs(ctx)
                    if (arJs.isNotEmpty()) {
                        v.evaluateJavascript(arJs, null)
                    }
                }
                uiListener?.onPageFinished()
            }

            override fun onReceivedError(
                v: WebView,
                request: WebResourceRequest,
                error: WebResourceError,
            ) {
                if (request.isForMainFrame) {
                    errored = true
                }
            }

            @Suppress("DEPRECATION")
            override fun onReceivedError(
                v: WebView,
                errorCode: Int,
                description: String,
                failingUrl: String,
            ) {
                errored = true
            }

            override fun shouldOverrideUrlLoading(
                v: WebView,
                request: WebResourceRequest,
            ): Boolean = handleUrl(v, request.url.toString())

            @Suppress("DEPRECATION")
            override fun shouldOverrideUrlLoading(v: WebView, url: String): Boolean =
                handleUrl(v, url)

            private fun handleUrl(v: WebView, url: String): Boolean {
                if (isAvsHost(url)) {
                    return false
                }
                val uri = Uri.parse(url)
                if (url.startsWith("http://") || url.startsWith("https://")) {
                    openExternally(v.context, Intent(Intent.ACTION_VIEW, uri))
                    return true
                }
                try {
                    val intent = if (url.startsWith("intent://")) {
                        Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
                    } else {
                        Intent(Intent.ACTION_VIEW, uri)
                    }
                    openExternally(v.context, intent)
                } catch (_: Exception) {
                }
                return true
            }

            private fun openExternally(context: Context, intent: Intent) {
                try {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(intent)
                } catch (_: ActivityNotFoundException) {
                }
            }
        }

        view.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(v: WebView, newProgress: Int) {
                uiListener?.onProgressChanged(newProgress)
            }

            override fun onShowFileChooser(
                v: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ): Boolean {
                val activity = currentActivity() ?: return false
                fileChooserCallback?.onReceiveValue(null)
                fileChooserCallback = callback
                return try {
                    activity.startActivityForResult(params.createIntent(), FILE_CHOOSER_REQUEST)
                    true
                } catch (_: ActivityNotFoundException) {
                    fileChooserCallback = null
                    false
                }
            }

            override fun onCreateWindow(
                v: WebView,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: android.os.Message,
            ): Boolean {
                val transport = resultMsg.obj as? WebView.WebViewTransport ?: return false
                transport.webView = v
                resultMsg.sendToTarget()
                return true
            }

            override fun onJsAlert(v: WebView, url: String, message: String, result: JsResult): Boolean {
                val activity = currentActivity() ?: run { result.confirm(); return true }
                AlertDialog.Builder(activity)
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                    .setOnCancelListener { result.confirm() }
                    .show()
                return true
            }

            override fun onJsConfirm(v: WebView, url: String, message: String, result: JsResult): Boolean {
                val activity = currentActivity() ?: run { result.cancel(); return true }
                AlertDialog.Builder(activity)
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm() }
                    .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
                    .setOnCancelListener { result.cancel() }
                    .show()
                return true
            }

            override fun onJsPrompt(
                v: WebView,
                url: String,
                message: String,
                defaultValue: String?,
                result: JsPromptResult,
            ): Boolean {
                val activity = currentActivity() ?: run { result.cancel(); return true }
                val input = EditText(activity).apply { setText(defaultValue) }
                AlertDialog.Builder(activity)
                    .setMessage(message)
                    .setView(input)
                    .setPositiveButton(android.R.string.ok) { _, _ -> result.confirm(input.text.toString()) }
                    .setNegativeButton(android.R.string.cancel) { _, _ -> result.cancel() }
                    .setOnCancelListener { result.cancel() }
                    .show()
                return true
            }
        }

        contextWrapper = wrapper
        webView = view
        loaded = false
        errored = false
        tabRestorePending = true
        allRoundsOpen = false
        return view
    }

    private fun currentActivity(): Activity? {
        val activity = activityRef?.get() ?: return null
        if (activity.isFinishing || activity.isDestroyed) return null
        return activity
    }
}
