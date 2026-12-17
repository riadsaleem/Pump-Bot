(function () {
  if (window.__pbAllRoundsSafePatch) return;
  window.__pbAllRoundsSafePatch = true;

  var statementCache = null;
  var availableAvsCache = null;
  var lastError = null;
  var lastFetchAt = 0;
  var fetching = false;
  var allRoundsActive = false;

  // Results Round page state
  var resultsOverlay = null;
  var resultsPeriod = 'day'; // 'day' | 'week' | 'month'

  try {
    var savedBal = parseFloat(localStorage.getItem('__pb_last_avail_avs') || '');
    if (isFinite(savedBal)) availableAvsCache = savedBal;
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
      '.pb-ar-pill.ghost-pill { background: #141720; color: #cbd5e1; border-color: rgba(255,255,255,0.14); }' +
      '.pb-phone-notif-btn { flex-shrink: 0; border-radius: 9px; padding: 6px 12px; font-size: 12px; font-weight: 700; cursor: pointer; border: 1px solid rgba(255,255,255,0.18); background: #262626; color: #e2e8f0; }' +
      '.pb-phone-notif-btn.on { background: #f97316; color: #0b0d12; border-color: #f97316; }' +
      '.pb-bell-phone-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(249,115,22,0.06); direction: rtl; font-size: 12.5px; color: #e2e8f0; }' +
      '.pb-radio-selected { border-color: #f97316 !important; background: rgba(249,115,22,0.09) !important; }' +
      '.pb-radio-selected .cr-radio { border-color: #f97316 !important; box-shadow: inset 0 0 0 4px #f97316 !important; }' +
      /* Results Round page — exact bots.avsdex.com dark obsidian + orange card system */
      '#__pb_rr_overlay { position: fixed; inset: 0; z-index: 999980; background: #090b0f; color: #f8fafc; overflow-y: auto; -webkit-overflow-scrolling: touch; font-family: inherit; padding-bottom: 88px; }' +
      '#__pb_rr_overlay * { box-sizing: border-box; }' +
      '.pbrr-wrap { max-width: 760px; margin: 0 auto; padding: 20px 14px 36px; }' +
      '.pbrr-kick { color: #f97316; font-size: 11px; font-weight: 700; letter-spacing: 1.4px; text-transform: uppercase; display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }' +
      '.pbrr-kick::before { content: ""; width: 18px; height: 2px; background: #f97316; display: inline-block; }' +
      '.pbrr-h1 { margin: 0 0 6px; font-size: 28px; font-weight: 800; color: #ffffff; letter-spacing: -0.4px; }' +
      '.pbrr-lead { margin: 0 0 14px; font-size: 13px; line-height: 1.5; color: #94a3b8; direction: rtl; text-align: right; }' +
      '.pbrr-links { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }' +
      '.pbrr-ghost { display: inline-flex; align-items: center; gap: 6px; background: #13161f; color: #e2e8f0; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600; cursor: pointer; }' +
      '.pbrr-ghost.accent { background: rgba(249,115,22,0.12); color: #f97316; border-color: rgba(249,115,22,0.4); }' +
      '.pbrr-seg { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; background: #10131b; border: 1px solid rgba(255,255,255,0.08); border-radius: 14px; padding: 5px; margin-bottom: 16px; direction: rtl; }' +
      '.pbrr-seg button { background: transparent; color: #cbd5e1; border: none; border-radius: 10px; padding: 10px 6px; font-size: 13.5px; font-weight: 700; cursor: pointer; }' +
      '.pbrr-seg button.on { background: #f97316; color: #0b0d12; }' +
      '.pbrr-list { display: flex; flex-direction: column; gap: 11px; }' +
      '.pbrr-card { background: linear-gradient(180deg, #13161f 0%, #0e1017 100%); border: 1px solid rgba(255,255,255,0.08); border-radius: 16px; padding: 15px 15px 14px; direction: rtl; text-align: right; }' +
      '.pbrr-card.win { border-color: rgba(34,197,94,0.28); }' +
      '.pbrr-card.loss { border-color: rgba(239,68,68,0.28); }' +
      '.pbrr-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }' +
      '.pbrr-date { font-size: 14.5px; font-weight: 800; color: #ffffff; }' +
      '.pbrr-badge { border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 800; }' +
      '.pbrr-badge.win { background: rgba(34,197,94,0.14); color: #4ade80; border: 1px solid rgba(34,197,94,0.35); }' +
      '.pbrr-badge.loss { background: rgba(239,68,68,0.14); color: #f87171; border: 1px solid rgba(239,68,68,0.35); }' +
      '.pbrr-badge.even { background: rgba(148,163,184,0.14); color: #cbd5e1; border: 1px solid rgba(148,163,184,0.3); }' +
      '.pbrr-pnl { font-size: 22px; font-weight: 800; letter-spacing: -0.3px; margin-bottom: 4px; direction: ltr; text-align: right; }' +
      '.pbrr-rounds { font-size: 12.5px; color: #94a3b8; margin-bottom: 12px; }' +
      '.pbrr-bals { display: flex; flex-direction: column; gap: 6px; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.07); }' +
      '.pbrr-bal-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; font-size: 13px; }' +
      '.pbrr-bal-k { color: #94a3b8; }' +
      '.pbrr-bal-v { font-weight: 700; color: #f1f5f9; direction: ltr; }' +
      '.pbrr-empty { text-align: center; padding: 34px 16px; color: #94a3b8; background: #11141c; border: 1px solid rgba(255,255,255,0.07); border-radius: 16px; font-size: 14px; direction: rtl; }';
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

  // Capture live available AVS from My Positions SMART ACCOUNTS card whenever visible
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
          availableAvsCache = v;
          try { localStorage.setItem('__pb_last_avail_avs', String(v)); } catch (_) {}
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
            var raw = a.shares != null ? a.shares : (a.avs != null ? a.avs : (a.avsBalance != null ? a.avsBalance : null));
            if (raw != null) {
              sum += parseWei(raw);
              found = true;
            }
          }
        } else if (json.balances && (json.balances.AVS != null || json.balances.shares != null)) {
          sum = parseWei(json.balances.AVS != null ? json.balances.AVS : json.balances.shares);
          found = true;
        }
        if (found && isFinite(sum)) {
          availableAvsCache = sum;
          try { localStorage.setItem('__pb_last_avail_avs', String(sum)); } catch (_) {}
          if (resultsOverlay && resultsOverlay.style.display !== 'none') renderResultsRound();
        }
      })
      .catch(function () {});
  }

  function fetchStatementIfNeeded(force) {
    var now = Date.now();
    if (fetching) return;
    if (!force && statementCache && (now - lastFetchAt < 25000)) return;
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

  // ==================== RESULTS ROUND (Daily / Weekly / Monthly) ====================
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
      // Week starting Saturday (common Arabic/trading week) or Monday: use Saturday -> Friday
      var dow = d.getDay(); // 0=Sun..6=Sat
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

  function buildPeriodGroups(rows, mode) {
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

    // Walk backwards from current total AVS balance (available + in positions)
    var hasBalance = availableAvsCache !== null && isFinite(availableAvsCache);
    var runningEnd = hasBalance ? (availableAvsCache + inPosAvs) : null;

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

  function renderResultsRound() {
    if (!resultsOverlay) return;

    var startLbl = resultsPeriod === 'day'
      ? 'الرصيد بداية اليوم:'
      : (resultsPeriod === 'week' ? 'الرصيد بداية الأسبوع:' : 'الرصيد بداية الشهر:');
    var endLbl = resultsPeriod === 'day'
      ? 'الرصيد نهاية اليوم:'
      : (resultsPeriod === 'week' ? 'الرصيد نهاية الأسبوع:' : 'الرصيد نهاية الشهر:');

    var listHtml = '';
    if (!statementCache && fetching) {
      listHtml = '<div class="pbrr-empty">جارٍ حساب سجل الأيام بالـ AVS...</div>';
    } else if (!statementCache && lastError) {
      listHtml = '<div class="pbrr-empty">تعذر تحميل السجل (' + escHtml(lastError) + ')</div>';
    } else {
      var groups = buildPeriodGroups(statementCache || [], resultsPeriod);
      if (groups.length === 0) {
        listHtml = '<div class="pbrr-empty">لا توجد جولات مغلقة بعد لحساب النتائج.</div>';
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
            '<div class="pbrr-card ' + stateCls + '">' +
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
      '<div class="pbrr-wrap">' +
        '<div class="pbrr-kick">RESULTS ROUND · PURE AVS</div>' +
        '<h1 class="pbrr-h1">Results Round</h1>' +
        '<p class="pbrr-lead">سجل أرباحك وخسائرك اليومية والأسبوعية والشهرية بالـ AVS الصافي (يتحدث تلقائياً مع كل جولة جديدة).</p>' +
        '<div class="pbrr-links">' +
          '<button type="button" id="__pb_rr_back" class="pbrr-ghost">← Back</button>' +
          '<button type="button" id="__pb_rr_allrounds" class="pbrr-ghost accent">All Rounds</button>' +
          '<button type="button" id="__pb_rr_refresh" class="pbrr-ghost">↻ تحديث</button>' +
        '</div>' +
        '<div class="pbrr-seg">' +
          '<button type="button" data-rr-p="day"' + (resultsPeriod === 'day' ? ' class="on"' : '') + '>يومي</button>' +
          '<button type="button" data-rr-p="week"' + (resultsPeriod === 'week' ? ' class="on"' : '') + '>أسبوعي</button>' +
          '<button type="button" data-rr-p="month"' + (resultsPeriod === 'month' ? ' class="on"' : '') + '>شهري</button>' +
        '</div>' +
        '<div class="pbrr-list">' + listHtml + '</div>' +
      '</div>';

    var bBack = resultsOverlay.querySelector('#__pb_rr_back');
    if (bBack) bBack.addEventListener('click', closeResultsRound);

    var bAll = resultsOverlay.querySelector('#__pb_rr_allrounds');
    if (bAll) bAll.addEventListener('click', function () {
      closeResultsRound();
      openAllRoundsViaSpa();
    });

    var bRef = resultsOverlay.querySelector('#__pb_rr_refresh');
    if (bRef) bRef.addEventListener('click', function () {
      fetchAvailableAvsFromApi();
      fetchStatementIfNeeded(true);
    });

    var pBtns = resultsOverlay.querySelectorAll('[data-rr-p]');
    for (var k = 0; k < pBtns.length; k++) {
      pBtns[k].addEventListener('click', function () {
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
    }
    resultsOverlay.style.display = 'block';
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.onAllRoundsVisibility) {
        window.PumpBotBridge.onAllRoundsVisibility(true);
      }
    } catch (_) {}
    fetchAvailableAvsFromApi();
    fetchStatementIfNeeded(true);
    renderResultsRound();
  }

  function closeResultsRound() {
    if (resultsOverlay) resultsOverlay.style.display = 'none';
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.onAllRoundsVisibility) {
        window.PumpBotBridge.onAllRoundsVisibility(false);
      }
    } catch (_) {}
  }

  window.__pbCloseAllRounds = closeResultsRound;
  window.__pbOpenResultsRound = openResultsRound;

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

  // ==================== PHONE NOTIFICATIONS UI ====================
  function getPhoneNotifState() {
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.isPhoneNotificationsEnabled) {
        return !!window.PumpBotBridge.isPhoneNotificationsEnabled();
      }
    } catch (_) {}
    return false;
  }

  function togglePhoneNotif(nextVal, modalRoot) {
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.setPhoneNotificationsEnabled) {
        window.PumpBotBridge.setPhoneNotificationsEnabled(nextVal);
      }
      if (nextVal && modalRoot) {
        var offRadio = modalRoot.querySelector('input[name="cr-alerts"][value="off"]');
        var siteRadio = modalRoot.querySelector('input[name="cr-alerts"][value="site"]');
        if (offRadio && offRadio.checked && siteRadio) {
          siteRadio.click();
        }
      }
    } catch (_) {}
    setTimeout(injectNotificationControls, 150);
  }

  function injectNotificationControls() {
    var enabled = getPhoneNotifState();

    // 1. Inside Creator Alerts modal (.cr-portal): native radio option right BEFORE "Off"!
    var modal = document.querySelector('.cr-portal');
    if (modal) {
      var offInput = modal.querySelector('input[name="cr-alerts"][value="off"]');
      var offLabel = offInput ? offInput.closest('label') : null;
      var listParent = offLabel ? offLabel.parentElement : null;
      var phoneOption = modal.querySelector('#__pb_modal_phone_option');

      if (!phoneOption && listParent && offLabel) {
        phoneOption = document.createElement('label');
        phoneOption.id = '__pb_modal_phone_option';
        phoneOption.className = offLabel.className.replace(/\bon\b|\bchecked\b|\bactive\b/g, '').trim();
        phoneOption.innerHTML =
          '<input type="checkbox" style="position:absolute;opacity:0;pointer-events:none;" />' +
          '<span class="cr-radio" aria-hidden="true"></span>' +
          '<span><b>On Phone (Pump Bot app)</b><small>Official Android notification on your phone when a new funding round opens.</small></span>';

        phoneOption.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          var next = !getPhoneNotifState();
          togglePhoneNotif(next, modal);
        });
        listParent.insertBefore(phoneOption, offLabel);
      }

      if (phoneOption) {
        var isOffChecked = !!(offInput && offInput.checked);
        var activeVisual = enabled && !isOffChecked;
        if (activeVisual) {
          phoneOption.classList.add('pb-radio-selected');
        } else {
          phoneOption.classList.remove('pb-radio-selected');
        }
      }
    }

    var bellPanel = document.querySelector('[data-testid="panel-notifications"]');
    if (bellPanel) {
      var head = bellPanel.querySelector('.alerts-head');
      var bar = bellPanel.querySelector('#__pb_bell_phone_notif');
      if (!bar && head && head.parentElement) {
        bar = document.createElement('div');
        bar.id = '__pb_bell_phone_notif';
        bar.className = 'pb-bell-phone-bar';
        bar.innerHTML =
          '<span>🔔 إشعارات الهاتف الرسمية</span>' +
          '<button type="button" class="pb-phone-notif-btn"></button>';
        var bb = bar.querySelector('button');
        bb.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          togglePhoneNotif(!getPhoneNotifState(), null);
        });
        head.parentElement.insertBefore(bar, head.nextSibling);
      }
      if (bar) {
        var b2 = bar.querySelector('button');
        if (b2) {
          b2.textContent = enabled ? 'مفعّل ✓' : 'تفعيل';
          b2.className = 'pb-phone-notif-btn' + (enabled ? ' on' : '');
        }
      }
    }
  }

  function injectNavButtons() {
    // 1. Profile / Creator Hub: All Rounds + Results Round right next to My positions & Rounds statement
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

    // 2. Rounds Statement page (.st-links): All Rounds + Results Round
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
          // In All Rounds: Results Round button + Back button (no "My Positions" back button!)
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
            if (window.history.length > 1) {
              window.history.back();
            } else {
              tick();
            }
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

      // In All Rounds: put AVS on TOP (large bold) and USD underneath (small) in IN POSITIONS & LIVE P/L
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
