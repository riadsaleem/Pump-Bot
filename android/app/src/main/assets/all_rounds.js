(function () {
  if (window.__pbAllRoundsSafePatch) return;
  window.__pbAllRoundsSafePatch = true;

  var statementCache = null;
  var availableAvsCache = null;
  var accountBalances = Object.create(null); // lowercase addr -> available AVS
  var lastError = null;
  var lastFetchAt = 0;
  var fetching = false;
  var allRoundsActive = false;

  // Results Round page state
  var resultsOverlay = null;
  var resultsPeriod = 'day'; // 'day' | 'week' | 'month'
  var resultsAccount = 'all';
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
  } catch (_) {}

  function ensureCss() {
    if (document.getElementById('__pb_ar_safe_css')) return;
    var s = document.createElement('style');
    s.id = '__pb_ar_safe_css';
    s.textContent =
      '.pb-ar-card > :not(.pb-ar-slot) { display: none !important; }' +
      '.pb-ar-slot { display: contents; }' +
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
      '.pb-radio-selected { border-color: #f97316 !important; background: rgba(249,115,22,0.09) !important; }' +
      '.pb-radio-selected .cr-radio { border-color: #f97316 !important; box-shadow: inset 0 0 0 4px #f97316 !important; }' +
      /* Results Round: native site canvas (keeps site top navbar & bottom nav bar, warm amber glow & glass cards!) */
      '#__pb_rr_overlay { position: fixed; top: 58px; left: 0; right: 0; bottom: 0; z-index: 40; background: radial-gradient(ellipse 85% 42% at 50% 0%, rgba(249,115,22,0.16) 0%, rgba(249,115,22,0.04) 38%, rgba(9,11,15,0) 70%), #08090c; color: #f8fafc; overflow-y: auto; -webkit-overflow-scrolling: touch; padding-bottom: 112px; }' +
      '#__pb_rr_overlay * { box-sizing: border-box; }' +
      '.pbrr-ptr { height: 0; overflow: hidden; display: flex; align-items: center; justify-content: center; transition: height 0.18s ease; color: #f97316; font-size: 12.5px; font-weight: 700; gap: 8px; }' +
      '.pbrr-ptr-spin { width: 16px; height: 16px; border: 2px solid rgba(249,115,22,0.28); border-top-color: #f97316; border-radius: 50%; animation: pbrrSpin 0.7s linear infinite; display: inline-block; }' +
      '@keyframes pbrrSpin { to { transform: rotate(360deg); } }' +
      '.pbrr-acc-card { display: flex; align-items: center; justify-content: space-between; gap: 10px; background: rgba(255,255,255,0.03); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); border: 1px solid rgba(255,255,255,0.09); border-radius: 14px; padding: 10px 14px; margin: 14px 0 16px; }' +
      '.pbrr-acc-left { display: flex; align-items: center; gap: 10px; min-width: 0; }' +
      '.pbrr-acc-ico { width: 34px; height: 34px; border-radius: 10px; background: rgba(249,115,22,0.14); border: 1px solid rgba(249,115,22,0.32); display: flex; align-items: center; justify-content: center; color: #f97316; font-size: 15px; flex-shrink: 0; }' +
      '.pbrr-acc-k { font-size: 10px; letter-spacing: 1px; color: #94a3b8; text-transform: uppercase; display: block; }' +
      '.pbrr-acc-sel { background: transparent; color: #ffffff; border: none; font-size: 14px; font-weight: 700; outline: none; padding: 2px 0; max-width: 100%; }' +
      '.pbrr-acc-sel option { background: #141720; color: #ffffff; }' +
      '.pbrr-list { display: flex; flex-direction: column; gap: 12px; margin-top: 14px; }' +
      '.pbrr-glass-card { background: linear-gradient(180deg, rgba(255,255,255,0.045) 0%, rgba(255,255,255,0.018) 100%); backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px); border: 1px solid rgba(255,255,255,0.09); box-shadow: inset 0 1px 0 rgba(255,255,255,0.06), 0 8px 24px rgba(0,0,0,0.28); border-radius: 16px; padding: 15px 16px; direction: rtl; text-align: right; }' +
      '.pbrr-glass-card.hl { border-color: rgba(249,115,22,0.42); box-shadow: inset 0 1px 0 rgba(249,115,22,0.22), 0 0 28px rgba(249,115,22,0.08); }' +
      '.pbrr-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }' +
      '.pbrr-date { font-size: 14px; font-weight: 700; color: #e2e8f0; }' +
      '.pbrr-badge { border-radius: 999px; padding: 3px 10px; font-size: 11px; font-weight: 800; }' +
      '.pbrr-badge.win { background: rgba(34,197,94,0.14); color: #4ade80; border: 1px solid rgba(34,197,94,0.32); }' +
      '.pbrr-badge.loss { background: rgba(239,68,68,0.14); color: #f87171; border: 1px solid rgba(239,68,68,0.32); }' +
      '.pbrr-badge.even { background: rgba(148,163,184,0.14); color: #cbd5e1; border: 1px solid rgba(148,163,184,0.28); }' +
      '.pbrr-pnl { font-size: 22px; font-weight: 800; letter-spacing: -0.3px; margin-bottom: 3px; direction: ltr; text-align: right; }' +
      '.pbrr-rounds { font-size: 12px; color: #94a3b8; margin-bottom: 11px; }' +
      '.pbrr-bals { display: flex; flex-direction: column; gap: 6px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.07); }' +
      '.pbrr-bal-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }' +
      '.pbrr-bal-k { color: #94a3b8; }' +
      '.pbrr-bal-v { font-weight: 700; color: #f8fafc; direction: ltr; }' +
      '.pbrr-empty { text-align: center; padding: 34px 16px; color: #94a3b8; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); border-radius: 16px; font-size: 14px; direction: rtl; }';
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

  function checkQueryFlag() {
    try {
      var u = new URL(window.location.href);
      if (u.pathname === '/positions' && u.searchParams.get('allrounds') === '1') {
        allRoundsActive = true;
      } else if (u.pathname !== '/positions') {
        allRoundsActive = false;
      }
    } catch (_) {}
  }

  function captureAvailableAvsFromDom() {
    try {
      var kpis = document.querySelectorAll('[data-testid="page-positions"] .kpis .kpi');
      if (!kpis || kpis.length < 4) return;
      var smartCard = kpis[3];
      var cur2 = smartCard.querySelector('small.cur2');
      if (!cur2) return;
      var m = (cur2.textContent || '').match(/([\d,]+(?:\.\d+)?)\s*AVS/i);
      if (m) {
        var v = parseFloat(m[1].replace(/,/g, ''));
        if (isFinite(v)) {
          var selPrefix = detectSelectedAccountPrefix();
          if (!selPrefix) {
            availableAvsCache = v;
            try { localStorage.setItem('__pb_last_avail_avs', String(v)); } catch (_) {}
          }
        }
      }
    } catch (_) {}
  }

  function fetchAvailableAvsFromApi() {
    fetch('/avs/v2/pbswap/me', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (json) {
        if (!json || json.ok !== true) return;
        var sum = 0;
        var found = false;
        if (Array.isArray(json.accounts)) {
          for (var i = 0; i < json.accounts.length; i++) {
            var a = json.accounts[i];
            var addr = String(a.address || a.account || '').toLowerCase();
            var raw = a.shares != null ? a.shares : (a.avs != null ? a.avs : (a.avsBalance != null ? a.avsBalance : null));
            if (raw != null) {
              var val = parseWei(raw);
              sum += val;
              found = true;
              if (addr) accountBalances[addr] = val;
            }
          }
        } else if (json.balances && (json.balances.AVS != null || json.balances.shares != null)) {
          sum = parseWei(json.balances.AVS != null ? json.balances.AVS : json.balances.shares);
          found = true;
        }
        if (found && isFinite(sum)) {
          availableAvsCache = sum;
          try {
            localStorage.setItem('__pb_last_avail_avs', String(sum));
            localStorage.setItem('__pb_last_acc_bals', JSON.stringify(accountBalances));
          } catch (_) {}
          if (resultsOverlay && resultsOverlay.style.display !== 'none') renderResultsRound();
        }
      })
      .catch(function () {});
  }

  function fetchStatementIfNeeded(force) {
    var now = Date.now();
    if (fetching) return;
    if (!force && statementCache && (now - lastFetchAt < 15000)) return;
    if (!force && lastError && (now - lastFetchAt < 6000)) return;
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
      var heroR = document.querySelector('[data-testid="page-positions"] .hero-r');
      if (!heroR) return null;
      var txt = (heroR.innerText || '').trim();
      if (!txt || /all accounts/i.test(txt)) return null;
      var m = txt.match(/0x[0-9a-fA-F]{4}/);
      return m ? m[0].toLowerCase() : null;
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

  // ==================== RESULTS ROUND (Site Glass UI + Account Filter + Pull-to-Refresh) ====================
  var AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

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
        label: AR_MONTHS[m] + ' ' + y
      };
    }
    if (mode === 'week') {
      var dow = d.getDay();
      var diffToSat = (dow + 1) % 7;
      var start = new Date(y, m, day - diffToSat);
      var end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
      var key = start.getFullYear() + '-' + pad2(start.getMonth() + 1) + '-' + pad2(start.getDate());
      var lbl = start.getDate() + ' ' + AR_MONTHS[start.getMonth()] + ' – ' + end.getDate() + ' ' + AR_MONTHS[end.getMonth()] + ' ' + end.getFullYear();
      return { key: key, sortTs: start.getTime(), label: lbl };
    }
    return {
      key: y + '-' + pad2(m + 1) + '-' + pad2(day),
      sortTs: new Date(y, m, day).getTime(),
      label: 'يوم ' + day + ' ' + AR_MONTHS[m] + ' ' + y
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

    // Per-account or all-accounts available balance
    var baseAvail = null;
    if (selectedAcc === 'all') {
      if (availableAvsCache !== null && isFinite(availableAvsCache)) baseAvail = availableAvsCache;
    } else if (accountBalances[selectedAcc] != null && isFinite(accountBalances[selectedAcc])) {
      baseAvail = accountBalances[selectedAcc];
    }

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
          if (txt) txt.textContent = pullDist >= 52 ? 'أفلت للتحديث الآن' : 'اسحب للأسفل للتحديث';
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
          if (txt) txt.textContent = 'جارٍ التحديث...';
        }
        fetchAvailableAvsFromApi();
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
    for (var a = 0; a < allRows.length; a++) {
      var acc = allRows[a].account;
      if (acc && accounts.indexOf(acc) === -1) accounts.push(acc);
    }
    Object.keys(accountBalances).forEach(function (acc) {
      if (acc && accounts.indexOf(acc) === -1) accounts.push(acc);
    });
    if (resultsAccount !== 'all' && accounts.indexOf(resultsAccount) === -1) {
      resultsAccount = 'all';
    }

    var startLbl = resultsPeriod === 'day'
      ? 'الرصيد بداية اليوم:'
      : (resultsPeriod === 'week' ? 'الرصيد بداية الأسبوع:' : 'الرصيد بداية الشهر:');
    var endLbl = resultsPeriod === 'day'
      ? 'الرصيد نهاية اليوم:'
      : (resultsPeriod === 'week' ? 'الرصيد نهاية الأسبوع:' : 'الرصيد نهاية الشهر:');

    var accHtml = '';
    if (accounts.length > 0) {
      var opts = '<option value="all"' + (resultsAccount === 'all' ? ' selected' : '') + '>All accounts (' + accounts.length + ' smart accounts)</option>';
      for (var k = 0; k < accounts.length; k++) {
        opts += '<option value="' + escHtml(accounts[k]) + '"' + (resultsAccount === accounts[k] ? ' selected' : '') + '>' + escHtml(shortAddr(accounts[k])) + '</option>';
      }
      accHtml =
        '<div class="pbrr-acc-card">' +
          '<div class="pbrr-acc-left">' +
            '<div class="pbrr-acc-ico">💼</div>' +
            '<div style="min-width:0;flex:1;">' +
              '<span class="pbrr-acc-k">ACCOUNT</span>' +
              '<select id="__pb_rr_acc" class="pbrr-acc-sel">' + opts + '</select>' +
            '</div>' +
          '</div>' +
          '<span class="live">LIVE</span>' +
        '</div>';
    }

    var listHtml = '';
    if (!statementCache && fetching) {
      listHtml = '<div class="pbrr-empty">جارٍ حساب سجل الأيام بالـ AVS...</div>';
    } else if (!statementCache && lastError) {
      listHtml = '<div class="pbrr-empty">تعذر تحميل السجل (' + escHtml(lastError) + ')</div>';
    } else {
      var groups = buildPeriodGroups(allRows, resultsPeriod, resultsAccount);
      if (groups.length === 0) {
        listHtml = '<div class="pbrr-empty">لا توجد جولات مغلقة بعد لهذا الحساب.</div>';
      } else {
        var cards = [];
        for (var i = 0; i < groups.length; i++) {
          var g = groups[i];
          var isWin = g.pnl > 0.0049;
          var isLoss = g.pnl < -0.0049;
          var stateCls = isWin ? 'win' : (isLoss ? 'loss' : 'even');
          var badgeTxt = isWin ? 'رابح' : (isLoss ? 'خاسر' : 'متعادل');
          var pnlColor = isWin ? 'pb-ar-pos' : (isLoss ? 'pb-ar-neg' : '');

          var parts = [];
          if (g.won > 0) parts.push(g.won + ' ربح');
          if (g.lost > 0) parts.push(g.lost + ' خسارة');
          if (g.even > 0) parts.push(g.even + ' تعادل');
          var roundsLine = 'في ' + g.count + ' جولة' + (parts.length ? ' (' + parts.join(' · ') + ')' : '');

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

    // Reuse the site's exact .mp / .wrap / .hero / .st-links / .seg classes!
    resultsOverlay.innerHTML =
      '<div id="__pb_rr_ptr" class="pbrr-ptr"><span class="pbrr-ptr-spin"></span><span>اسحب للأسفل للتحديث</span></div>' +
      '<div class="mp st">' +
        '<main class="wrap">' +
          '<section class="hero">' +
            '<div>' +
              '<div class="kick">Results round</div>' +
              '<h1>Results Round</h1>' +
              '<p class="lead">سجل أرباحك وخسائرك اليومية والأسبوعية والشهرية بالـ AVS الصافي — يتحدث تلقائياً وفورياً.</p>' +
            '</div>' +
            '<div class="st-links">' +
              '<button type="button" id="__pb_rr_back" class="st-ghost">← Back</button>' +
              '<button type="button" id="__pb_rr_allrounds" class="st-ghost">All Rounds</button>' +
            '</div>' +
          '</section>' +
          accHtml +
          '<div class="bar1">' +
            '<div class="seg" role="group" aria-label="Period" style="width:100%;display:grid;grid-template-columns:repeat(3,1fr);">' +
              '<button type="button" data-rr-p="day"' + (resultsPeriod === 'day' ? ' class="on"' : '') + '>يومي</button>' +
              '<button type="button" data-rr-p="week"' + (resultsPeriod === 'week' ? ' class="on"' : '') + '>أسبوعي</button>' +
              '<button type="button" data-rr-p="month"' + (resultsPeriod === 'month' ? ' class="on"' : '') + '>شهري</button>' +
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

    var accSel = resultsOverlay.querySelector('#__pb_rr_acc');
    if (accSel) {
      accSel.addEventListener('change', function (e) {
        resultsAccount = e.target.value || 'all';
        renderResultsRound();
      });
    }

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
    // Align top edge neatly under the site's navbar if present
    var nav = document.querySelector('header.navbar');
    resultsOverlay.style.top = (nav ? Math.round(nav.getBoundingClientRect().height) : 56) + 'px';
    resultsOverlay.style.display = 'block';
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.onAllRoundsVisibility) {
        window.PumpBotBridge.onAllRoundsVisibility(true);
      }
    } catch (_) {}
    fetchAvailableAvsFromApi();
    fetchStatementIfNeeded(true);
    renderResultsRound();

    if (resultsRefreshTimer) clearInterval(resultsRefreshTimer);
    resultsRefreshTimer = setInterval(function () {
      if (resultsOverlay && resultsOverlay.style.display !== 'none' && document.visibilityState === 'visible') {
        fetchAvailableAvsFromApi();
        fetchStatementIfNeeded(true);
      }
    }, 15000);
  }

  function closeResultsRound() {
    if (resultsOverlay) resultsOverlay.style.display = 'none';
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

  // Close Results Round automatically if user taps bottom nav bar items
  document.addEventListener('click', function (e) {
    if (!resultsOverlay || resultsOverlay.style.display === 'none') return;
    if (e.target && e.target.closest && e.target.closest('.pbnav, header.navbar')) {
      closeResultsRound();
    }
  }, true);

  // ==================== NAVIGATION & ALL ROUNDS ====================
  function openAllRoundsViaSpa() {
    allRoundsActive = true;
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
      realPosLink.click();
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
      var m = txt.match(/Alerts from\s+@?([A-Za-z0-9_.\-]+)/i) || txt.match(/when\s+@([A-Za-z0-9_.\-]+)/i);
      if (m && m[1]) return m[1].trim().toLowerCase();
    } catch (_) {}
    return '';
  }

  function toggleGlobalPhoneNotif(nextVal) {
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.setPhoneNotificationsEnabled) {
        window.PumpBotBridge.setPhoneNotificationsEnabled(nextVal);
      }
    } catch (_) {}
    setTimeout(injectNotificationControls, 150);
  }

  function injectNotificationControls() {
    var globalEnabled = getPhoneNotifState();

    // 1. Inside Creator Alerts modal (.cr-portal): true per-creator multi-channel + Off sync + Save commit!
    var modal = document.querySelector('.cr-portal');
    if (modal) {
      var offInput = modal.querySelector('input[name="cr-alerts"][value="off"]');
      var siteInput = modal.querySelector('input[name="cr-alerts"][value="site"]');
      var tgInput = modal.querySelector('input[name="cr-alerts"][value="telegram"]');
      var bothInput = modal.querySelector('input[name="cr-alerts"][value="both"]');
      var offLabel = offInput ? offInput.closest('label') : null;
      var listParent = offLabel ? offLabel.parentElement : null;
      var saveBtn = modal.querySelector('[data-testid="button-alerts-save"]');
      var phoneOption = modal.querySelector('#__pb_modal_phone_option');

      if (!phoneOption && listParent && offLabel) {
        var creatorName = extractModalCreator(modal);
        var initialPhone = !(offInput && offInput.checked) && getCreatorPhoneState(creatorName);
        modal.__pbCreatorName = creatorName;
        modal.__pbDraftPhone = initialPhone;

        phoneOption = document.createElement('label');
        phoneOption.id = '__pb_modal_phone_option';
        phoneOption.className = offLabel.className.replace(/\bon\b|\bchecked\b|\bactive\b/g, '').trim();
        phoneOption.innerHTML =
          '<input type="checkbox" style="position:absolute;opacity:0;pointer-events:none;" />' +
          '<span class="cr-radio" aria-hidden="true"></span>' +
          '<span><b>On Phone (Pump Bot app)</b><small>Can be combined with Site or Both. Selecting Off disables all alerts including Phone.</small></span>';

        phoneOption.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          modal.__pbDraftPhone = !modal.__pbDraftPhone;
          if (modal.__pbDraftPhone) {
            // Ensure the site bell channel is enabled so Android receives this creator's alerts
            if (offInput && offInput.checked && siteInput) {
              siteInput.click();
            } else if (tgInput && tgInput.checked && bothInput) {
              bothInput.click();
            }
          }
          syncModalVisual(modal);
        });

        // Clicking "Off" immediately turns OFF Phone alerts too!
        if (offLabel && !offLabel.__pbOffHooked) {
          offLabel.__pbOffHooked = true;
          offLabel.addEventListener('click', function () {
            modal.__pbDraftPhone = false;
            setTimeout(function () { syncModalVisual(modal); }, 20);
          });
        }

        // Commit per-creator Phone preference ONLY when user presses "Save"
        if (saveBtn && !saveBtn.__pbSaveHooked) {
          saveBtn.__pbSaveHooked = true;
          saveBtn.addEventListener('click', function () {
            try {
              var finalOff = !!(offInput && offInput.checked);
              var finalPhone = !finalOff && !!modal.__pbDraftPhone;
              var cname = modal.__pbCreatorName || extractModalCreator(modal);
              if (cname && window.PumpBotBridge && window.PumpBotBridge.setCreatorPhoneEnabled) {
                window.PumpBotBridge.setCreatorPhoneEnabled(cname, finalPhone);
              }
            } catch (_) {}
          }, true);
        }

        listParent.insertBefore(phoneOption, offLabel);
        syncModalVisual(modal);
      } else if (phoneOption) {
        syncModalVisual(modal);
      }
    }

    // 2. Inside Bell Notifications panel: quick global toggle for all followed creators
    var bellPanel = document.querySelector('[data-testid="panel-notifications"]');
    if (bellPanel) {
      var head = bellPanel.querySelector('.alerts-head');
      var bar = bellPanel.querySelector('#__pb_bell_phone_notif');
      if (!bar && head && head.parentElement) {
        bar = document.createElement('div');
        bar.id = '__pb_bell_phone_notif';
        bar.className = 'pb-bell-phone-bar';
        bar.innerHTML =
          '<span>🔔 إشعارات الهاتف لكل المتابَعين</span>' +
          '<button type="button" class="pb-phone-notif-btn"></button>';
        var bb = bar.querySelector('button');
        bb.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          toggleGlobalPhoneNotif(!getPhoneNotifState());
        });
        head.parentElement.insertBefore(bar, head.nextSibling);
      }
      if (bar) {
        var b2 = bar.querySelector('button');
        if (b2) {
          b2.textContent = globalEnabled ? 'مفعّل ✓' : 'تفعيل';
          b2.className = 'pb-phone-notif-btn' + (globalEnabled ? ' on' : '');
        }
      }
    }
  }

  function syncModalVisual(modal) {
    var phoneOption = modal.querySelector('#__pb_modal_phone_option');
    var offInput = modal.querySelector('input[name="cr-alerts"][value="off"]');
    if (!phoneOption) return;
    var isOff = !!(offInput && offInput.checked);
    if (isOff) modal.__pbDraftPhone = false;
    if (modal.__pbDraftPhone && !isOff) {
      phoneOption.classList.add('pb-radio-selected');
    } else {
      phoneOption.classList.remove('pb-radio-selected');
    }
  }

  function injectNavButtons() {
    var hubPos = document.querySelector('[data-testid="link-hub-positions"]');
    var hubStmt = document.querySelector('[data-testid="link-hub-statement"]');
    var hubParent = (hubPos && hubPos.parentElement) || (hubStmt && hubStmt.parentElement);
    if (hubParent) {
      var cls = (hubPos && hubPos.className) ? hubPos.className : 'ghost';
      if (!hubParent.querySelector('#__pb_nav_allrounds_hub')) {
        var btn = document.createElement('button');
        btn.id = '__pb_nav_allrounds_hub';
        btn.type = 'button';
        btn.className = cls;
        btn.textContent = 'All Rounds';
        btn.addEventListener('click', function (e) { e.preventDefault(); openAllRoundsViaSpa(); });
        hubParent.appendChild(btn);
      }
      if (!hubParent.querySelector('#__pb_nav_results_hub')) {
        var rBtn = document.createElement('button');
        rBtn.id = '__pb_nav_results_hub';
        rBtn.type = 'button';
        rBtn.className = cls;
        rBtn.textContent = 'Results Round';
        rBtn.addEventListener('click', function (e) { e.preventDefault(); openResultsRound(); });
        hubParent.appendChild(rBtn);
      }
    }

    var stLinks = document.querySelector('.st-links');
    if (stLinks) {
      if (!stLinks.querySelector('#__pb_nav_allrounds_st')) {
        var stBtn = document.createElement('button');
        stBtn.id = '__pb_nav_allrounds_st';
        stBtn.type = 'button';
        stBtn.className = 'st-ghost';
        stBtn.textContent = 'All Rounds';
        stBtn.addEventListener('click', function (e) { e.preventDefault(); openAllRoundsViaSpa(); });
        stLinks.appendChild(stBtn);
      }
      if (!stLinks.querySelector('#__pb_nav_results_st')) {
        var stRes = document.createElement('button');
        stRes.id = '__pb_nav_results_st';
        stRes.type = 'button';
        stRes.className = 'st-ghost';
        stRes.textContent = 'Results Round';
        stRes.addEventListener('click', function (e) { e.preventDefault(); openResultsRound(); });
        stLinks.appendChild(stRes);
      }
    }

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
          rrBtn.textContent = 'Results Round';
          rrBtn.addEventListener('click', function () { openResultsRound(); });
          row.appendChild(rrBtn);

          var backBtn = document.createElement('button');
          backBtn.type = 'button';
          backBtn.className = 'pb-ar-pill ghost-pill';
          backBtn.textContent = '← Back';
          backBtn.addEventListener('click', function () {
            allRoundsActive = false;
            if (window.history.length > 1) window.history.back();
            else tick();
          });
          row.appendChild(backBtn);
        } else {
          var arBtn = document.createElement('button');
          arBtn.type = 'button';
          arBtn.className = 'pb-ar-pill';
          arBtn.textContent = 'All Rounds';
          arBtn.addEventListener('click', function () {
            allRoundsActive = true;
            fetchStatementIfNeeded(true);
            tick();
          });
          row.appendChild(arBtn);

          var rrBtn2 = document.createElement('button');
          rrBtn2.type = 'button';
          rrBtn2.className = 'pb-ar-pill ghost-pill';
          rrBtn2.textContent = 'Results Round';
          rrBtn2.addEventListener('click', function () { openResultsRound(); });
          row.appendChild(rrBtn2);
        }
      }
    }
  }

  function tick() {
    try {
      ensureCss();
      checkQueryFlag();
      captureAvailableAvsFromDom();
      injectNavButtons();
      injectNotificationControls();

      var page = document.querySelector('[data-testid="page-positions"]');
      if (!page) return;
      var kpis = page.querySelectorAll('.kpis .kpi');
      if (!kpis || kpis.length < 4) return;

      if (!allRoundsActive) {
        kpis[0].classList.remove('pb-ar-swap-avs');
        kpis[1].classList.remove('pb-ar-swap-avs');
        clearCardPatch(kpis[2]);
        clearCardPatch(kpis[3]);
        return;
      }

      kpis[0].classList.add('pb-ar-swap-avs');
      kpis[1].classList.add('pb-ar-swap-avs');

      fetchStatementIfNeeded(false);

      var accPrefix = detectSelectedAccountPrefix();
      var stats = statementCache ? computeStats(statementCache, accPrefix) : null;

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
    } catch (_) {}
  }

  window.addEventListener('popstate', tick);
  tick();
  setInterval(tick, 900);
})();
