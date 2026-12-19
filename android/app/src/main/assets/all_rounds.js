(function () {
  if (window.__pbAllRoundsSafePatch) return;
  window.__pbAllRoundsSafePatch = true;

  var statementCache = null;
  var availableAvsCache = null;
  var availableAvsAt = 0;                    // when the all-accounts total was captured
  var accountBalances = Object.create(null); // lowercase addr -> available AVS
  var accountBalancesAt = 0;                 // when the per-account map was fetched
  var accountNames = Object.create(null);    // lowercase addr -> custom name
  var prefixBalances = Object.create(null);  // '0xabcd' -> AVS captured from My Positions DOM
  var avsUsdPrice = null;                    // last known AVS price in USD (never invented)
  var avsUsdPriceAt = 0;
  var balancesFetching = false;
  var lastPickerScrapeAt = 0;
  var lastBalancesFetchAt = 0;
  var lastError = null;
  var lastFetchAt = 0;
  var fetching = false;
  var allRoundsActive = false;

  // Results Round page state
  var resultsOverlay = null;
  var resultsPeriod = 'day'; // 'day' | 'week' | 'month'
  var resultsAccount = 'all';
  var resultsAccDropdownOpen = false;
  var resultsAccSearch = '';
  var resultsRefreshTimer = null;

  try {
    var savedBal = parseFloat(localStorage.getItem('__pb_last_avail_avs') || '');
    if (isFinite(savedBal)) availableAvsCache = savedBal;
    var savedMap = JSON.parse(localStorage.getItem('__pb_last_acc_bals') || '{}');
    if (savedMap && typeof savedMap === 'object') {
      Object.keys(savedMap).forEach(function (k) {
        if (isFinite(savedMap[k])) accountBalances[k.toLowerCase()] = Number(savedMap[k]);
      });
    }
    var savedNames = JSON.parse(localStorage.getItem('__pb_last_acc_names') || '{}');
    if (savedNames && typeof savedNames === 'object') {
      Object.keys(savedNames).forEach(function (k) {
        if (savedNames[k]) accountNames[k.toLowerCase()] = String(savedNames[k]);
      });
    }
    var savedPrefix = JSON.parse(localStorage.getItem('__pb_prefix_bals') || '{}');
    if (savedPrefix && typeof savedPrefix === 'object') {
      Object.keys(savedPrefix).forEach(function (k) {
        if (isFinite(savedPrefix[k])) prefixBalances[k.toLowerCase()] = Number(savedPrefix[k]);
      });
    }
    var savedPrice = JSON.parse(localStorage.getItem('__pb_avs_usd_price') || 'null');
    if (savedPrice && isFinite(savedPrice.p) && savedPrice.p > 0) {
      avsUsdPrice = Number(savedPrice.p);
      avsUsdPriceAt = Number(savedPrice.t) || 0;
    }
  } catch (_) {}

  // Install the /avs/ response interceptor as early as this script
  // runs (injected onPageStarted), before the site's own fetches.
  // Function declarations below are hoisted; the guard inside makes
  // any later call a no-op.
  try { installNetworkInterceptor(); } catch (_) {}

  var SVG_ALL_ROUNDS = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 21 8 12 13 3 8z"/><path d="M3 12.5 12 17.5 21 12.5"/><path d="M3 17 12 22 21 17"/></svg>';
  var SVG_RESULTS_ROUND = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="M8 16l2.5-2.5L13 16l3-3.5"/></svg>';
  var SVG_WALLET = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/><path d="M16 12h5"/></svg>';
  var SVG_LEADERBOARD = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4h10v5a5 5 0 0 1-10 0z M8.5 21h7M12 15v6M17 5.5h2.5v1.5a3 3 0 0 1-3 3M7 5.5H4.5v1.5a3 3 0 0 0 3 3"/></svg>';

  function ensureCss() {
    if (document.getElementById('__pb_ar_safe_css')) return;
    var s = document.createElement('style');
    s.id = '__pb_ar_safe_css';
    s.textContent =
      '.pb-ar-card > :not(.pb-ar-slot) { display: none !important; }' +
      '.pb-ar-slot { display: contents; }' +
      '.pb-ar-hide-wd { display: none !important; }' +
      '.pb-ar-closed-orig { display: none !important; }' +
      '.pb-ar-swap-avs { display: flex !important; flex-direction: column !important; }' +
      '.pb-ar-swap-avs > span { order: 1 !important; }' +
      '.pb-ar-swap-avs > small.cur2 { order: 2 !important; font-size: 1.35em !important; font-weight: 800 !important; line-height: 1.25 !important; margin-top: 2px !important; }' +
      '.pb-ar-swap-avs > b { order: 3 !important; font-size: 0.82em !important; font-weight: 600 !important; opacity: 0.72 !important; margin-top: 2px !important; }' +
      '.pb-ar-swap-avs > small:not(.cur2) { order: 4 !important; }' +
      '.pb-ar-pos { color: #22c55e !important; }' +
      '.pb-ar-neg { color: #ef4444 !important; }' +
      '.pb-ar-btn-row { margin-top: 10px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }' +
      '.pb-ar-pill { display: inline-flex; align-items: center; gap: 6px; background: rgba(249,115,22,0.12); color: #f97316; border: 1px solid rgba(249,115,22,0.38); border-radius: 10px; padding: 7px 13px; font-size: 12.5px; font-weight: 700; cursor: pointer; }' +
      '.pb-ar-pill.ghost-pill { background: rgba(255,255,255,0.04); color: #cbd5e1; border-color: rgba(255,255,255,0.14); }' +
      '.pb-phone-notif-btn { flex-shrink: 0; border-radius: 9px; padding: 6px 12px; font-size: 12px; font-weight: 700; cursor: pointer; border: 1px solid rgba(255,255,255,0.18); background: #262626; color: #e2e8f0; }' +
      '.pb-phone-notif-btn.on { background: #f97316; color: #0b0d12; border-color: #f97316; }' +
      '.pb-bell-phone-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(249,115,22,0.06); direction: rtl; font-size: 12.5px; color: #e2e8f0; }' +
      '.pb-alert-selected { border-color: #f97316 !important; background: rgba(249,115,22,0.09) !important; }' +
      '.pb-alert-selected .cr-radio { border-color: #f97316 !important; box-shadow: inset 0 0 0 4px #f97316 !important; background: #f97316 !important; }' +
      '.pb-alert-unselected { border-color: rgba(255,255,255,0.09) !important; background: rgba(255,255,255,0.02) !important; }' +
      '.pb-alert-unselected .cr-radio { border-color: rgba(255,255,255,0.28) !important; box-shadow: none !important; background: transparent !important; }' +
      '.pb-alert-unselected .cr-radio::after, .pb-alert-unselected .cr-radio::before { content: none !important; display: none !important; background: transparent !important; box-shadow: none !important; opacity: 0 !important; transform: scale(0) !important; }' +
      /* Clean up Profile Creator Hub orange button outer bleed glow */
      '.pb-hub-clean-orange { box-shadow: none !important; filter: none !important; }' +
      /* Create Bot wizard Back/Continue bar: sit right above bottom nav, transparent background */
      '.cbs { padding-bottom: 155px !important; }' +
      '.cbs .nav { position: fixed !important; left: 12px !important; right: 12px !important; bottom: 88px !important; z-index: 44 !important; margin: 0 auto !important; max-width: 500px !important; padding: 0 4px !important; background: transparent !important; border: none !important; border-top: none !important; box-shadow: none !important; backdrop-filter: none !important; -webkit-backdrop-filter: none !important; border-radius: 0 !important; pointer-events: none !important; }' +
      '.cbs .nav > * { pointer-events: auto !important; }' +
      /* Results Round: native site canvas, English typography, exact smart account dropdown */
      '#__pb_rr_overlay { position: fixed; top: 58px; left: 0; right: 0; bottom: 0; z-index: 40; background: radial-gradient(ellipse 85% 42% at 50% 0%, rgba(249,115,22,0.16) 0%, rgba(249,115,22,0.04) 38%, rgba(9,11,15,0) 70%), #08090c; color: #f8fafc; overflow-y: auto; -webkit-overflow-scrolling: touch; padding-bottom: 112px; font-family: inherit; direction: ltr; }' +
      '#__pb_rr_overlay * { box-sizing: border-box; font-family: inherit; }' +
      '.pbrr-ptr { height: 0; overflow: hidden; display: flex; align-items: center; justify-content: center; transition: height 0.18s ease; color: #f97316; font-size: 12.5px; font-weight: 700; gap: 8px; }' +
      '.pbrr-ptr-spin { width: 16px; height: 16px; border: 2px solid rgba(249,115,22,0.28); border-top-color: #f97316; border-radius: 50%; animation: pbrrSpin 0.7s linear infinite; display: inline-block; }' +
      '@keyframes pbrrSpin { to { transform: rotate(360deg); } }' +
      '.pbrr-nav-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; }' +
      '.pbrr-nav-btn { display: inline-flex; align-items: center; gap: 7px; background: rgba(255,255,255,0.04); color: #e2e8f0; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }' +
      '.pbrr-nav-btn.primary { background: rgba(249,115,22,0.12); color: #f97316; border-color: rgba(249,115,22,0.42); }' +
      /* Site-identical Smart Account dropdown (matching My Positions) */
      '.pbrr-acc-row { display: flex; align-items: stretch; gap: 10px; margin: 14px 0 12px; }' +
      '.pbrr-acc-trigger { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; background: rgba(255,255,255,0.03); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; padding: 10px 13px; cursor: pointer; text-align: left; color: #fff; }' +
      '.pbrr-acc-trigger.open { border-color: rgba(249,115,22,0.45); box-shadow: inset 0 1px 0 rgba(249,115,22,0.2); }' +
      '.pbrr-acc-left { display: flex; align-items: center; gap: 10px; min-width: 0; }' +
      '.pbrr-acc-ico { width: 34px; height: 34px; border-radius: 10px; background: rgba(249,115,22,0.14); border: 1px solid rgba(249,115,22,0.32); display: flex; align-items: center; justify-content: center; color: #f97316; flex-shrink: 0; }' +
      '.pbrr-acc-k { font-size: 10px; letter-spacing: 1px; color: #94a3b8; text-transform: uppercase; display: block; }' +
      '.pbrr-acc-title { font-size: 14px; font-weight: 700; color: #ffffff; display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }' +
      '.pbrr-acc-sub { font-size: 11.5px; color: #94a3b8; display: block; }' +
      '.pbrr-acc-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }' +
      '.pbrr-acc-count { width: 24px; height: 24px; border-radius: 999px; background: #f97316; color: #0b0d12; font-size: 11.5px; font-weight: 800; display: inline-flex; align-items: center; justify-content: center; }' +
      /* Balance box replacing the old LIVE pill (v1.0.27); AVS only,
         dollar line removed at the user's request (v1.0.28) */
      '.pbrr-bal-box { flex: 0 0 auto; min-width: 124px; max-width: 160px; display: flex; flex-direction: column; justify-content: center; gap: 2px; background: rgba(34,197,94,0.07); border: 1px solid rgba(34,197,94,0.35); border-radius: 14px; padding: 10px 14px; text-align: left; }' +
      '.pbrr-bal-box-k { font-size: 9.5px; letter-spacing: 1px; color: #4ade80; text-transform: uppercase; font-weight: 800; white-space: nowrap; }' +
      '.pbrr-bal-box-avs { font-size: 17px; font-weight: 800; color: #ffffff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }' +
      '.pbrr-acc-menu { background: rgba(16,18,24,0.96); backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px); border: 1px solid rgba(249,115,22,0.28); border-radius: 16px; padding: 12px; margin-bottom: 14px; box-shadow: 0 16px 36px rgba(0,0,0,0.55); }' +
      '.pbrr-acc-search { width: 100%; background: rgba(255,255,255,0.03); color: #fff; border: 1px solid rgba(249,115,22,0.32); border-radius: 10px; padding: 10px 12px; font-size: 13px; outline: none; margin-bottom: 10px; }' +
      '.pbrr-acc-item { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; background: transparent; border: 1px solid transparent; border-radius: 12px; padding: 10px; cursor: pointer; text-align: left; color: #fff; margin-bottom: 4px; }' +
      '.pbrr-acc-item.selected { background: rgba(249,115,22,0.08); border-color: rgba(249,115,22,0.35); }' +
      '.pbrr-acc-avatar { width: 32px; height: 32px; border-radius: 9px; background: rgba(249,115,22,0.12); border: 1px solid rgba(249,115,22,0.28); color: #f97316; font-size: 13px; font-weight: 700; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }' +
      '.pbrr-list { display: flex; flex-direction: column; gap: 12px; margin-top: 14px; }' +
      '.pbrr-glass-card { background: linear-gradient(180deg, rgba(255,255,255,0.045) 0%, rgba(255,255,255,0.018) 100%); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); border: 1px solid rgba(255,255,255,0.09); box-shadow: inset 0 1px 0 rgba(255,255,255,0.06), 0 8px 24px rgba(0,0,0,0.28); border-radius: 16px; padding: 15px 16px; direction: ltr; text-align: left; }' +
      '.pbrr-glass-card.hl { border-color: rgba(249,115,22,0.42); box-shadow: inset 0 1px 0 rgba(249,115,22,0.22), 0 0 28px rgba(249,115,22,0.08); }' +
      '.pbrr-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }' +
      '.pbrr-date { font-size: 14px; font-weight: 700; color: #e2e8f0; }' +
      '.pbrr-badge { border-radius: 999px; padding: 3px 10px; font-size: 10.5px; font-weight: 800; letter-spacing: 0.6px; text-transform: uppercase; }' +
      '.pbrr-badge.win { background: rgba(34,197,94,0.14); color: #4ade80; border: 1px solid rgba(34,197,94,0.32); }' +
      '.pbrr-badge.loss { background: rgba(239,68,68,0.14); color: #f87171; border: 1px solid rgba(239,68,68,0.32); }' +
      '.pbrr-badge.even { background: rgba(148,163,184,0.14); color: #cbd5e1; border: 1px solid rgba(148,163,184,0.28); }' +
      '.pbrr-pnl { font-size: 22px; font-weight: 800; letter-spacing: -0.3px; margin-bottom: 3px; }' +
      '.pbrr-rounds { font-size: 12px; color: #94a3b8; margin-bottom: 11px; }' +
      '.pbrr-bals { display: flex; flex-direction: column; gap: 6px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.07); }' +
      '.pbrr-bal-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }' +
      '.pbrr-bal-k { color: #94a3b8; }' +
      '.pbrr-bal-v { font-weight: 700; color: #f8fafc; }' +
      '.pbrr-empty { text-align: center; padding: 34px 16px; color: #94a3b8; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 16px; font-size: 14px; }';
    if (document.head) document.head.appendChild(s);
  }

  function parseWei(val) {
    if (val == null || val === '') return 0;
    if (typeof val === 'number') return isFinite(val) ? val : 0;
    var s = String(val).trim();
    if (!/^-?\d+$/.test(s)) {
      var f = parseFloat(s);
      return isFinite(f) ? f : 0;
    }
    try {
      var neg = s.charAt(0) === '-';
      var bi = BigInt(neg ? s.slice(1) : s);
      var scaled = bi / 1000000000000n;
      return (neg ? -1 : 1) * Number(scaled) / 1e6;
    } catch (_) {
      var n = parseFloat(s) / 1e18;
      return isFinite(n) ? n : 0;
    }
  }

  function fmtAvs(num, signed) {
    var n = isFinite(num) ? num : 0;
    var abs = Math.abs(n);
    var str = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (signed) {
      if (n > 0.0049) return '+' + str + ' AVS';
      if (n < -0.0049) return '-' + str + ' AVS';
      return '0.00 AVS';
    }
    return (n < -0.0049 ? '-' : '') + str + ' AVS';
  }

  function shortAddr(addr) {
    if (!addr || addr.length < 12) return addr || '';
    return addr.slice(0, 6) + '...' + addr.slice(-4);
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isPositionsPath() {
    try { return window.location.pathname === '/positions'; } catch (_) { return false; }
  }

  function setAllRoundsMode(active) {
    allRoundsActive = !!active;
    try {
      if (allRoundsActive) {
        sessionStorage.setItem('__pb_allrounds_active', '1');
        if (isPositionsPath() && window.location.search.indexOf('allrounds=1') === -1) {
          window.history.replaceState(null, '', '/positions?allrounds=1');
        }
      } else {
        sessionStorage.removeItem('__pb_allrounds_active');
        if (isPositionsPath() && window.location.search.indexOf('allrounds=1') !== -1) {
          window.history.replaceState(null, '', '/positions');
        }
      }
    } catch (_) {}
  }

  function checkQueryFlag() {
    try {
      var u = new URL(window.location.href);
      if (u.pathname === '/positions') {
        if (u.searchParams.get('allrounds') === '1' || sessionStorage.getItem('__pb_allrounds_active') === '1') {
          allRoundsActive = true;
          sessionStorage.setItem('__pb_allrounds_active', '1');
          if (u.searchParams.get('allrounds') !== '1') {
            window.history.replaceState(null, '', '/positions?allrounds=1');
          }
        }
      } else {
        allRoundsActive = false;
        sessionStorage.removeItem('__pb_allrounds_active');
      }
    } catch (_) {}
  }

  // ---- AVS/USD price (v1.0.27): captured, never invented. Since
  // v1.0.28 it is internal only (the balance box shows AVS alone, no
  // dollar line): it only converts a USD-only account balance field
  // back to AVS if that is all pbswap/me provides.
  function saneAvsPrice(p) {
    return (isFinite(p) && p >= 0.0001 && p <= 10000) ? p : null;
  }

  function setAvsUsdPrice(p) {
    p = saneAvsPrice(p);
    if (!p) return;
    var changed = !avsUsdPrice || Math.abs(p - avsUsdPrice) / avsUsdPrice > 0.001;
    avsUsdPrice = p;
    avsUsdPriceAt = Date.now();
    try { localStorage.setItem('__pb_avs_usd_price', JSON.stringify({ p: p, t: avsUsdPriceAt })); } catch (_) {}
    if (changed && resultsOverlay && resultsOverlay.style.display !== 'none') renderResultsRound();
  }

  function pickPriceField(obj) {
    if (!obj || typeof obj !== 'object') return null;
    var fields = ['avsPrice', 'priceUsd', 'usdPrice', 'avsUsdPrice', 'avsUsd', 'usdPerAvs', 'price'];
    for (var i = 0; i < fields.length; i++) {
      var raw = obj[fields[i]];
      if (raw == null || raw === '' || typeof raw === 'object') continue;
      var n = parseFloat(String(raw).replace(/,/g, ''));
      if (!isFinite(n) || n <= 0) continue;
      if (n > 1e6) n = n / 1e18; // wei-scaled price
      var p = saneAvsPrice(n);
      if (p) return p;
    }
    return null;
  }

  function pickUsdField(obj) {
    if (!obj || typeof obj !== 'object') return null;
    var fields = ['usdValue', 'valueUsd', 'amountUsd', 'usdAmount', 'balanceUsd', 'usd', 'dollars'];
    for (var i = 0; i < fields.length; i++) {
      var raw = obj[fields[i]];
      if (raw == null || raw === '' || typeof raw === 'object') continue;
      var n = parseFloat(String(raw).replace(/,/g, ''));
      if (isFinite(n) && n > 0) return n;
    }
    return null;
  }

  // Defensive pbswap account parsing (v1.0.27 root-cause fix): the selected
  // account's name/address were known but its balance was missing, so its
  // balance field name differs from shares/avs/avsBalance. Accept every
  // plausible variant, including a nested {shares|avs|amount|value} object.
  function pickBalanceRaw(a) {
    if (!a || typeof a !== 'object') return null;
    var fields = ['shares', 'avs', 'avsBalance', 'availableShares', 'available',
      'balance', 'balanceShares', 'avsShares', 'availableAvs', 'amount'];
    for (var i = 0; i < fields.length; i++) {
      var raw = a[fields[i]];
      if (raw == null || raw === '') continue;
      if (typeof raw === 'object') {
        var nested = pickBalanceRaw(raw);
        if (nested != null) return nested;
        continue;
      }
      return raw;
    }
    return null;
  }

  function pickAccountAddress(a) {
    if (!a || typeof a !== 'object') return '';
    var fields = ['address', 'account', 'smartAccount', 'smart_account',
      'accountAddress', 'wallet', 'owner', 'id'];
    for (var i = 0; i < fields.length; i++) {
      var raw = a[fields[i]];
      if (raw == null) continue;
      var s = String(raw).trim().toLowerCase();
      if (/^0x[0-9a-f]{10,}$/.test(s)) return s;
    }
    return '';
  }

  // ---- Generic balance walker (v1.0.28) ----
  // Root cause of the single-account "— AVS" / missing Start-End rows:
  // account names/addresses and the all-accounts total were known, but
  // no per-account balance was ever captured, because pbswap/me's
  // per-account balance field/shape is not one pickBalanceRaw matched
  // (live shape unverified). Instead of guessing one more field name,
  // deep-walk ANY same-origin /avs/ JSON (our pbswap/statement fetches
  // plus intercepted site responses) and extract account -> available
  // AVS + name wherever an address sits next to a plausible balance:
  // flat fields, balances:{AVS}, balance:{avs/shares/amount/value},
  // assets:[{symbol:'AVS',amount}], {address: balance} maps, nested
  // account objects. Round rows are excluded (funded/result shares are
  // NOT balances), implausible values are rejected, and a partial
  // per-account sum never shrinks the known all-accounts total.
  function pbBalanceValue(raw) {
    if (raw == null || raw === '' || typeof raw === 'boolean' || typeof raw === 'object') return null;
    if (typeof raw === 'number') {
      if (!isFinite(raw) || raw < 0) return null;
      if (raw >= 1e15) raw = raw / 1e18; // wei-scaled number
      return raw <= 1e9 ? raw : null;
    }
    var s = String(raw).trim().replace(/,/g, '');
    if (/^\d+$/.test(s) && s.length >= 15) {
      try {
        var v = Number(BigInt(s) / 1000000000000n) / 1e6; // wei integer string
        return (isFinite(v) && v >= 0 && v <= 1e9) ? v : null;
      } catch (_) { return null; }
    }
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    var n = parseFloat(s);
    return (isFinite(n) && n >= 0 && n <= 1e9) ? n : null;
  }

  function pbWalkBalances(root) {
    var balances = Object.create(null);
    var names = Object.create(null);
    var trusted = Object.create(null);
    var scores = Object.create(null);
    var total = null;
    var nodes = 0;
    var ADDR = /^0x[0-9a-fA-F]{40}$/;
    // Strong, unambiguous balance field names: accepted next to any address.
    var T1 = { availableShares: 1, availableAvs: 1, avsBalance: 1, balanceAvs: 1,
      availableBalance: 1, shareBalance: 1, vaultShares: 1, smartAccountBalance: 1,
      walletAvs: 1, walletBalance: 1, accountBalance: 1, depositedAvs: 1,
      freeAvs: 1, unlockedAvs: 1, liquidAvs: 1, spendableAvs: 1, usableAvs: 1,
      equityAvs: 1, avsEquity: 1, totalAvs: 1 };
    // Plausible in this API, but only outside round rows (checked by caller).
    var T2 = { shares: 1, avs: 1, balance: 1, available: 1, avsShares: 1, balanceShares: 1 };
    // Generic names: only inside an account-like container (accounts /
    // wallets / smartAccounts ...) or an address-keyed map, so a random
    // transaction "amount" next to an address is never taken as balance.
    var T3 = { amount: 1, value: 1, total: 1, funds: 1, credit: 1, equity: 1, deposited: 1 };
    var NAMEF = ['name', 'label', 'title', 'username', 'accountName', 'displayName'];
    var ADDRF = ['address', 'account', 'smartAccount', 'smart_account',
      'accountAddress', 'wallet', 'walletAddress', 'smartWallet', 'owner'];
    var SKIP = { funded: 1, result: 1, returned: 1, price: 1, prices: 1 };
    var TOTALF = ['totalAvailableAvs', 'totalAvsBalance', 'totalBalanceAvs',
      'availableAvsTotal', 'totalSmartAccountBalance', 'totalAvailable', 'availableAvs'];
    function record(addr, raw, score, trust) {
      var v = pbBalanceValue(raw);
      if (v == null || !addr) return;
      if (scores[addr] == null || score > scores[addr]) {
        balances[addr] = v;
        scores[addr] = score;
      }
      if (trust) trusted[addr] = true;
    }
    function fromContainer(addr, cont, trust) {
      if (!cont || typeof cont !== 'object') return;
      if (Array.isArray(cont)) {
        cont.forEach(function (it) {
          if (!it || typeof it !== 'object') return;
          var sym = String(it.symbol || it.currency || it.token || it.asset || '').toUpperCase();
          if (sym !== 'AVS') return;
          record(addr, it.amount, 3, true);
          record(addr, it.shares, 3, true);
          record(addr, it.balance, 3, true);
          record(addr, it.available, 3, true);
          record(addr, it.value, 3, true);
        });
        return;
      }
      record(addr, cont.AVS, 3, true);
      record(addr, cont.avs, 3, true);
      record(addr, cont.shares, 3, true);
      record(addr, cont.amount, 3, true);
      record(addr, cont.available, 3, true);
      record(addr, cont.value, 3, true);
      record(addr, cont.balance, 3, true);
    }
    function extractFrom(addr, obj, accountLike) {
      var hasName = false;
      NAMEF.forEach(function (f) {
        var nv = obj[f];
        if (typeof nv === 'string' && nv.trim() && nv.trim().length <= 64 && !ADDR.test(nv.trim())) {
          hasName = true;
          if (!names[addr]) names[addr] = nv.trim();
        }
      });
      if (accountLike) trusted[addr] = true;
      Object.keys(obj).forEach(function (k) {
        if (SKIP[k]) return;
        var v = obj[k];
        if (v && typeof v === 'object') {
          if (k === 'balances' || k === 'balance' || k === 'assets' ||
              k === 'tokens' || k === 'holdings' || k === 'currencies') {
            fromContainer(addr, v, accountLike);
          }
          return;
        }
        if (v == null) return;
        if (T1[k]) record(addr, v, 3, true);
        else if (T2[k]) record(addr, v, 2, accountLike);
        else if (T3[k] && (accountLike || hasName)) record(addr, v, 1, accountLike);
      });
    }
    function walk(node, depth, accountLike) {
      if (!node || typeof node !== 'object' || depth > 8 || ++nodes > 20000) return;
      if (Array.isArray(node)) {
        node.forEach(function (it) { walk(it, depth + 1, accountLike); });
        return;
      }
      var roundLike = ('funded' in node) || ('joinedAt' in node) ||
        ('closedAt' in node) || (('status' in node) && ('account' in node));
      var addr = '';
      for (var i = 0; i < ADDRF.length && !addr; i++) {
        var av = node[ADDRF[i]];
        if (typeof av === 'string' && ADDR.test(av.trim())) addr = av.trim().toLowerCase();
      }
      if (addr && !roundLike) extractFrom(addr, node, accountLike);
      if (!addr && depth <= 3) {
        TOTALF.forEach(function (k) {
          if (node[k] != null && typeof node[k] !== 'object') {
            var tv = pbBalanceValue(node[k]);
            if (tv != null && tv > 0 && (total == null || tv > total)) total = tv;
          }
        });
      }
      Object.keys(node).forEach(function (k) {
        if (SKIP[k]) return;
        var v = node[k];
        if (ADDR.test(k)) {
          var mAddr = k.toLowerCase();
          if (v != null && typeof v !== 'object') record(mAddr, v, 3, true);
          else if (v && typeof v === 'object' && !Array.isArray(v)) extractFrom(mAddr, v, true);
          if (v && typeof v === 'object') walk(v, depth + 1, true);
          return;
        }
        if (v && typeof v === 'object') {
          walk(v, depth + 1, accountLike || /account|wallet|smart|owner/i.test(k));
        }
      });
    }
    walk(root, 0, false);
    return { balances: balances, names: names, trusted: trusted, total: total };
  }

  function persistBalances() {
    try {
      if (availableAvsCache !== null) localStorage.setItem('__pb_last_avail_avs', String(availableAvsCache));
      localStorage.setItem('__pb_last_acc_bals', JSON.stringify(accountBalances));
      localStorage.setItem('__pb_last_acc_names', JSON.stringify(accountNames));
      localStorage.setItem('__pb_prefix_bals', JSON.stringify(prefixBalances));
    } catch (_) {}
  }

  // Merge walked balances into state. acceptUnknown=false (network
  // interception) only takes addresses already known or captured from
  // an account-like/trusted shape, so bot/creator addresses in other
  // site responses cannot pollute the account picker. The total only
  // moves on an explicit total field or a walk that itself covered
  // every known account — a partial sum never shrinks it.
  function applyWalkedBalances(walked, acceptUnknown) {
    if (!walked) return false;
    var changed = false;
    var known = Object.create(null);
    knownAccountList().forEach(function (acc) { known[acc] = true; });
    var applied = Object.create(null);
    Object.keys(walked.balances || {}).forEach(function (addr) {
      if (!acceptUnknown && !known[addr] && !(walked.trusted && walked.trusted[addr])) return;
      var v = walked.balances[addr];
      if (!isFinite(v) || v < 0) return;
      applied[addr] = v;
      if (v === 0 && accountBalances[addr] > 0) return; // never clobber with a stray zero
      if (accountBalances[addr] == null || Math.abs(accountBalances[addr] - v) > 0.005) {
        accountBalances[addr] = v;
        changed = true;
      }
    });
    Object.keys(walked.names || {}).forEach(function (addr) {
      if (!acceptUnknown && !known[addr] && !(walked.trusted && walked.trusted[addr])) return;
      var nm = walked.names[addr];
      if (nm && accountNames[addr] !== nm) { accountNames[addr] = nm; changed = true; }
    });
    if (changed) accountBalancesAt = Date.now();
    var list = knownAccountList();
    var walkSum = 0;
    var walkComplete = list.length > 0;
    list.forEach(function (acc) {
      if (applied[acc] != null) walkSum += applied[acc];
      else walkComplete = false;
    });
    var newTotal = null;
    if (walkComplete && walkSum > 0) newTotal = walkSum;
    else if (walked.total != null && walked.total > 0) newTotal = walked.total;
    if (newTotal != null && newTotal >= walkSum - 0.005) {
      if (availableAvsCache === null || Math.abs(newTotal - availableAvsCache) > 0.005) changed = true;
      availableAvsCache = newTotal;
      availableAvsAt = Date.now();
    }
    if (changed) {
      persistBalances();
      if (resultsOverlay && resultsOverlay.style.display !== 'none') renderResultsRound();
    }
    return changed;
  }

  // Same-origin network interception (v1.0.28): if per-account
  // balances live in a response the SITE fetches (not pbswap/me),
  // capture them from there. Read-only clone parsing of /avs/ JSON;
  // never touches headers/cookies/tokens, never alters, delays or
  // breaks the site's own requests — every error is swallowed.
  function isAvsApiUrl(url) {
    try {
      var u = new URL(String(url || ''), window.location.href);
      return u.origin === window.location.origin && u.pathname.indexOf('/avs/') !== -1;
    } catch (_) { return false; }
  }

  function installNetworkInterceptor() {
    if (window.__pbNetHooked) return;
    window.__pbNetHooked = true;
    try {
      var origFetch = window.fetch;
      if (origFetch && !origFetch.__pbWrapped) {
        var wrappedFetch = function (input) {
          var p = origFetch.apply(this, arguments);
          try {
            var url = (typeof input === 'string') ? input : ((input && input.url) || '');
            if (isAvsApiUrl(url) && p && p.then) {
              p.then(function (res) {
                try {
                  if (res && res.clone) {
                    res.clone().json().then(function (j) {
                      try { applyWalkedBalances(pbWalkBalances(j), false); } catch (_) {}
                    }).catch(function () {});
                  }
                } catch (_) {}
              }, function () {});
            }
          } catch (_) {}
          return p;
        };
        wrappedFetch.__pbWrapped = true;
        window.fetch = wrappedFetch;
      }
    } catch (_) {}
    try {
      var XHR = window.XMLHttpRequest;
      if (XHR && XHR.prototype && !XHR.prototype.__pbWrapped) {
        var origOpen = XHR.prototype.open;
        var origSend = XHR.prototype.send;
        XHR.prototype.open = function (method, url) {
          try { this.__pbUrl = url; } catch (_) {}
          return origOpen.apply(this, arguments);
        };
        XHR.prototype.send = function () {
          try {
            var xhr = this;
            if (isAvsApiUrl(xhr.__pbUrl || '')) {
              xhr.addEventListener('load', function () {
                try {
                  var j = null;
                  if (xhr.responseType === 'json') j = xhr.response;
                  else if (!xhr.responseType || xhr.responseType === 'text') {
                    j = JSON.parse(xhr.responseText || 'null');
                  }
                  if (j) applyWalkedBalances(pbWalkBalances(j), false);
                } catch (_) {}
              });
            }
          } catch (_) {}
          return origSend.apply(this, arguments);
        };
        XHR.prototype.__pbWrapped = true;
      }
    } catch (_) {}
  }

  function fmtUsd(num) {
    var n = isFinite(num) ? num : 0;
    var str = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (n < -0.0049 ? '-$' : '$') + str;
  }

  // Pure balance resolution (unit-tested): direct per-account balance, else
  // derivation fallback — total minus known balances, only when exactly one
  // account in the union is missing and the caller says data is fresh.
  function pbResolveBalance(selectedAcc, totalAvs, balances, allAccounts, fresh) {
    if (selectedAcc === 'all') {
      return (totalAvs != null && isFinite(totalAvs)) ? totalAvs : null;
    }
    if (balances && balances[selectedAcc] != null && isFinite(balances[selectedAcc])) {
      return balances[selectedAcc];
    }
    if (!fresh || totalAvs == null || !isFinite(totalAvs)) return null;
    var union = Object.create(null);
    (allAccounts || []).forEach(function (acc) { if (acc) union[acc] = true; });
    Object.keys(balances || {}).forEach(function (acc) { union[acc] = true; });
    var missing = [];
    var knownSum = 0;
    Object.keys(union).forEach(function (acc) {
      if (balances && balances[acc] != null && isFinite(balances[acc])) knownSum += balances[acc];
      else missing.push(acc);
    });
    if (missing.length === 1 && missing[0] === selectedAcc) {
      var derived = totalAvs - knownSum;
      if (derived >= -0.005) return Math.max(derived, 0);
    }
    return null;
  }

  function pbInPositionAvs(rows, selectedAcc) {
    var sum = 0;
    (rows || []).forEach(function (r) {
      if (selectedAcc !== 'all' && r.account !== selectedAcc) return;
      if (r.status === 'trading' || r.status === 'funding' || r.status === 'settling') {
        sum += r.fundedAvs || 0;
      }
    });
    return sum;
  }

  // Balance box replacing LIVE (v1.0.27). AVS only since v1.0.28:
  // the dollar line was removed entirely at the user's request
  // («خانة الدولار خلاص الغيها بالكل يكفي تعرض لي ال avs»).
  function pbBalanceBoxHtml(balanceAvs) {
    var avsTxt = (balanceAvs != null && isFinite(balanceAvs)) ? fmtAvs(balanceAvs, false) : '— AVS';
    return '<div class="pbrr-bal-box">' +
      '<span class="pbrr-bal-box-k">Balance</span>' +
      '<span class="pbrr-bal-box-avs">' + escHtml(avsTxt) + '</span>' +
    '</div>';
  }

  function knownAccountList() {
    var list = [];
    Object.keys(accountNames).forEach(function (acc) { if (list.indexOf(acc) === -1) list.push(acc); });
    Object.keys(accountBalances).forEach(function (acc) { if (list.indexOf(acc) === -1) list.push(acc); });
    (statementCache || []).forEach(function (r) {
      if (r.account && list.indexOf(r.account) === -1) list.push(r.account);
    });
    return list;
  }

  // Selected scope's available balance with every fallback (v1.0.27):
  // direct map (incl. persisted) -> My Positions DOM prefix capture ->
  // total-minus-known derivation when fresh and exactly one account missing.
  function resolveSelectedBalance(selectedAcc) {
    if (selectedAcc !== 'all' &&
        !(accountBalances[selectedAcc] != null && isFinite(accountBalances[selectedAcc]))) {
      var prefix = selectedAcc.slice(0, 6);
      if (prefixBalances[prefix] != null && isFinite(prefixBalances[prefix])) {
        return prefixBalances[prefix]; // fallback (b): DOM capture for this account
      }
    }
    var now = Date.now();
    // Derivation fallback (a) requires a fresh total; per-account values may
    // come from the last fetch or the persisted map.
    var fresh = availableAvsAt > 0 && (now - availableAvsAt < 10 * 60 * 1000);
    return pbResolveBalance(selectedAcc, availableAvsCache, accountBalances, knownAccountList(), fresh);
  }

  function getPositionsHeroText() {
    try {
      var heroR = document.querySelector('[data-testid="page-positions"] .hero-r');
      return heroR ? (heroR.innerText || heroR.textContent || '') : '';
    } catch (_) { return ''; }
  }

  // Scrape the site's My Positions account-picker items when they show
  // an address prefix together with an AVS amount (v1.0.28). Only
  // inside picker-like containers (menu/dropdown/popover/listbox), so
  // round cards showing a funded amount are never taken as a balance.
  // Throttled; no-op when no such elements exist.
  function scrapeAccountPickerBalances() {
    var now = Date.now();
    if (now - lastPickerScrapeAt < 2000) return;
    lastPickerScrapeAt = now;
    try {
      var page = document.querySelector('[data-testid="page-positions"]');
      if (!page) return;
      var els = page.querySelectorAll('button, li, [class*="acc"], [class*="wallet"], [class*="option"], [class*="item"]');
      var changed = false;
      var scanned = 0;
      for (var i = 0; i < els.length && scanned < 400; i++) {
        var el = els[i];
        if (el.closest && el.closest('#__pb_rr_overlay')) continue;
        var host = el.closest ? el.closest('[class*="menu"], [class*="dropdown"], [class*="popover"], [class*="picker"], [class*="select"], [role="listbox"], [role="menu"], [role="dialog"]') : null;
        if (!host) continue;
        if (el.children && el.children.length > 8) continue;
        var txt = (el.textContent || '').trim();
        if (!txt || txt.length > 220) continue;
        scanned++;
        var pm = txt.match(/0x[0-9a-fA-F]{4,}/);
        var avsM = txt.match(/([\d,]+(?:\.\d+)?)\s*AVS/i);
        if (!pm || !avsM) continue;
        var v = parseFloat(avsM[1].replace(/,/g, ''));
        if (!isFinite(v) || v < 0 || v > 1e9) continue;
        var prefix = pm[0].toLowerCase().slice(0, 6);
        var matches = knownAccountList().filter(function (acc) { return acc.indexOf(prefix) === 0; });
        if (matches.length === 1) {
          if (accountBalances[matches[0]] == null || Math.abs(accountBalances[matches[0]] - v) > 0.005) {
            accountBalances[matches[0]] = v;
            changed = true;
          }
        }
        if (matches.length <= 1 &&
            (prefixBalances[prefix] == null || Math.abs(prefixBalances[prefix] - v) > 0.005)) {
          prefixBalances[prefix] = v;
          changed = true;
        }
      }
      if (changed) {
        accountBalancesAt = Date.now();
        persistBalances();
        if (resultsOverlay && resultsOverlay.style.display !== 'none') renderResultsRound();
      }
    } catch (_) {}
  }

  function captureAvailableAvsFromDom() {
    try {
      scrapeAccountPickerBalances();
      var kpis = document.querySelectorAll('[data-testid="page-positions"] .kpis .kpi');
      if (!kpis || kpis.length < 4) return;

      // Price from KPI $/AVS pairs: largest AVS card (Smart Accounts) wins.
      var bestAvs = 0;
      var bestPrice = null;
      for (var i = 0; i < kpis.length; i++) {
        var txt = kpis[i].textContent || '';
        var usdM = txt.match(/\$\s*([\d,]+(?:\.\d+)?)/);
        var avsM = txt.match(/([\d,]+(?:\.\d+)?)\s*AVS/i);
        if (!usdM || !avsM) continue;
        var usd = parseFloat(usdM[1].replace(/,/g, ''));
        var avs = parseFloat(avsM[1].replace(/,/g, ''));
        if (isFinite(usd) && isFinite(avs) && avs >= 20 && usd > 0 && avs > bestAvs) {
          var p = saneAvsPrice(usd / avs);
          if (p) { bestAvs = avs; bestPrice = p; }
        }
      }
      if (bestPrice) setAvsUsdPrice(bestPrice);

      var smartCard = kpis[3];
      var cur2 = smartCard.querySelector('small.cur2');
      if (!cur2) return;
      var m = (cur2.textContent || '').match(/([\d,]+(?:\.\d+)?)\s*AVS/i);
      if (!m) return;
      var v = parseFloat(m[1].replace(/,/g, ''));
      if (!isFinite(v)) return;
      // Scope must be explicit (v1.0.28): the Smart Accounts KPI is the
      // all-accounts total ONLY when All accounts is indicated; a
      // single account's KPI must never overwrite the total, and an
      // unknown scope updates nothing.
      var heroTxt = getPositionsHeroText();
      var prefix = detectSelectedAccountPrefix();
      if (!prefix && /all accounts/i.test(heroTxt)) {
        if (availableAvsCache === null || Math.abs(v - availableAvsCache) > 0.005) {
          availableAvsCache = v;
          try { localStorage.setItem('__pb_last_avail_avs', String(v)); } catch (_) {}
        }
        availableAvsAt = Date.now();
      } else if (prefix) {
        // Single account selected on My Positions: Smart Accounts KPI is
        // that account's balance — capture it (fallback (b), v1.0.27;
        // name-based detection + always-refresh in v1.0.28).
        if (prefixBalances[prefix] == null || Math.abs(v - prefixBalances[prefix]) > 0.005) {
          prefixBalances[prefix] = v;
          try { localStorage.setItem('__pb_prefix_bals', JSON.stringify(prefixBalances)); } catch (_) {}
        }
        var matches = knownAccountList().filter(function (acc) { return acc.indexOf(prefix) === 0; });
        if (matches.length === 1 &&
            (accountBalances[matches[0]] == null || Math.abs(accountBalances[matches[0]] - v) > 0.005)) {
          accountBalances[matches[0]] = v;
          accountBalancesAt = Date.now();
          persistBalances();
        }
      }
    } catch (_) {}
  }

  var walletApiFetching = false;
  var lastWalletApiAt = 0;
  var rawFreeAvsByAccount = Object.create(null);
  var activeWalletCount = 0;

  function computeFundingByAccount() {
    var map = Object.create(null);
    if (!Array.isArray(statementCache)) return map;
    for (var i = 0; i < statementCache.length; i++) {
      var r = statementCache[i];
      if (r && r.status === 'funding' && r.account) {
        map[r.account] = (map[r.account] || 0) + (r.fundedAvs || 0);
      }
    }
    return map;
  }

  function recomputeBalancesFromRawFree() {
    var addrs = Object.keys(rawFreeAvsByAccount);
    if (!addrs.length) return;
    var fundingMap = computeFundingByAccount();
    var sumAvail = 0;
    var changed = false;
    for (var i = 0; i < addrs.length; i++) {
      var addr = addrs[i];
      var freeAvs = rawFreeAvsByAccount[addr];
      if (!isFinite(freeAvs)) continue;
      var avail = Math.max(0, freeAvs - (fundingMap[addr] || 0));
      if (accountBalances[addr] == null || Math.abs(accountBalances[addr] - avail) > 0.005) {
        accountBalances[addr] = avail;
        changed = true;
      }
      sumAvail += avail;
    }
    if (activeWalletCount > 0 && addrs.length >= activeWalletCount) {
      if (availableAvsCache === null || Math.abs(availableAvsCache - sumAvail) > 0.005) changed = true;
      availableAvsCache = sumAvail;
      availableAvsAt = Date.now();
    }
    if (changed) {
      accountBalancesAt = Date.now();
      persistBalances();
    }
  }

  /**
   * Direct official smart-account balance loader (same endpoints My Positions uses):
   * 1) GET /avs/v2/auth/wallet/accounts
   * 2) GET /avs/v2/auth/wallet/balances?accountId=<id> (in parallel for all active BSC accounts)
   * Loads every sub-account's exact name + AVS balance automatically without ever visiting My Positions.
   */
  function fetchWalletAccountsAndBalances(force) {
    var now = Date.now();
    if (walletApiFetching) return;
    if (!force && lastWalletApiAt > 0 && (now - lastWalletApiAt < 12000)) return;
    walletApiFetching = true;
    lastWalletApiAt = now;

    fetch('/avs/v2/auth/wallet/accounts', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (json) {
        if (!json || json.ok !== true || !Array.isArray(json.accounts)) {
          walletApiFetching = false;
          return;
        }
        var seen = Object.create(null);
        var active = [];
        for (var i = 0; i < json.accounts.length; i++) {
          var a = json.accounts[i];
          if (!a || a.status !== 'active' || Number(a.chainId) !== 56) continue;
          var addr = String(a.address || '').toLowerCase();
          if (!/^0x[0-9a-f]{40}$/.test(addr) || seen[addr]) continue;
          seen[addr] = true;
          var nm = String(a.name || '').trim();
          if (nm) accountNames[addr] = nm;
          active.push({ id: String(a.id), address: addr, name: nm });
        }
        if (!active.length) {
          walletApiFetching = false;
          return;
        }

        return Promise.all(active.map(function (acc) {
          return fetch('/avs/v2/auth/wallet/balances?accountId=' + encodeURIComponent(acc.id), {
            cache: 'no-store',
            credentials: 'same-origin'
          })
            .then(function (res) { return res.ok ? res.json() : null; })
            .then(function (bj) {
              if (!bj || bj.ok !== true || !bj.balances) return null;
              var rawFree = bj.balances.freeAVS != null ? bj.balances.freeAVS : bj.balances.avsShares;
              if (rawFree == null) return null;
              var freeAvs = parseWei(rawFree);
              return isFinite(freeAvs) ? { address: acc.address, freeAvs: freeAvs } : null;
            })
            .catch(function () { return null; });
        })).then(function (results) {
          walletApiFetching = false;
          activeWalletCount = active.length;
          var fundingMap = computeFundingByAccount();
          var sumAvail = 0;
          var okCount = 0;
          var changed = false;

          for (var j = 0; j < results.length; j++) {
            var item = results[j];
            if (!item) continue;
            rawFreeAvsByAccount[item.address] = item.freeAvs;
            var funding = fundingMap[item.address] || 0;
            var avail = Math.max(0, item.freeAvs - funding);
            if (accountBalances[item.address] == null || Math.abs(accountBalances[item.address] - avail) > 0.005) {
              accountBalances[item.address] = avail;
              changed = true;
            }
            sumAvail += avail;
            okCount++;
          }

          if (okCount > 0) {
            accountBalancesAt = Date.now();
            if (okCount === active.length) {
              if (availableAvsCache === null || Math.abs(availableAvsCache - sumAvail) > 0.005) changed = true;
              availableAvsCache = sumAvail;
              availableAvsAt = Date.now();
            }
            persistBalances();
            if (resultsOverlay && resultsOverlay.style.display !== 'none') {
              renderResultsRound();
            }
          } else if (changed) {
            persistBalances();
          }
        });
      })
      .catch(function () {
        walletApiFetching = false;
      });
  }

  function fetchAvailableAvsFromApi(force) {
    // Always fetch exact per-account smart wallet balances directly (works from ANY page)
    fetchWalletAccountsAndBalances(force);
    var now = Date.now();
    if (balancesFetching) return;
    if (!force && now - lastBalancesFetchAt < 2000) return;
    balancesFetching = true;
    lastBalancesFetchAt = now;
    fetch('/avs/v2/pbswap/me', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (json) {
        balancesFetching = false;
        if (!json || json.ok === false) return;
        // Generic walker first (v1.0.28): captures per-account balances
        // whatever shape pbswap/me actually returns.
        try { applyWalkedBalances(pbWalkBalances(json), true); } catch (_) {}
        var changed = false;
        var topPrice = pickPriceField(json) ||
          (json.balances ? pickPriceField(json.balances) : null) ||
          (json.data ? pickPriceField(json.data) : null);
        if (topPrice) setAvsUsdPrice(topPrice);

        var accountsArr = Array.isArray(json.accounts) ? json.accounts
          : (Array.isArray(json.smartAccounts) ? json.smartAccounts
          : (Array.isArray(json.wallets) ? json.wallets
          : (json.data && Array.isArray(json.data.accounts) ? json.data.accounts : null)));

        if (accountsArr) {
          var sum = 0;
          var foundCount = 0;
          var missingCount = 0;
          for (var i = 0; i < accountsArr.length; i++) {
            var a = accountsArr[i];
            if (!a || typeof a !== 'object') continue;
            var addr = pickAccountAddress(a);
            var nm = String(a.name || a.label || a.title || a.username || '').trim();
            if (addr && nm && accountNames[addr] !== nm) { accountNames[addr] = nm; changed = true; }
            var raw = pickBalanceRaw(a);
            var usdVal = pickUsdField(a);
            var val = null;
            if (raw != null) val = parseWei(raw);
            else if (usdVal != null && avsUsdPrice) val = usdVal / avsUsdPrice; // USD-only fallback
            if (val != null && isFinite(val)) {
              sum += val;
              foundCount++;
              if (addr && (accountBalances[addr] == null || Math.abs(accountBalances[addr] - val) > 0.005)) {
                accountBalances[addr] = val;
                changed = true;
              }
              if (usdVal != null && val > 0) setAvsUsdPrice(usdVal / val);
            } else if (addr) {
              missingCount++;
            }
          }
          if (foundCount > 0) {
            accountBalancesAt = Date.now();
            // Only a complete sum may replace the all-accounts total; a
            // partial sum (one account's balance field unparsed) must not
            // shrink it — the DOM/persisted total + derivation fallback
            // then recover the missing account (v1.0.27).
            if (missingCount === 0) {
              if (availableAvsCache === null || Math.abs(sum - availableAvsCache) > 0.005) changed = true;
              availableAvsCache = sum;
              availableAvsAt = Date.now();
            }
          }
        } else if (json.balances && (json.balances.AVS != null || json.balances.shares != null)) {
          var total = parseWei(json.balances.AVS != null ? json.balances.AVS : json.balances.shares);
          if (isFinite(total)) {
            if (availableAvsCache === null || Math.abs(total - availableAvsCache) > 0.005) changed = true;
            availableAvsCache = total;
            availableAvsAt = Date.now();
            var balUsd = pickUsdField(json.balances);
            if (balUsd != null && total > 0) setAvsUsdPrice(balUsd / total);
          }
        }
        try {
          if (availableAvsCache !== null) localStorage.setItem('__pb_last_avail_avs', String(availableAvsCache));
          localStorage.setItem('__pb_last_acc_bals', JSON.stringify(accountBalances));
          localStorage.setItem('__pb_last_acc_names', JSON.stringify(accountNames));
        } catch (_) {}
        if (changed && resultsOverlay && resultsOverlay.style.display !== 'none') renderResultsRound();
      })
      .catch(function () { balancesFetching = false; });
  }

  function fetchStatementIfNeeded(force) {
    var now = Date.now();
    if (fetching) return;
    if (!force && statementCache && (now - lastFetchAt < 4000)) return;
    if (!force && lastError && (now - lastFetchAt < 3000)) return;
    fetching = true;
    fetch('/avs/v2/pb2/statement', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (json) {
        fetching = false;
        if (!json || json.ok !== true || !Array.isArray(json.rows)) {
          throw new Error((json && json.message) || 'Unavailable');
        }
        // Walker over the statement response too (v1.0.28): round rows
        // are excluded inside, any account balances elsewhere are kept.
        try { applyWalkedBalances(pbWalkBalances(json), true); } catch (_) {}
        // AVS/USD price from statement usd fields beside shares, if present
        // (v1.0.27): most recent row with both wins.
        var stmtPrice = pickPriceField(json);
        for (var pi = 0; pi < json.rows.length; pi++) {
          var prow = json.rows[pi] || {};
          var parts = [prow.funded, prow.result, prow.returned];
          for (var pj = 0; pj < parts.length; pj++) {
            var part = parts[pj];
            if (!part || typeof part !== 'object') continue;
            var partUsd = pickUsdField(part);
            var partAvs = part.shares != null ? parseWei(part.shares) : null;
            if (partUsd != null && partAvs != null && partAvs > 1) {
              var ratio = saneAvsPrice(partUsd / partAvs);
              if (ratio) stmtPrice = ratio;
            }
          }
        }
        if (stmtPrice) setAvsUsdPrice(stmtPrice);
        statementCache = json.rows.map(function (r) {
          var fObj = r.funded || {};
          var resObj = r.result || null;
          return {
            account: String(r.account || '').toLowerCase(),
            status: String(r.status || 'trading').toLowerCase(),
            joinedAt: Number(r.joinedAt || 0),
            closedAt: r.closedAt == null ? null : Number(r.closedAt),
            fundedAvs: parseWei(fObj.shares),
            resultAvs: resObj ? parseWei(resObj.shares) : null
          };
        });
        lastError = null;
        lastFetchAt = Date.now();
        recomputeBalancesFromRawFree();
        tick();
        if (resultsOverlay && resultsOverlay.style.display !== 'none') renderResultsRound();
      })
      .catch(function (err) {
        fetching = false;
        lastError = (err && err.message) ? err.message : 'Error';
        lastFetchAt = Date.now();
        tick();
        if (resultsOverlay && resultsOverlay.style.display !== 'none') renderResultsRound();
      });
  }

  function detectSelectedAccountPrefix() {
    try {
      var txt = getPositionsHeroText().trim();
      if (!txt || /all accounts/i.test(txt)) return null;
      var m = txt.match(/0x[0-9a-fA-F]{4,}/);
      if (m) return m[0].toLowerCase().slice(0, 6);
      // Name-only hero (v1.0.28): a single known account name in the
      // hero means that account is selected, even with no 0x prefix.
      var hits = [];
      Object.keys(accountNames).forEach(function (acc) {
        var nm = accountNames[acc];
        if (nm && nm.length >= 2 && txt.indexOf(nm) !== -1) hits.push(acc);
      });
      if (hits.length === 1) return hits[0].slice(0, 6);
      return null;
    } catch (_) {
      return null;
    }
  }

  function computeStats(rows, accPrefix) {
    var filtered = accPrefix
      ? rows.filter(function (r) { return r.account.indexOf(accPrefix) === 0; })
      : rows;
    var rounds = 0, won = 0, lost = 0, even = 0, running = 0, realisedAvs = 0;

    for (var i = 0; i < filtered.length; i++) {
      var r = filtered[i];
      if (r.status === 'withdrawn' || r.status === 'cancelled') continue;
      rounds++;
      if (r.status === 'trading' || r.status === 'funding' || r.status === 'settling') {
        running++;
        continue;
      }
      if (r.resultAvs !== null) {
        realisedAvs += r.resultAvs;
        if (r.resultAvs > 0.0049) won++;
        else if (r.resultAvs < -0.0049) lost++;
        else even++;
      }
    }
    return { rounds: rounds, won: won, lost: lost, even: even, running: running, realisedAvs: realisedAvs };
  }

  // ==================== RESULTS ROUND (English, Site Glass UI, Official Account Picker) ====================
  var EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function toMs(ts) {
    if (!ts || !isFinite(ts)) return 0;
    return ts > 1e12 ? ts : ts * 1000;
  }

  function pad2(n) { return n < 10 ? ('0' + n) : String(n); }

  function getPeriodKeyAndLabel(ms, mode) {
    var d = new Date(ms);
    var y = d.getFullYear();
    var m = d.getMonth();
    var day = d.getDate();
    if (mode === 'month') {
      return {
        key: y + '-' + pad2(m + 1),
        sortTs: new Date(y, m, 1).getTime(),
        label: EN_MONTHS[m] + ' ' + y
      };
    }
    if (mode === 'week') {
      var dow = d.getDay();
      var diffToSat = (dow + 1) % 7;
      var start = new Date(y, m, day - diffToSat);
      var end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
      var key = start.getFullYear() + '-' + pad2(start.getMonth() + 1) + '-' + pad2(start.getDate());
      var lbl = EN_MONTHS[start.getMonth()] + ' ' + start.getDate() + ' – ' + EN_MONTHS[end.getMonth()] + ' ' + end.getDate() + ', ' + end.getFullYear();
      return { key: key, sortTs: start.getTime(), label: lbl };
    }
    return {
      key: y + '-' + pad2(m + 1) + '-' + pad2(day),
      sortTs: new Date(y, m, day).getTime(),
      label: EN_MONTHS[m] + ' ' + day + ', ' + y
    };
  }

  function buildPeriodGroups(allRows, mode, selectedAcc) {
    var rows = selectedAcc === 'all'
      ? allRows
      : allRows.filter(function (r) { return r.account === selectedAcc; });

    var inPosAvs = 0;
    var groupsMap = Object.create(null);

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (r.status === 'withdrawn' || r.status === 'cancelled') continue;
      if (r.status === 'trading' || r.status === 'funding' || r.status === 'settling') {
        inPosAvs += r.fundedAvs;
        continue;
      }
      if (r.resultAvs === null) continue;
      var ts = toMs(r.closedAt || r.joinedAt);
      if (!ts) continue;
      var info = getPeriodKeyAndLabel(ts, mode);
      var g = groupsMap[info.key];
      if (!g) {
        g = { key: info.key, label: info.label, sortTs: info.sortTs, pnl: 0, count: 0, won: 0, lost: 0, even: 0 };
        groupsMap[info.key] = g;
      }
      g.pnl += r.resultAvs;
      g.count++;
      if (r.resultAvs > 0.0049) g.won++;
      else if (r.resultAvs < -0.0049) g.lost++;
      else g.even++;
    }

    var list = Object.keys(groupsMap).map(function (k) { return groupsMap[k]; });
    list.sort(function (a, b) { return b.sortTs - a.sortTs; });

    // Single account gets the same Start/End balances as All (v1.0.27):
    // direct balance, DOM prefix capture, or total-minus-known derivation.
    var baseAvail = resolveSelectedBalance(selectedAcc);

    var runningEnd = baseAvail !== null ? (baseAvail + inPosAvs) : null;
    for (var j = 0; j < list.length; j++) {
      var item = list[j];
      if (runningEnd !== null) {
        item.endBal = runningEnd;
        item.startBal = runningEnd - item.pnl;
        runningEnd = item.startBal;
      } else {
        item.endBal = null;
        item.startBal = null;
      }
    }
    return list;
  }

  function setupResultsPullToRefresh(el) {
    if (el.__pbPtrBound) return;
    el.__pbPtrBound = true;
    var startY = 0;
    var pulling = false;
    var pullDist = 0;

    el.addEventListener('touchstart', function (e) {
      if (el.scrollTop <= 0 && e.touches && e.touches.length === 1) {
        startY = e.touches[0].clientY;
        pulling = true;
        pullDist = 0;
      } else {
        pulling = false;
      }
    }, { passive: true });

    el.addEventListener('touchmove', function (e) {
      if (!pulling || !e.touches || e.touches.length !== 1) return;
      var dy = e.touches[0].clientY - startY;
      if (dy > 10 && el.scrollTop <= 0) {
        pullDist = Math.min(72, dy * 0.45);
        var ptr = el.querySelector('#__pb_rr_ptr');
        if (ptr) {
          ptr.style.height = pullDist + 'px';
          var txt = ptr.querySelector('span:last-child');
          if (txt) txt.textContent = pullDist >= 52 ? 'Release to refresh' : 'Pull down to refresh';
        }
      }
    }, { passive: true });

    el.addEventListener('touchend', function () {
      if (!pulling) return;
      pulling = false;
      var ptr = el.querySelector('#__pb_rr_ptr');
      if (pullDist >= 52) {
        if (ptr) {
          ptr.style.height = '44px';
          var txt = ptr.querySelector('span:last-child');
          if (txt) txt.textContent = 'Refreshing…';
        }
        fetchAvailableAvsFromApi(true);
        fetchStatementIfNeeded(true);
        setTimeout(function () {
          var p2 = el.querySelector('#__pb_rr_ptr');
          if (p2) p2.style.height = '0px';
        }, 700);
      } else if (ptr) {
        ptr.style.height = '0px';
      }
      pullDist = 0;
    }, { passive: true });
  }

  function renderResultsRound() {
    if (!resultsOverlay) return;

    var allRows = statementCache || [];
    var accounts = [];
    Object.keys(accountNames).forEach(function (acc) {
      if (acc && accounts.indexOf(acc) === -1) accounts.push(acc);
    });
    Object.keys(accountBalances).forEach(function (acc) {
      if (acc && accounts.indexOf(acc) === -1) accounts.push(acc);
    });
    for (var a = 0; a < allRows.length; a++) {
      var acc = allRows[a].account;
      if (acc && accounts.indexOf(acc) === -1) accounts.push(acc);
    }
    if (resultsAccount !== 'all' && accounts.indexOf(resultsAccount) === -1) {
      resultsAccount = 'all';
    }

    var startLbl = resultsPeriod === 'day'
      ? 'Start of day'
      : (resultsPeriod === 'week' ? 'Start of week' : 'Start of month');
    var endLbl = resultsPeriod === 'day'
      ? 'End of day'
      : (resultsPeriod === 'week' ? 'End of week' : 'End of month');

    // Official site-style Smart Account picker (with name, initial avatar, short address & search!)
    var selTitle = resultsAccount === 'all'
      ? 'All accounts'
      : (accountNames[resultsAccount] || shortAddr(resultsAccount));
    var selSub = resultsAccount === 'all'
      ? (accounts.length + ' smart accounts')
      : shortAddr(resultsAccount);

    function buildAccItemsHtml() {
      var q = resultsAccSearch.trim().toLowerCase();
      var itemRows = [];
      itemRows.push(
        '<button type="button" class="pbrr-acc-item' + (resultsAccount === 'all' ? ' selected' : '') + '" data-rr-acc="all">' +
          '<div class="pbrr-acc-left">' +
            '<div class="pbrr-acc-avatar">' + SVG_ALL_ROUNDS + '</div>' +
            '<div><span class="pbrr-acc-title">All accounts</span><span class="pbrr-acc-sub">' + accounts.length + ' smart accounts</span></div>' +
          '</div>' +
          '<span style="color:#f97316;font-weight:800;">' + (resultsAccount === 'all' ? '✓' : '') + '</span>' +
        '</button>'
      );
      for (var k = 0; k < accounts.length; k++) {
        var addr = accounts[k];
        var nm = accountNames[addr] || shortAddr(addr);
        if (q && nm.toLowerCase().indexOf(q) === -1 && addr.indexOf(q) === -1) continue;
        var initial = nm.charAt(0).toUpperCase();
        var accBal = resolveSelectedBalance(addr);
        var balTag = accBal !== null ? fmtAvs(accBal, false) : '';
        itemRows.push(
          '<button type="button" class="pbrr-acc-item' + (resultsAccount === addr ? ' selected' : '') + '" data-rr-acc="' + escHtml(addr) + '">' +
            '<div class="pbrr-acc-left">' +
              '<div class="pbrr-acc-avatar">' + escHtml(initial) + '</div>' +
              '<div><span class="pbrr-acc-title" dir="auto">' + escHtml(nm) + '</span><span class="pbrr-acc-sub">' + escHtml(shortAddr(addr)) + '</span></div>' +
            '</div>' +
            '<span style="font-size:12px;color:#94a3b8;font-weight:600;">' + escHtml(balTag) + (resultsAccount === addr ? ' <b style="color:#f97316;">✓</b>' : '') + '</span>' +
          '</button>'
        );
      }
      return itemRows.join('');
    }

    var accMenuHtml = '';
    if (resultsAccDropdownOpen) {
      accMenuHtml =
        '<div class="pbrr-acc-menu">' +
          '<input id="__pb_rr_acc_search" type="text" class="pbrr-acc-search" placeholder="Search name or address" value="' + escHtml(resultsAccSearch) + '" />' +
          '<div id="__pb_rr_acc_items">' + buildAccItemsHtml() + '</div>' +
        '</div>';
    }

    // Current balance box replacing LIVE (v1.0.27): available + in-position
    // funded for the selected scope, matching the latest card's End balance.
    var selAvail = resolveSelectedBalance(resultsAccount);
    var selCurrentBal = selAvail !== null
      ? selAvail + pbInPositionAvs(allRows, resultsAccount)
      : null;

    var accHtml =
      '<div class="pbrr-acc-row">' +
        '<button type="button" id="__pb_rr_acc_btn" class="pbrr-acc-trigger' + (resultsAccDropdownOpen ? ' open' : '') + '">' +
          '<div class="pbrr-acc-left">' +
            '<div class="pbrr-acc-ico">' + SVG_WALLET + '</div>' +
            '<div style="min-width:0;">' +
              '<span class="pbrr-acc-k">ACCOUNT</span>' +
              '<span class="pbrr-acc-title" dir="auto">' + escHtml(selTitle) + '</span>' +
              '<span class="pbrr-acc-sub">' + escHtml(selSub) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="pbrr-acc-right">' +
            '<span class="pbrr-acc-count">' + accounts.length + '</span>' +
            '<span style="color:#94a3b8;font-size:14px;">' + (resultsAccDropdownOpen ? '⌃' : '⌄') + '</span>' +
          '</div>' +
        '</button>' +
        pbBalanceBoxHtml(selCurrentBal) +
      '</div>' +
      accMenuHtml;

    var listHtml = '';
    if (!statementCache && fetching) {
      listHtml = '<div class="pbrr-empty">Loading your AVS results…</div>';
    } else if (!statementCache && lastError) {
      listHtml = '<div class="pbrr-empty">Could not load results (' + escHtml(lastError) + ')</div>';
    } else {
      var groups = buildPeriodGroups(allRows, resultsPeriod, resultsAccount);
      if (groups.length === 0) {
        listHtml = '<div class="pbrr-empty">No settled rounds yet for this account.</div>';
      } else {
        var cards = [];
        for (var i = 0; i < groups.length; i++) {
          var g = groups[i];
          var isWin = g.pnl > 0.0049;
          var isLoss = g.pnl < -0.0049;
          var stateCls = isWin ? 'win' : (isLoss ? 'loss' : 'even');
          var badgeTxt = isWin ? 'PROFIT' : (isLoss ? 'LOSS' : 'EVEN');
          var pnlColor = isWin ? 'pb-ar-pos' : (isLoss ? 'pb-ar-neg' : '');

          var parts = [g.count + (g.count === 1 ? ' round' : ' rounds')];
          if (g.won > 0) parts.push(g.won + ' won');
          if (g.lost > 0) parts.push(g.lost + ' lost');
          if (g.even > 0) parts.push(g.even + ' even');
          var roundsLine = parts.join(' · ');

          var balHtml = '';
          if (g.startBal !== null && g.endBal !== null) {
            balHtml =
              '<div class="pbrr-bals">' +
                '<div class="pbrr-bal-row"><span class="pbrr-bal-k">' + startLbl + '</span><span class="pbrr-bal-v">' + escHtml(fmtAvs(g.startBal, false)) + '</span></div>' +
                '<div class="pbrr-bal-row"><span class="pbrr-bal-k">' + endLbl + '</span><span class="pbrr-bal-v">' + escHtml(fmtAvs(g.endBal, false)) + '</span></div>' +
              '</div>';
          }

          cards.push(
            '<div class="pbrr-glass-card' + (i === 0 ? ' hl' : '') + '">' +
              '<div class="pbrr-card-head">' +
                '<span class="pbrr-date">' + escHtml(g.label) + '</span>' +
                '<span class="pbrr-badge ' + stateCls + '">' + badgeTxt + '</span>' +
              '</div>' +
              '<div class="pbrr-pnl ' + pnlColor + '">' + escHtml(fmtAvs(g.pnl, true)) + '</div>' +
              '<div class="pbrr-rounds">' + escHtml(roundsLine) + '</div>' +
              balHtml +
            '</div>'
          );
        }
        listHtml = cards.join('');
      }
    }

    resultsOverlay.innerHTML =
      '<div id="__pb_rr_ptr" class="pbrr-ptr"><span class="pbrr-ptr-spin"></span><span>Pull down to refresh</span></div>' +
      '<div class="mp st">' +
        '<main class="wrap">' +
          '<section class="hero">' +
            '<div>' +
              '<div class="kick">Results round</div>' +
              '<h1>Results Round</h1>' +
              '<p class="lead">Your daily, weekly, and monthly pure AVS profit &amp; loss — updated automatically.</p>' +
              '<div class="pbrr-nav-row">' +
                '<button type="button" id="__pb_rr_back" class="pbrr-nav-btn">← Back</button>' +
                '<button type="button" id="__pb_rr_allrounds" class="pbrr-nav-btn primary">' + SVG_ALL_ROUNDS + '<span>Go to All Rounds →</span></button>' +
              '</div>' +
            '</div>' +
          '</section>' +
          accHtml +
          '<div class="bar1">' +
            '<div class="seg" role="group" aria-label="Period" style="width:100%;display:grid;grid-template-columns:repeat(3,1fr);">' +
              '<button type="button" data-rr-p="day"' + (resultsPeriod === 'day' ? ' class="on"' : '') + '>Daily</button>' +
              '<button type="button" data-rr-p="week"' + (resultsPeriod === 'week' ? ' class="on"' : '') + '>Weekly</button>' +
              '<button type="button" data-rr-p="month"' + (resultsPeriod === 'month' ? ' class="on"' : '') + '>Monthly</button>' +
            '</div>' +
          '</div>' +
          '<div class="pbrr-list">' + listHtml + '</div>' +
        '</main>' +
      '</div>';

    var bBack = resultsOverlay.querySelector('#__pb_rr_back');
    if (bBack) bBack.addEventListener('click', closeResultsRound);

    var bAll = resultsOverlay.querySelector('#__pb_rr_allrounds');
    if (bAll) bAll.addEventListener('click', function () {
      closeResultsRound();
      openAllRoundsViaSpa();
    });

    var accBtn = resultsOverlay.querySelector('#__pb_rr_acc_btn');
    if (accBtn) {
      accBtn.addEventListener('click', function () {
        resultsAccDropdownOpen = !resultsAccDropdownOpen;
        renderResultsRound();
        if (resultsAccDropdownOpen) fetchAvailableAvsFromApi(true);
      });
    }

    function bindAccItemClicks() {
      var accItems = resultsOverlay.querySelectorAll('[data-rr-acc]');
      for (var m = 0; m < accItems.length; m++) {
        accItems[m].addEventListener('click', function () {
          resultsAccount = this.getAttribute('data-rr-acc') || 'all';
          resultsAccDropdownOpen = false;
          resultsAccSearch = '';
          renderResultsRound();
          // Refetch balances on account switch (v1.0.27) so a single
          // account's Start/End + balance box fill in as soon as data lands.
          fetchAvailableAvsFromApi(true);
        });
      }
    }

    var accSearchEl = resultsOverlay.querySelector('#__pb_rr_acc_search');
    if (accSearchEl) {
      accSearchEl.addEventListener('input', function (e) {
        resultsAccSearch = e.target.value || '';
        var listBox = resultsOverlay.querySelector('#__pb_rr_acc_items');
        if (listBox) {
          listBox.innerHTML = buildAccItemsHtml();
          bindAccItemClicks();
        }
      });
    }

    bindAccItemClicks();

    var pBtns = resultsOverlay.querySelectorAll('[data-rr-p]');
    for (var p = 0; p < pBtns.length; p++) {
      pBtns[p].addEventListener('click', function () {
        resultsPeriod = this.getAttribute('data-rr-p') || 'day';
        renderResultsRound();
      });
    }
  }

  function openResultsRound() {
    ensureCss();
    captureAvailableAvsFromDom();
    if (!resultsOverlay) {
      resultsOverlay = document.createElement('div');
      resultsOverlay.id = '__pb_rr_overlay';
      document.body.appendChild(resultsOverlay);
      setupResultsPullToRefresh(resultsOverlay);
    }
    var nav = document.querySelector('header.navbar');
    resultsOverlay.style.top = (nav ? Math.round(nav.offsetHeight || nav.getBoundingClientRect().height) : 56) + 'px';
    resultsOverlay.style.display = 'block';
    try { sessionStorage.setItem('__pb_results_open', '1'); } catch (_) {}
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.onAllRoundsVisibility) {
        window.PumpBotBridge.onAllRoundsVisibility(true);
      }
    } catch (_) {}
    fetchAvailableAvsFromApi(true);
    fetchStatementIfNeeded(true);
    renderResultsRound();

    if (resultsRefreshTimer) clearInterval(resultsRefreshTimer);
    resultsRefreshTimer = setInterval(function () {
      if (resultsOverlay && resultsOverlay.style.display !== 'none' && document.visibilityState === 'visible') {
        fetchAvailableAvsFromApi();
        fetchStatementIfNeeded(true);
      }
    }, 5000);
  }

  function closeResultsRound() {
    if (resultsOverlay) resultsOverlay.style.display = 'none';
    resultsAccDropdownOpen = false;
    try { sessionStorage.removeItem('__pb_results_open'); } catch (_) {}
    if (resultsRefreshTimer) {
      clearInterval(resultsRefreshTimer);
      resultsRefreshTimer = null;
    }
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.onAllRoundsVisibility) {
        window.PumpBotBridge.onAllRoundsVisibility(false);
      }
    } catch (_) {}
  }

  window.__pbCloseAllRounds = closeResultsRound;
  window.__pbOpenResultsRound = openResultsRound;

  document.addEventListener('click', function (e) {
    if (!resultsOverlay || resultsOverlay.style.display === 'none') return;
    if (e.target && e.target.closest && e.target.closest('.pbnav, header.navbar')) {
      closeResultsRound();
    }
  }, true);

  var __pbSyntheticPosClick = false;

  document.addEventListener('click', function (e) {
    if (__pbSyntheticPosClick) return;
    var link = e.target && e.target.closest ? e.target.closest('[data-testid="link-hub-positions"], [data-testid="link-statement-positions"]') : null;
    if (link) {
      setAllRoundsMode(false);
    }
  }, true);

  // ==================== NAVIGATION & ALL ROUNDS ====================
  function openAllRoundsViaSpa() {
    setAllRoundsMode(true);
    fetchStatementIfNeeded(true);
    if (isPositionsPath()) {
      tick();
      return;
    }
    var realPosLink =
      document.querySelector('[data-testid="link-hub-positions"]') ||
      document.querySelector('[data-testid="link-statement-positions"]') ||
      document.querySelector('a[href="/positions"]');
    if (realPosLink) {
      __pbSyntheticPosClick = true;
      try { realPosLink.click(); } finally { __pbSyntheticPosClick = false; }
    } else {
      window.location.href = '/positions?allrounds=1';
    }
  }

  function clearCardPatch(card) {
    if (!card) return;
    card.classList.remove('pb-ar-card');
    var slot = card.querySelector('.pb-ar-slot');
    if (slot) slot.remove();
  }

  function setCardPatch(card, labelText, valueText, valueClass, subText) {
    if (!card) return;
    if (!card.classList.contains('pb-ar-card')) {
      card.classList.add('pb-ar-card');
    }
    var slot = card.querySelector('.pb-ar-slot');
    if (!slot) {
      slot = document.createElement('div');
      slot.className = 'pb-ar-slot';
      slot.innerHTML = '<span></span><b></b><small></small>';
      card.appendChild(slot);
    }
    var sp = slot.children[0];
    var bd = slot.children[1];
    var sm = slot.children[2];
    if (sp && sp.textContent !== labelText) sp.textContent = labelText;
    if (bd) {
      if (bd.textContent !== valueText) bd.textContent = valueText;
      bd.className = valueClass || '';
    }
    if (sm && sm.textContent !== subText) sm.textContent = subText;
  }

  // ==================== PHONE NOTIFICATIONS UI (PER-CREATOR + SAVE/OFF SYNC) ====================
  function getPhoneNotifState() {
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.isPhoneNotificationsEnabled) {
        return !!window.PumpBotBridge.isPhoneNotificationsEnabled();
      }
    } catch (_) {}
    return false;
  }

  function getCreatorPhoneState(creator) {
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.isCreatorPhoneEnabled) {
        return !!window.PumpBotBridge.isCreatorPhoneEnabled(creator || '');
      }
    } catch (_) {}
    return getPhoneNotifState();
  }

  function extractModalCreator(modal) {
    try {
      var txt = (modal.innerText || '');
      var m = txt.match(/Alerts from\s+@?([^\r\n]+)/i) || txt.match(/when\s+@([^\r\n]+?)\s+opens/i);
      if (m && m[1]) return m[1].trim().replace(/^@/, '').toLowerCase();
    } catch (_) {}
    return '';
  }

  function getPhoneCreatorCount() {
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.getPhoneCreatorCount) {
        return Number(window.PumpBotBridge.getPhoneCreatorCount()) || 0;
      }
    } catch (_) {}
    return 0;
  }

  function disableAllPhoneNotifs() {
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.disableAllPhoneNotifications) {
        window.PumpBotBridge.disableAllPhoneNotifications();
      }
      localStorage.setItem('__pb_phone_only_creators', '[]');
    } catch (_) {}
    setTimeout(injectNotificationControls, 150);
  }

  function getPhoneOnlySet() {
    try {
      var arr = JSON.parse(localStorage.getItem('__pb_phone_only_creators') || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (_) { return []; }
  }

  function setCreatorPhoneOnly(creator, phoneOnly) {
    if (!creator) return;
    try {
      var list = getPhoneOnlySet().filter(function (x) { return x !== creator; });
      if (phoneOnly) list.push(creator);
      localStorage.setItem('__pb_phone_only_creators', JSON.stringify(list));
    } catch (_) {}
  }

  // ---- Creator Alerts: ONE integral radio group of 6 (v1.0.26) ----
  // Modes: site | telegram | both | phone | all | off. Exactly one is
  // selected at all times. Added Phone/All options are real radios in
  // the native name="cr-alerts" group, in the same list, same label
  // structure/classes. The site server only knows site/telegram/both/
  // off, so each mode maps to a native value + phone bridge state,
  // committed ONLY on Save (Cancel/X/backdrop commits nothing).
  function pbAlertInitialMode(nativeVal, phoneOn, phoneOnly) {
    if (phoneOn) {
      if (phoneOnly) return 'phone';
      if (nativeVal === 'both') return 'all';
      if (nativeVal === 'off') return 'phone';
      // Legacy: phone on + site/telegram, no phoneOnly flag. The old
      // build treated this as phone-only; preserve that meaning.
      return 'phone';
    }
    return nativeVal || 'off';
  }

  function pbAlertSaveMapping(mode) {
    switch (mode) {
      case 'phone': return { native: 'off', phone: true, phoneOnly: true };
      case 'all': return { native: 'both', phone: true, phoneOnly: false };
      case 'telegram': return { native: 'telegram', phone: false, phoneOnly: false };
      case 'both': return { native: 'both', phone: false, phoneOnly: false };
      case 'off': return { native: 'off', phone: false, phoneOnly: false };
      case 'site':
      default: return { native: 'site', phone: false, phoneOnly: false };
    }
  }

  // Paint exactly one selected option. Entries: [{mode,label,input}].
  // Visual state comes from the mode state machine, never from which
  // native input React last checked, so a React re-render cannot
  // resurrect a second orange dot.
  function pbAlertApplyVisual(entries, mode) {
    var selectedCount = 0;
    entries.forEach(function (e) {
      if (!e || !e.label) return;
      var sel = e.mode === mode;
      if (sel) selectedCount++;
      e.label.classList.toggle('pb-alert-selected', sel);
      e.label.classList.toggle('pb-alert-unselected', !sel);
      e.label.classList.remove('pb-radio-selected');
      e.label.classList.remove('pb-suppress-native-radio');
      if (!sel) {
        e.label.classList.remove('on');
        e.label.classList.remove('checked');
        e.label.classList.remove('active');
      }
      if (e.input) e.input.checked = sel;
      try { e.label.setAttribute('aria-checked', sel ? 'true' : 'false'); } catch (_) {}
    });
    return selectedCount;
  }

  // Commit phone state for a mode. Called ONLY from the Save handler.
  function pbAlertCommit(mode, creator, bridge, setPhoneOnlyFn) {
    var map = pbAlertSaveMapping(mode);
    if (creator && setPhoneOnlyFn) setPhoneOnlyFn(creator, map.phoneOnly);
    if (creator && bridge && bridge.setCreatorPhoneEnabled) {
      bridge.setCreatorPhoneEnabled(creator, map.phone);
    }
    return map;
  }

  function pbAlertEntries(modal) {
    var modes = ['site', 'telegram', 'both', 'phone', 'all', 'off'];
    var entries = [];
    modes.forEach(function (mode) {
      var input = modal.querySelector('input[name="cr-alerts"][value="' + mode + '"]');
      var label = input ? input.closest('label') : null;
      if (label) {
        label.setAttribute('data-pb-alert-mode', mode);
        entries.push({ mode: mode, label: label, input: input });
      }
    });
    return entries;
  }

  function pbAlertNativeInput(modal, nativeVal) {
    return modal.querySelector('input[name="cr-alerts"][value="' + nativeVal + '"]');
  }

  function syncModalVisual(modal) {
    if (!modal || !modal.__pbAlertMode) return;
    var entries = pbAlertEntries(modal);
    if (entries.length) pbAlertApplyVisual(entries, modal.__pbAlertMode);
  }

  function pbAlertScheduleSync(modal) {
    syncModalVisual(modal);
    var later = function () { syncModalVisual(modal); };
    if (window.requestAnimationFrame) window.requestAnimationFrame(later);
    setTimeout(later, 0);
    setTimeout(later, 50);
    setTimeout(later, 150);
  }

  // Push the mapped native value into the site's React state by
  // clicking that native radio, then repaint our single selection.
  // The applying guard stops our own capture handler recursing.
  function pbAlertSyncNativeState(modal) {
    var map = pbAlertSaveMapping(modal.__pbAlertMode);
    var input = pbAlertNativeInput(modal, map.native);
    if (input) {
      modal.__pbAlertApplying = true;
      try { input.click(); } catch (_) {}
      modal.__pbAlertApplying = false;
    }
    pbAlertScheduleSync(modal);
  }

  function pbAlertSetMode(modal, mode) {
    modal.__pbAlertMode = mode;
    syncModalVisual(modal);
    pbAlertSyncNativeState(modal);
  }

  function pbAlertRestoreInitial(modal) {
    // Cancel/X/backdrop: commit nothing. Put the site's React state
    // back to the value it had when the modal opened, so reopening
    // shows the saved preference, not the cancelled pick.
    if (!modal.__pbAlertInitialMode) return;
    modal.__pbAlertMode = modal.__pbAlertInitialMode;
    var input = pbAlertNativeInput(modal, modal.__pbAlertInitialNative);
    if (input) {
      modal.__pbAlertApplying = true;
      try { input.click(); } catch (_) {}
      modal.__pbAlertApplying = false;
    }
    pbAlertScheduleSync(modal);
  }

  function pbAlertInitModal(modal) {
    var creatorName = extractModalCreator(modal);
    var nativeVal = 'off';
    ['site', 'telegram', 'both', 'off'].forEach(function (v) {
      var inp = pbAlertNativeInput(modal, v);
      if (inp && inp.checked) nativeVal = v;
    });
    var phoneOn = getCreatorPhoneState(creatorName);
    // Legacy phone-only saves left native=site with phone on; the
    // phoneOnly set is what distinguishes phone from all there.
    var phoneOnly = getPhoneOnlySet().indexOf(creatorName) !== -1;
    modal.__pbCreatorName = creatorName;
    modal.__pbAlertInitialNative = nativeVal;
    modal.__pbAlertInitialMode = pbAlertInitialMode(nativeVal, phoneOn, phoneOnly);
    modal.__pbAlertMode = modal.__pbAlertInitialMode;
    // If the mapped native value differs from what the site loaded
    // (legacy phone-only: native site -> must become off), push it
    // into React state now, long before Save is pressed.
    if (pbAlertSaveMapping(modal.__pbAlertMode).native !== nativeVal) {
      pbAlertSyncNativeState(modal);
    } else {
      pbAlertScheduleSync(modal);
    }
  }

  var pbAlertLastModal = null;
  var pbAlertModalWasVisible = false;

  function injectNotificationControls() {
    var globalEnabled = getPhoneNotifState();

    // Suppress in-site top toast for creators set to "On Phone ONLY"
    // (legacy fallback; new phone-only saves set native=off, so the
    // site should not banner at all).
    try {
      var phoneOnlyList = getPhoneOnlySet();
      if (phoneOnlyList.length > 0) {
        var toasts = document.querySelectorAll('.alert-toasts > *');
        for (var ti = 0; ti < toasts.length; ti++) {
          var tTxt = (toasts[ti].textContent || '').toLowerCase();
          for (var pi = 0; pi < phoneOnlyList.length; pi++) {
            if (tTxt.indexOf('@' + phoneOnlyList[pi]) !== -1) {
              toasts[ti].style.display = 'none';
            }
          }
        }
      }
    } catch (_) {}

    // 1. Inside Creator Alerts modal (.cr-portal): 6 options, ONE
    //    integral radio group, exactly one selected at all times.
    //    On the site | On Telegram | Both | On Phone | All | Off
    var modal = document.querySelector('.cr-portal');
    if (!modal) {
      pbAlertLastModal = null;
      pbAlertModalWasVisible = false;
    }
    if (modal) {
      var offInput = pbAlertNativeInput(modal, 'off');
      var offLabel = offInput ? offInput.closest('label') : null;
      var listParent = offLabel ? offLabel.parentElement : null;
      var saveBtn = modal.querySelector('[data-testid="button-alerts-save"]');

      if (listParent && offLabel) {
        // Create (or upgrade legacy checkbox) Phone/All options as
        // real radios in the native group, same list, before Off.
        var baseCls = offLabel.className.replace(/\bon\b|\bchecked\b|\bactive\b/g, '').trim();
        var defs = [
          { id: '__pb_modal_phone_option', mode: 'phone', title: 'On Phone (Pump Bot app)', sub: 'Phone notification only — no Telegram and no site banner.' },
          { id: '__pb_modal_all_option', mode: 'all', title: 'All channels', sub: 'On the site, on Telegram, and on your Phone.' }
        ];
        defs.forEach(function (def) {
          var opt = modal.querySelector('#' + def.id);
          if (!opt) {
            opt = document.createElement('label');
            opt.id = def.id;
            opt.className = baseCls;
            opt.innerHTML =
              '<input type="radio" name="cr-alerts" value="' + def.mode + '" style="position:absolute;opacity:0;pointer-events:none;" />' +
              '<span class="cr-radio" aria-hidden="true"></span>' +
              '<span><b>' + def.title + '</b><small>' + def.sub + '</small></span>';
          } else {
            // Upgrade any legacy checkbox option in place.
            var inp = opt.querySelector('input');
            if (inp) {
              inp.type = 'radio';
              inp.name = 'cr-alerts';
              inp.value = def.mode;
            }
            if (!opt.querySelector('.cr-radio')) {
              var dot = document.createElement('span');
              dot.className = 'cr-radio';
              dot.setAttribute('aria-hidden', 'true');
              opt.insertBefore(dot, opt.children[1] || null);
            }
          }
          opt.setAttribute('data-pb-alert-mode', def.mode);
          // Order: ... Both | Phone | All | Off (insert in def order
          // immediately before Off; idempotent on every tick).
          if (opt.parentElement !== listParent || opt.nextElementSibling !== offLabel) {
            // Phone must end up before All: insert All before Off
            // first is wrong, so only move when out of place and
            // rely on def order + nextSibling checks converging.
            listParent.insertBefore(opt, offLabel);
          }
        });
        // Enforce Phone immediately before All immediately before Off.
        var phoneOpt = modal.querySelector('#__pb_modal_phone_option');
        var allOpt = modal.querySelector('#__pb_modal_all_option');
        if (phoneOpt && allOpt && phoneOpt.nextElementSibling !== allOpt) {
          listParent.insertBefore(phoneOpt, allOpt);
        }
        if (allOpt && allOpt.nextElementSibling !== offLabel) {
          listParent.insertBefore(allOpt, offLabel);
        }

        // One capture-phase click handler for the whole modal:
        // option picks, Save commit, Cancel/X/backdrop restore.
        if (!modal.__pbAlertHooked) {
          modal.__pbAlertHooked = true;
          modal.addEventListener('click', function (e) {
            if (modal.__pbAlertApplying) return;
            var target = e.target;
            // Save: commit phone state for the current single mode.
            // Native mapped value was already pushed into React state
            // at pick/init time; re-assert it before site handler.
            var saveEl = target.closest ? target.closest('[data-testid="button-alerts-save"]') : null;
            if (saveEl) {
              try {
                var mode = modal.__pbAlertMode || 'off';
                var map = pbAlertSaveMapping(mode);
                var mapped = pbAlertNativeInput(modal, map.native);
                // Only click mapped if React may not hold it yet:
                // when a different native radio is the checked one
                // in DOM and mode is a native mode. For phone/all,
                // selection-time click already set React state.
                if (mapped && mode === map.native && !mapped.checked) {
                  modal.__pbAlertApplying = true;
                  try { mapped.click(); } catch (_) {}
                  modal.__pbAlertApplying = false;
                }
                var cname = modal.__pbCreatorName || extractModalCreator(modal);
                pbAlertCommit(mode, cname, window.PumpBotBridge, setCreatorPhoneOnly);
                modal.__pbAlertInitialMode = mode;
                modal.__pbAlertInitialNative = map.native;
              } catch (_) {}
              return; // let the site Save handler proceed
            }
            // Cancel / X / backdrop: commit nothing, restore initial.
            var btn = target.closest ? target.closest('button') : null;
            var btnText = btn ? (btn.textContent || '').trim() : '';
            var isCancel = btn && (/^cancel$/i.test(btnText) || btnText === '×' || btnText === '✕' ||
              (btn.getAttribute && /close|cancel/i.test(btn.getAttribute('aria-label') || '')));
            var isBackdrop = target === modal;
            if (isCancel || isBackdrop) {
              pbAlertRestoreInitial(modal);
              return; // let the site close the modal
            }
            // Option pick: any of the 6 labels.
            var label = target.closest ? target.closest('label[data-pb-alert-mode]') : null;
            if (!label) {
              // Native labels may not have the attribute until first
              // sync; fall back to the input inside the clicked label.
              var anyLabel = target.closest ? target.closest('label') : null;
              var anyInput = anyLabel ? anyLabel.querySelector('input[name="cr-alerts"]') : null;
              if (anyInput) label = anyLabel;
              if (label && anyInput) label.setAttribute('data-pb-alert-mode', anyInput.value);
            }
            if (label) {
              var picked = label.getAttribute('data-pb-alert-mode');
              if (picked) {
                e.preventDefault();
                e.stopPropagation();
                pbAlertSetMode(modal, picked);
              }
            }
          }, true);
          modal.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') pbAlertRestoreInitial(modal);
          }, true);
        }

        // (Re)initialise on new modal element, creator change, or
        // hidden -> visible reopen, so reopening shows saved state.
        var creatorNow = extractModalCreator(modal);
        var visible = true;
        try {
          var cs = window.getComputedStyle ? window.getComputedStyle(modal) : null;
          visible = !cs || (cs.display !== 'none' && cs.visibility !== 'hidden');
        } catch (_) {}
        var reopened = visible && !pbAlertModalWasVisible && pbAlertLastModal === modal;
        if (pbAlertLastModal !== modal || modal.__pbCreatorName !== creatorNow || reopened || !modal.__pbAlertMode) {
          pbAlertInitModal(modal);
        } else {
          syncModalVisual(modal);
        }
        pbAlertLastModal = modal;
        pbAlertModalWasVisible = visible;
      }
    }

    var bellPanel = document.querySelector('[data-testid="panel-notifications"]');
    if (bellPanel) {
      var head = bellPanel.querySelector('.alerts-head');
      var bar = bellPanel.querySelector('#__pb_bell_phone_notif');
      var cnt = getPhoneCreatorCount();
      if (!bar && head && head.parentElement) {
        bar = document.createElement('div');
        bar.id = '__pb_bell_phone_notif';
        bar.className = 'pb-bell-phone-bar';
        bar.innerHTML =
          '<span class="pb-bell-lbl"></span>' +
          '<button type="button" class="pb-phone-notif-btn"></button>';
        var bb = bar.querySelector('button');
        bb.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (getPhoneCreatorCount() > 0) disableAllPhoneNotifs();
        });
        head.parentElement.insertBefore(bar, head.nextSibling);
      }
      if (bar) {
        var lbl = bar.querySelector('.pb-bell-lbl');
        var b2 = bar.querySelector('button');
        if (lbl) {
          lbl.textContent = cnt > 0
            ? ('🔔 إشعارات الهاتف الفورية مفعّلة (' + cnt + ')')
            : '🔔 إشعارات الهاتف الفورية (اختر من صفحة الصانع)';
        }
        if (b2) {
          b2.style.display = cnt > 0 ? '' : 'none';
          b2.textContent = 'إيقاف الكل';
          b2.className = 'pb-phone-notif-btn on';
        }
      }
    }
  }

  function injectNavButtons() {
    // 0. Desktop top navbar: replace My Positions link with All Rounds
    var topNavPos = document.querySelector('header.navbar a[href="/positions"]:not(#__pb_topnav_allrounds)');
    if (topNavPos && topNavPos.parentElement) {
      if (!topNavPos.classList.contains('pb-ar-closed-orig')) topNavPos.classList.add('pb-ar-closed-orig');
      var topAr = topNavPos.parentElement.querySelector('#__pb_topnav_allrounds');
      if (!topAr) {
        topAr = document.createElement('a');
        topAr.id = '__pb_topnav_allrounds';
        topAr.href = '/positions?allrounds=1';
        topAr.className = topNavPos.className.replace(/\bpb-ar-closed-orig\b/g, '').trim();
        topAr.innerHTML = SVG_ALL_ROUNDS + '<span>All Rounds</span>';
        topAr.addEventListener('click', function (e) {
          e.preventDefault();
          closeResultsRound();
          openAllRoundsViaSpa();
        });
        topNavPos.parentElement.insertBefore(topAr, topNavPos.nextSibling);
      }
      topAr.classList.toggle('active', isPositionsPath() && allRoundsActive);
      topAr.classList.toggle('on', isPositionsPath() && allRoundsActive);
    }

    // 1. Profile / Dashboard buttons: add SVG icons + Leaderboard + move orange Creator Hub button to LAST + remove bleeding glow!
    var hubPos = document.querySelector('[data-testid="link-hub-positions"]');
    var hubStmt = document.querySelector('[data-testid="link-hub-statement"]');
    var hubParent = (hubPos && hubPos.parentElement) || (hubStmt && hubStmt.parentElement);
    if (hubParent) {
      var cls = (hubPos && hubPos.className) ? hubPos.className : 'ghost';
      var creatorHubBtn = hubParent.querySelector('a[href="/creator-hub"], button[data-testid*="creator"]');

      var allBtn = hubParent.querySelector('#__pb_nav_allrounds_hub');
      if (!allBtn) {
        allBtn = document.createElement('button');
        allBtn.id = '__pb_nav_allrounds_hub';
        allBtn.type = 'button';
        allBtn.className = cls;
        allBtn.innerHTML = SVG_ALL_ROUNDS + '<span>All Rounds</span>';
        allBtn.addEventListener('click', function (e) { e.preventDefault(); openAllRoundsViaSpa(); });
      }
      var resBtn = hubParent.querySelector('#__pb_nav_results_hub');
      if (!resBtn) {
        resBtn = document.createElement('button');
        resBtn.id = '__pb_nav_results_hub';
        resBtn.type = 'button';
        resBtn.className = cls;
        resBtn.innerHTML = SVG_RESULTS_ROUND + '<span>Results Round</span>';
        resBtn.addEventListener('click', function (e) { e.preventDefault(); openResultsRound(); });
      }
      var lbBtn = hubParent.querySelector('#__pb_nav_leaderboard_hub');
      if (!lbBtn) {
        lbBtn = document.createElement('button');
        lbBtn.id = '__pb_nav_leaderboard_hub';
        lbBtn.type = 'button';
        lbBtn.className = cls;
        lbBtn.innerHTML = SVG_LEADERBOARD + '<span>Leaderboard</span>';
        lbBtn.addEventListener('click', function (e) {
          e.preventDefault();
          closeResultsRound();
          try {
            if (window.location.pathname !== '/leaderboard') {
              window.history.pushState(null, '', '/leaderboard');
              window.dispatchEvent(new PopStateEvent('popstate'));
            }
          } catch (_) {
            window.location.href = '/leaderboard';
          }
        });
      }
      // Order: [Rounds statement | All Rounds] / [My positions | Results Round] / [Leaderboard | Creator Hub]
      function placeAfter(el, ref) {
        if (ref && ref.parentElement === hubParent) {
          if (ref.nextElementSibling !== el) {
            hubParent.insertBefore(el, ref.nextElementSibling);
          }
        } else if (el.parentElement !== hubParent) {
          hubParent.appendChild(el);
        }
      }
      placeAfter(allBtn, hubStmt);
      placeAfter(resBtn, hubPos);
      placeAfter(lbBtn, resBtn);
      // Move orange Creator Hub button to the VERY END and remove outer bleeding glow
      if (creatorHubBtn) {
        creatorHubBtn.classList.add('pb-hub-clean-orange');
        if (hubParent.lastElementChild !== creatorHubBtn) {
          hubParent.appendChild(creatorHubBtn);
        }
      }
    }

    // 2. Rounds Statement page ONLY (explicitly exclude #__pb_rr_overlay!)
    var stLinks = document.querySelector('[data-testid="page-statement"] .st-links');
    if (stLinks) {
      if (!stLinks.querySelector('#__pb_nav_allrounds_st')) {
        var stBtn = document.createElement('button');
        stBtn.id = '__pb_nav_allrounds_st';
        stBtn.type = 'button';
        stBtn.className = 'st-ghost';
        stBtn.innerHTML = SVG_ALL_ROUNDS + '<span>All Rounds</span>';
        stBtn.addEventListener('click', function (e) { e.preventDefault(); openAllRoundsViaSpa(); });
        stLinks.appendChild(stBtn);
      }
      if (!stLinks.querySelector('#__pb_nav_results_st')) {
        var stRes = document.createElement('button');
        stRes.id = '__pb_nav_results_st';
        stRes.type = 'button';
        stRes.className = 'st-ghost';
        stRes.innerHTML = SVG_RESULTS_ROUND + '<span>Results Round</span>';
        stRes.addEventListener('click', function (e) { e.preventDefault(); openResultsRound(); });
        stLinks.appendChild(stRes);
      }
    }

    // 3. Inside My Positions / All Rounds hero
    var posHero = document.querySelector('[data-testid="page-positions"] .hero');
    if (posHero) {
      var row = posHero.querySelector('#__pb_pos_btn_row');
      if (!row) {
        row = document.createElement('div');
        row.id = '__pb_pos_btn_row';
        row.className = 'pb-ar-btn-row';
        var firstCol = posHero.firstElementChild || posHero;
        firstCol.appendChild(row);
      }
      var modeKey = allRoundsActive ? 'allrounds' : 'positions';
      if (row.getAttribute('data-mode') !== modeKey) {
        row.setAttribute('data-mode', modeKey);
        row.innerHTML = '';
        if (allRoundsActive) {
          var rrBtn = document.createElement('button');
          rrBtn.type = 'button';
          rrBtn.className = 'pb-ar-pill';
          rrBtn.innerHTML = SVG_RESULTS_ROUND + '<span>Results Round →</span>';
          rrBtn.addEventListener('click', function () { openResultsRound(); });
          row.appendChild(rrBtn);

          var backBtn = document.createElement('button');
          backBtn.type = 'button';
          backBtn.className = 'pb-ar-pill ghost-pill';
          backBtn.textContent = '← Back';
          backBtn.addEventListener('click', function () {
            setAllRoundsMode(false);
            if (window.history.length > 1) window.history.back();
            else tick();
          });
          row.appendChild(backBtn);
        } else {
          var arBtn = document.createElement('button');
          arBtn.type = 'button';
          arBtn.className = 'pb-ar-pill';
          arBtn.innerHTML = SVG_ALL_ROUNDS + '<span>All Rounds →</span>';
          arBtn.addEventListener('click', function () {
            setAllRoundsMode(true);
            fetchStatementIfNeeded(true);
            tick();
          });
          row.appendChild(arBtn);

          var rrBtn2 = document.createElement('button');
          rrBtn2.type = 'button';
          rrBtn2.className = 'pb-ar-pill ghost-pill';
          rrBtn2.innerHTML = SVG_RESULTS_ROUND + '<span>Results Round →</span>';
          rrBtn2.addEventListener('click', function () { openResultsRound(); });
          row.appendChild(rrBtn2);
        }
      }
    }
  }

  var lastSeenPath = '';
  var pbObserver = null;
  var tickScheduled = false;

  function isRelevantPage() {
    try {
      var path = window.location.pathname || '';
      return path === '/positions' || path === '/profile' ||
        !!document.querySelector('[data-testid="page-statement"], [data-testid="page-positions"], [data-testid="link-hub-statement"]') ||
        !!(resultsOverlay && resultsOverlay.style.display !== 'none');
    } catch (_) { return false; }
  }

  function tick() {
    // Pause the observer while we mutate the DOM ourselves, so our own
    // button/badge insertions do not retrigger tick in a loop.
    if (pbObserver) { try { pbObserver.disconnect(); } catch (_) {} }
    try {
      ensureCss();
      checkQueryFlag();
      captureAvailableAvsFromDom();
      injectNavButtons();
      injectNotificationControls();

      // Fresh P/L first-by-first (v1.0.25): force a fresh statement
      // fetch the moment a relevant page is entered (SPA navigation
      // included), then keep refreshing on the short cache TTL while
      // it stays visible, so a newly closed round shows promptly.
      var pathNow = '';
      try { pathNow = window.location.pathname || ''; } catch (_) {}
      var enteredPage = pathNow !== lastSeenPath;
      lastSeenPath = pathNow;
      if (isRelevantPage()) {
        fetchStatementIfNeeded(enteredPage);
      }

      var page = document.querySelector('[data-testid="page-positions"]');
      if (!page) return;
      var kpis = page.querySelectorAll('.kpis .kpi');
      if (!kpis || kpis.length < 4) return;

      if (!allRoundsActive) {
        kpis[0].classList.remove('pb-ar-swap-avs');
        kpis[1].classList.remove('pb-ar-swap-avs');
        clearCardPatch(kpis[2]);
        clearCardPatch(kpis[3]);
        // Restore any hidden withdrawn cards & closed count when returning to normal My Positions
        var hiddenWd = page.querySelectorAll('.pb-ar-hide-wd');
        for (var hw = 0; hw < hiddenWd.length; hw++) hiddenWd[hw].classList.remove('pb-ar-hide-wd');
        var clones = page.querySelectorAll('.pb-ar-closed-num, .pb-ar-closed-sub');
        for (var cn2 = 0; cn2 < clones.length; cn2++) clones[cn2].remove();
        var origs = page.querySelectorAll('.pb-ar-closed-orig');
        for (var og = 0; og < origs.length; og++) origs[og].classList.remove('pb-ar-closed-orig');
        return;
      }

      kpis[0].classList.add('pb-ar-swap-avs');
      kpis[1].classList.add('pb-ar-swap-avs');

      var accPrefix = detectSelectedAccountPrefix();
      var stats = statementCache ? computeStats(statementCache, accPrefix) : null;

      // Hide withdrawn/cancelled cards from the Closed list in All Rounds & sync the Closed tab count.
      // v1.0.25 root-cause fix for "8077": the original badge holds its
      // count as a bare TEXT NODE (e.g. "80"). CSS cannot hide a text
      // node, so appending our filtered count ("77") inside the same
      // badge rendered both numbers together as 8077. Instead hide the
      // original badge element entirely and insert a clone sibling with
      // the single filtered count (excluding withdrawn/cancelled).
      var closedCount = stats ? (stats.won + stats.lost + stats.even) : null;
      var segBtns = page.querySelectorAll('.seg button');
      for (var sb = 0; sb < segBtns.length; sb++) {
        if (/closed/i.test(segBtns[sb].textContent || '') && closedCount !== null) {
          var badgeCands = segBtns[sb].querySelectorAll('span, b, em');
          var badge = null;
          for (var bc = 0; bc < badgeCands.length; bc++) {
            if (!badgeCands[bc].classList.contains('pb-ar-closed-num')) { badge = badgeCands[bc]; break; }
          }
          if (badge) {
            if (!badge.classList.contains('pb-ar-closed-orig')) badge.classList.add('pb-ar-closed-orig');
            var numEl = segBtns[sb].querySelector('.pb-ar-closed-num');
            if (!numEl) {
              numEl = document.createElement(badge.tagName.toLowerCase());
              numEl.className = (badge.className || '').replace(/\bpb-ar-closed-orig\b/g, '').trim() + ' pb-ar-closed-num';
              badge.parentElement.insertBefore(numEl, badge.nextSibling);
            }
            var cStr = String(closedCount);
            if (numEl.textContent !== cStr) numEl.textContent = cStr;
          }
        }
      }
      // Sync the "Last N closed positions" subtitle under the Closed tab to match closedCount (excluding withdrawn)
      var feeInfo = page.querySelector('.feeinfo');
      if (feeInfo && closedCount !== null) {
        var origSpan = feeInfo.querySelector('span:not(.pb-ar-closed-sub)');
        var isClosedInfo = origSpan && /closed position/i.test(origSpan.textContent || '');
        var subClone = feeInfo.querySelector('.pb-ar-closed-sub');
        if (isClosedInfo) {
          if (!origSpan.classList.contains('pb-ar-closed-orig')) origSpan.classList.add('pb-ar-closed-orig');
          if (!subClone) {
            subClone = document.createElement('span');
            subClone.className = 'pb-ar-closed-sub';
            origSpan.parentElement.insertBefore(subClone, origSpan.nextSibling);
          }
          var wantSub = closedCount + ' closed positions · excluding withdrawn';
          if (subClone.textContent !== wantSub) subClone.textContent = wantSub;
        } else {
          if (subClone) subClone.remove();
          if (origSpan && origSpan.classList.contains('pb-ar-closed-orig')) origSpan.classList.remove('pb-ar-closed-orig');
        }
      }
      // Hide individual WITHDRAWN / CANCELLED cards in the Closed list (React-safe via CSS class)
      var allCards = page.querySelectorAll('article, [class*="card"], [class*="pos"], [class*="item"]');
      for (var ci = 0; ci < allCards.length; ci++) {
        var cardEl = allCards[ci];
        if (cardEl.classList.contains('kpi')) continue;
        var clsStr = String(cardEl.className || '');
        if (/\b(list|wrap|grid|section|container|page)\b|positions/i.test(clsStr)) continue;
        if (cardEl.querySelector('article, [class*="card"]')) continue;
        var headBadge = cardEl.querySelector('[class*="st"], [class*="badge"], [class*="pill"], [class*="tag"]');
        if (headBadge) {
          var bTxt = (headBadge.textContent || '').trim().toLowerCase();
          if (bTxt === 'withdrawn' || bTxt === 'cancelled' || bTxt === 'canceled' || bTxt.indexOf('withdrawn') !== -1) {
            cardEl.classList.add('pb-ar-hide-wd');
          }
        }
      }

      if (stats) {
        var cls = stats.realisedAvs > 0.0049 ? 'pb-ar-pos' : (stats.realisedAvs < -0.0049 ? 'pb-ar-neg' : '');
        setCardPatch(
          kpis[2],
          'REALISED · ALL TIME',
          fmtAvs(stats.realisedAvs, true),
          cls,
          'all time · pure AVS · after fees'
        );
        var parts = [];
        if (stats.won > 0) parts.push(stats.won + ' won');
        if (stats.lost > 0) parts.push(stats.lost + ' lost');
        if (stats.even > 0) parts.push(stats.even + ' even');
        if (stats.running > 0) parts.push(stats.running + ' running');
        var roundsSub = parts.length ? parts.join(' · ') : 'no rounds yet';
        setCardPatch(
          kpis[3],
          'ROUNDS',
          String(stats.rounds),
          '',
          roundsSub
        );
      } else {
        var msg = lastError ? ('Retry (' + lastError + ')') : 'loading…';
        setCardPatch(kpis[2], 'REALISED · ALL TIME', '—', '', msg);
        setCardPatch(kpis[3], 'ROUNDS', '—', '', msg);
      }
    } catch (_) {
    } finally {
      startObserver();
    }
  }

  function scheduleTick() {
    if (tickScheduled) return;
    tickScheduled = true;
    var run = function () { tickScheduled = false; tick(); };
    if (window.requestAnimationFrame) window.requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  // Instant button injection (v1.0.25): watch the DOM and insert the
  // All Rounds / Results Round buttons the moment the profile button
  // container appears, instead of waiting for the 900ms poll. The poll
  // stays only as a light fallback.
  function startObserver() {
    try {
      if (!window.MutationObserver) return;
      if (!pbObserver) {
        pbObserver = new MutationObserver(function () { scheduleTick(); });
      }
      var root = document.body || document.documentElement;
      if (root) pbObserver.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    } catch (_) {}
  }

  // SPA navigation hooks: entering a page forces a fresh fetch + tick.
  try {
    ['pushState', 'replaceState'].forEach(function (m) {
      var orig = window.history[m];
      if (orig && !orig.__pbWrapped) {
        var wrapped = function () {
          var r = orig.apply(this, arguments);
          scheduleTick();
          return r;
        };
        wrapped.__pbWrapped = true;
        window.history[m] = wrapped;
      }
    });
  } catch (_) {}

  window.addEventListener('popstate', function () { scheduleTick(); });
  document.addEventListener('DOMContentLoaded', function () { scheduleTick(); });
  tick();
  try {
    if (sessionStorage.getItem('__pb_results_open') === '1') {
      setTimeout(function () {
        if (sessionStorage.getItem('__pb_results_open') === '1') openResultsRound();
      }, 120);
    }
  } catch (_) {}
  startObserver();
  setInterval(tick, 900);
})();
