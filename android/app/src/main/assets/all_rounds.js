(function () {
  if (window.__pbAllRoundsInstalled) return;
  window.__pbAllRoundsInstalled = true;

  var liveRetByRound = Object.create(null);
  var overlayEl = null;
  var refreshTimer = null;
  var currentTab = 'open';
  var selectedAccount = 'all';
  var lastData = null;
  var isLoading = false;
  var lastError = null;

  // Passively capture live round return percentages from site fetch responses
  try {
    var origFetch = window.fetch;
    if (typeof origFetch === 'function') {
      window.fetch = function () {
        var p = origFetch.apply(this, arguments);
        try {
          p.then(function (res) {
            try {
              var u = (res && res.url) || '';
              if (!res || !res.ok || u.indexOf('/avs/v2/pb') === -1) return;
              res.clone().json().then(function (data) {
                ingestLiveReturns(data);
              }).catch(function () {});
            } catch (_) {}
          }).catch(function () {});
        } catch (_) {}
        return p;
      };
    }
  } catch (_) {}

  function ingestLiveReturns(obj) {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (var i = 0; i < obj.length; i++) ingestLiveReturns(obj[i]);
      return;
    }
    var id = obj.id != null ? String(obj.id) : (obj.roundId != null ? String(obj.roundId) : null);
    if (id) {
      var ret = null;
      if (typeof obj.ret === 'number' && isFinite(obj.ret)) ret = obj.ret;
      else if (typeof obj.returnPct === 'number' && isFinite(obj.returnPct)) ret = obj.returnPct;
      else if (typeof obj.pnlPct === 'number' && isFinite(obj.pnlPct)) ret = obj.pnlPct;
      else if (obj.live && typeof obj.live.ret === 'number' && isFinite(obj.live.ret)) ret = obj.live.ret;
      if (ret !== null) liveRetByRound[id] = ret;
    }
    if (Array.isArray(obj.rounds)) ingestLiveReturns(obj.rounds);
    if (Array.isArray(obj.rows)) ingestLiveReturns(obj.rows);
    if (Array.isArray(obj.items)) ingestLiveReturns(obj.items);
    if (obj.round && typeof obj.round === 'object') ingestLiveReturns(obj.round);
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
      var scaled = bi / 1000000000000n; // / 10^12 -> 6 decimal places
      return (neg ? -1 : 1) * Number(scaled) / 1e6;
    } catch (_) {
      var n = parseFloat(s) / 1e18;
      return isFinite(n) ? n : 0;
    }
  }

  function fmtAvs(num, signed) {
    var n = isFinite(num) ? num : 0;
    var abs = Math.abs(n);
    var str = abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
    if (signed) {
      if (n > 0.00005) return '+' + str + ' AVS';
      if (n < -0.00005) return '-' + str + ' AVS';
      return '0.00 AVS';
    }
    return (n < -0.00005 ? '-' : '') + str + ' AVS';
  }

  function fmtPct(num) {
    var n = isFinite(num) ? num : 0;
    return (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function shortAddr(addr) {
    if (!addr || addr.length < 12) return addr || '';
    return addr.slice(0, 6) + '...' + addr.slice(-4);
  }

  function fmtDate(ms) {
    if (!ms || !isFinite(ms)) return '';
    try {
      var d = new Date(ms > 1e12 ? ms : ms * 1000);
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' · ' +
        d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return '';
    }
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function ensureStyles() {
    if (document.getElementById('__pb_ar_styles')) return;
    var style = document.createElement('style');
    style.id = '__pb_ar_styles';
    style.textContent =
      '#__pb_ar_overlay{position:fixed;inset:0;z-index:999990;background:#090b0f;color:#f8fafc;overflow-y:auto;-webkit-overflow-scrolling:touch;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding-bottom:92px;}' +
      '#__pb_ar_overlay *{box-sizing:border-box;}' +
      '.pbar-wrap{max-width:760px;margin:0 auto;padding:18px 14px 32px;}' +
      '.pbar-top{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:14px;}' +
      '.pbar-back{display:inline-flex;align-items:center;gap:6px;background:#141720;color:#e2e8f0;border:1px solid rgba(255,255,255,0.12);border-radius:10px;padding:8px 13px;font-size:13px;font-weight:600;cursor:pointer;}' +
      '.pbar-actions{display:flex;align-items:center;gap:8px;}' +
      '.pbar-live{display:inline-flex;align-items:center;gap:6px;background:rgba(16,185,129,0.12);color:#34d399;border:1px solid rgba(16,185,129,0.35);border-radius:999px;padding:5px 11px;font-size:11px;font-weight:700;letter-spacing:0.6px;}' +
      '.pbar-live-dot{width:7px;height:7px;border-radius:50%;background:#10b981;display:inline-block;}' +
      '.pbar-refresh{background:#141720;color:#f59e0b;border:1px solid rgba(245,158,11,0.35);border-radius:10px;padding:7px 11px;font-size:12px;font-weight:700;cursor:pointer;}' +
      '.pbar-kick{color:#f97316;font-size:11px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;display:flex;align-items:center;gap:7px;margin-bottom:6px;}' +
      '.pbar-kick::before{content:"";width:18px;height:2px;background:#f97316;display:inline-block;}' +
      '.pbar-title{margin:0 0 6px;font-size:28px;font-weight:800;color:#ffffff;letter-spacing:-0.4px;}' +
      '.pbar-lead{margin:0 0 16px;font-size:13px;line-height:1.5;color:#94a3b8;}' +
      '.pbar-acc-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;background:#11141c;border:1px solid rgba(255,255,255,0.08);border-radius:14px;padding:10px 14px;margin-bottom:16px;}' +
      '.pbar-acc-label{font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:0.8px;}' +
      '.pbar-acc-select{background:#181c27;color:#f8fafc;border:1px solid rgba(255,255,255,0.12);border-radius:9px;padding:6px 10px;font-size:13px;font-weight:600;max-width:65%;}' +
      '.pbar-kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:18px;}' +
      '.pbar-kpi{background:linear-gradient(180deg,#13161f 0%,#0e1017 100%);border:1px solid rgba(255,255,255,0.08);border-radius:16px;padding:14px 14px 13px;display:flex;flex-direction:column;gap:5px;min-width:0;}' +
      '.pbar-kpi.hl{border-color:rgba(249,115,22,0.45);box-shadow:inset 0 1px 0 rgba(249,115,22,0.25),0 0 24px rgba(249,115,22,0.06);}' +
      '.pbar-kpi-k{font-size:10px;font-weight:700;letter-spacing:1.1px;color:#94a3b8;text-transform:uppercase;}' +
      '.pbar-kpi-v{font-size:20px;font-weight:800;color:#ffffff;letter-spacing:-0.3px;word-break:break-word;}' +
      '.pbar-kpi-sub{font-size:11.5px;color:#94a3b8;line-height:1.35;}' +
      '.pbar-pos{color:#22c55e !important;}' +
      '.pbar-neg{color:#f43f5e !important;}' +
      '.pbar-tabs{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;background:#10131b;border:1px solid rgba(255,255,255,0.08);border-radius:14px;padding:5px;margin-bottom:16px;}' +
      '.pbar-tab{display:flex;align-items:center;justify-content:center;gap:6px;background:transparent;color:#cbd5e1;border:none;border-radius:10px;padding:10px 6px;font-size:13px;font-weight:700;cursor:pointer;}' +
      '.pbar-tab.active{background:#f97316;color:#0b0d12;}' +
      '.pbar-badge{background:rgba(255,255,255,0.12);color:inherit;border-radius:999px;padding:1px 7px;font-size:11px;font-weight:800;}' +
      '.pbar-tab.active .pbar-badge{background:rgba(0,0,0,0.22);color:#0b0d12;}' +
      '.pbar-list{display:flex;flex-direction:column;gap:10px;}' +
      '.pbar-card{background:#11141c;border:1px solid rgba(255,255,255,0.08);border-radius:16px;padding:14px;cursor:pointer;}' +
      '.pbar-card.trading{border-left:3px solid #22c55e;}' +
      '.pbar-card.funding{border-left:3px solid #f59e0b;}' +
      '.pbar-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;}' +
      '.pbar-status{display:inline-flex;align-items:center;gap:5px;border-radius:999px;padding:3px 9px;font-size:10.5px;font-weight:800;letter-spacing:0.6px;text-transform:uppercase;}' +
      '.pbar-st-trading{background:rgba(34,197,94,0.14);color:#4ade80;border:1px solid rgba(34,197,94,0.35);}' +
      '.pbar-st-funding{background:rgba(245,158,11,0.14);color:#fbbf24;border:1px solid rgba(245,158,11,0.35);}' +
      '.pbar-st-ended,.pbar-st-early{background:rgba(148,163,184,0.12);color:#cbd5e1;border:1px solid rgba(148,163,184,0.25);}' +
      '.pbar-st-withdrawn,.pbar-st-cancelled{background:rgba(244,63,94,0.12);color:#fda4af;border:1px solid rgba(244,63,94,0.25);}' +
      '.pbar-date{font-size:11px;color:#64748b;}' +
      '.pbar-bot-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;}' +
      '.pbar-bot-name{font-size:15px;font-weight:700;color:#ffffff;}' +
      '.pbar-bot-meta{font-size:11.5px;color:#94a3b8;margin-top:2px;}' +
      '.pbar-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.06);}' +
      '.pbar-cell-k{font-size:10px;color:#64748b;letter-spacing:0.8px;text-transform:uppercase;margin-bottom:2px;}' +
      '.pbar-cell-v{font-size:14px;font-weight:700;color:#f1f5f9;}' +
      '.pbar-empty{text-align:center;padding:34px 16px;color:#94a3b8;background:#11141c;border:1px solid rgba(255,255,255,0.07);border-radius:16px;font-size:14px;}' +
      '.pbar-err{background:rgba(244,63,94,0.12);border:1px solid rgba(244,63,94,0.35);color:#fda4af;border-radius:12px;padding:12px;margin-bottom:14px;font-size:13px;}' +
      '.pbar-nav-btn{display:inline-flex;align-items:center;gap:6px;background:rgba(249,115,22,0.14) !important;color:#fb923c !important;border:1px solid rgba(249,115,22,0.45) !important;border-radius:10px;padding:8px 13px;font-size:13px;font-weight:700;cursor:pointer;text-decoration:none;}';
    document.head.appendChild(style);
  }

  function fetchAllData() {
    isLoading = true;
    lastError = null;
    renderOverlay();

    fetch('/avs/v2/pb2/statement', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status + ' — يرجى التأكد من تسجيل الدخول');
        return res.json();
      })
      .then(function (json) {
        if (!json || json.ok !== true) {
          throw new Error((json && json.message) || 'تعذر قراءة بيانات الجولات');
        }
        var roundsMap = Object.create(null);
        if (Array.isArray(json.rounds)) {
          for (var i = 0; i < json.rounds.length; i++) {
            var rm = json.rounds[i];
            if (rm && rm.id != null) {
              roundsMap[String(rm.id)] = rm;
              ingestLiveReturns(rm);
            }
          }
        }
        var rows = (Array.isArray(json.rows) ? json.rows : []).map(function (r) {
          var f = r.funded || {};
          var retObj = r.returned || null;
          var resObj = r.result || null;
          return {
            roundId: String(r.roundId),
            account: String(r.account || ''),
            status: String(r.status || 'trading').toLowerCase(),
            joinedAt: Number(r.joinedAt || 0),
            closedAt: r.closedAt == null ? null : Number(r.closedAt),
            fundedAvs: parseWei(f.shares),
            returnedAvs: retObj ? parseWei(retObj.shares) : null,
            resultAvs: resObj ? parseWei(resObj.shares) : null,
            fee: parseWei(r.fee),
            round: roundsMap[String(r.roundId)] || null
          };
        });
        rows.sort(function (a, b) {
          return (b.closedAt || b.joinedAt) - (a.closedAt || a.joinedAt);
        });

        lastData = { rows: rows, roundsMap: roundsMap, now: Number(json.now || Date.now()) };
        isLoading = false;
        renderOverlay();

        // Fetch live return % for active trading rounds if not already cached
        var activeIds = [];
        for (var k = 0; k < rows.length; k++) {
          if (rows[k].status === 'trading' || rows[k].status === 'settling') {
            if (activeIds.indexOf(rows[k].roundId) === -1) activeIds.push(rows[k].roundId);
          }
        }
        activeIds.forEach(function (rid) {
          fetch('/avs/v2/pb2/round/' + encodeURIComponent(rid), { cache: 'no-store', credentials: 'same-origin' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (d) {
              if (d) {
                ingestLiveReturns(d);
                renderOverlay();
              }
            })
            .catch(function () {});
        });
      })
      .catch(function (err) {
        isLoading = false;
        lastError = (err && err.message) ? err.message : 'تعذر تحميل الجولات';
        renderOverlay();
      });
  }

  function computeStats(rows) {
    var openRows = [];
    var fundingRows = [];
    var closedRows = [];

    var inPositionsAvs = 0;
    var livePlAvs = 0;
    var hasAnyLiveRet = false;

    var won = 0;
    var lost = 0;
    var even = 0;
    var running = 0;
    var withdrawn = 0;
    var realisedAllTimeAvs = 0;

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (r.status === 'trading' || r.status === 'settling') {
        openRows.push(r);
        inPositionsAvs += r.fundedAvs;
        running++;
        var liveRet = liveRetByRound[r.roundId];
        if (typeof liveRet !== 'number' && r.round && typeof r.round.ret === 'number') {
          liveRet = r.round.ret;
        }
        if (typeof liveRet === 'number' && isFinite(liveRet)) {
          hasAnyLiveRet = true;
          livePlAvs += r.fundedAvs * (liveRet / 100);
        }
      } else if (r.status === 'funding') {
        fundingRows.push(r);
        inPositionsAvs += r.fundedAvs;
        running++;
      } else {
        closedRows.push(r);
        if (r.status === 'withdrawn' || r.status === 'cancelled') {
          withdrawn++;
        }
        if (r.resultAvs !== null) {
          realisedAllTimeAvs += r.resultAvs;
          if (r.status !== 'withdrawn' && r.status !== 'cancelled') {
            if (r.resultAvs > 0.0049) won++;
            else if (r.resultAvs < -0.0049) lost++;
            else even++;
          }
        }
      }
    }

    return {
      openRows: openRows,
      fundingRows: fundingRows,
      closedRows: closedRows,
      inPositionsAvs: inPositionsAvs,
      livePlAvs: livePlAvs,
      hasAnyLiveRet: hasAnyLiveRet,
      totalRounds: rows.length,
      won: won,
      lost: lost,
      even: even,
      running: running,
      withdrawn: withdrawn,
      realisedAllTimeAvs: realisedAllTimeAvs
    };
  }

  function renderCard(r) {
    var botName = (r.round && r.round.name) ? r.round.name : ('Round #' + r.roundId);
    var statusLabel = r.status.toUpperCase();
    var statusCls = 'pbar-st-' + r.status;
    var cardCls = 'pbar-card' + (r.status === 'trading' ? ' trading' : (r.status === 'funding' ? ' funding' : ''));
    var dateStr = fmtDate(r.closedAt || r.joinedAt);

    var returnedHtml = 'In the round';
    var pnlHtml = 'Not final yet';
    var pnlCls = '';

    if (r.status === 'trading' || r.status === 'settling') {
      var liveRet = liveRetByRound[r.roundId];
      if (typeof liveRet !== 'number' && r.round && typeof r.round.ret === 'number') {
        liveRet = r.round.ret;
      }
      if (typeof liveRet === 'number' && isFinite(liveRet)) {
        var liveVal = r.fundedAvs * (liveRet / 100);
        pnlHtml = fmtAvs(liveVal, true) + ' (' + fmtPct(liveRet) + ')';
        pnlCls = liveVal >= 0 ? 'pbar-pos' : 'pbar-neg';
        returnedHtml = fmtAvs(r.fundedAvs + liveVal, false) + ' est.';
      }
    } else if (r.status === 'funding') {
      returnedHtml = 'Waiting for start';
      pnlHtml = '0.00 AVS';
    } else {
      returnedHtml = r.returnedAvs !== null ? fmtAvs(r.returnedAvs, false) : '—';
      if (r.resultAvs !== null) {
        pnlHtml = fmtAvs(r.resultAvs, true);
        pnlCls = r.resultAvs > 0.00005 ? 'pbar-pos' : (r.resultAvs < -0.00005 ? 'pbar-neg' : '');
      } else {
        pnlHtml = '0.00 AVS';
      }
    }

    var href = r.status === 'funding' ? ('/round/' + r.roundId) : ('/bot/t' + r.roundId);

    return '<div class="' + cardCls + '" data-pbar-href="' + escHtml(href) + '">' +
      '<div class="pbar-card-top">' +
        '<span class="pbar-status ' + escHtml(statusCls) + '">● ' + escHtml(statusLabel) + '</span>' +
        '<span class="pbar-date">' + escHtml(dateStr) + '</span>' +
      '</div>' +
      '<div class="pbar-bot-row">' +
        '<div>' +
          '<div class="pbar-bot-name">' + escHtml(botName) + '</div>' +
          '<div class="pbar-bot-meta">#' + escHtml(r.roundId) + ' · ' + escHtml(shortAddr(r.account)) + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="pbar-grid">' +
        '<div><div class="pbar-cell-k">INVESTED</div><div class="pbar-cell-v">' + escHtml(fmtAvs(r.fundedAvs, false)) + '</div></div>' +
        '<div><div class="pbar-cell-k">PROFIT / LOSS (AVS)</div><div class="pbar-cell-v ' + pnlCls + '">' + escHtml(pnlHtml) + '</div></div>' +
        '<div><div class="pbar-cell-k">RETURNED</div><div class="pbar-cell-v">' + escHtml(returnedHtml) + '</div></div>' +
        '<div><div class="pbar-cell-k">FEES</div><div class="pbar-cell-v">' + (r.fee > 0 ? escHtml(fmtAvs(r.fee, false)) : '—') + '</div></div>' +
      '</div>' +
    '</div>';
  }

  function renderOverlay() {
    if (!overlayEl) return;

    var allRows = (lastData && lastData.rows) ? lastData.rows : [];
    var accountsSet = [];
    for (var i = 0; i < allRows.length; i++) {
      var acc = allRows[i].account;
      if (acc && accountsSet.indexOf(acc) === -1) accountsSet.push(acc);
    }
    if (selectedAccount !== 'all' && accountsSet.indexOf(selectedAccount) === -1) {
      selectedAccount = 'all';
    }
    var filteredRows = selectedAccount === 'all'
      ? allRows
      : allRows.filter(function (r) { return r.account === selectedAccount; });

    var stats = computeStats(filteredRows);

    // Default tab selection on first load if currentTab has 0 items and another has items
    if (!window.__pbAllRoundsUserPickedTab && lastData) {
      if (stats.openRows.length > 0) currentTab = 'open';
      else if (stats.fundingRows.length > 0) currentTab = 'funding';
      else currentTab = 'closed';
    }

    var activeList = currentTab === 'open'
      ? stats.openRows
      : (currentTab === 'funding' ? stats.fundingRows : stats.closedRows);

    var liveCls = stats.livePlAvs > 0.00005 ? 'pbar-pos' : (stats.livePlAvs < -0.00005 ? 'pbar-neg' : '');
    var realCls = stats.realisedAllTimeAvs > 0.00005 ? 'pbar-pos' : (stats.realisedAllTimeAvs < -0.00005 ? 'pbar-neg' : '');

    var roundsSub = stats.won + ' won · ' + stats.lost + ' lost · ' + stats.even + ' even · ' + stats.running + ' running';
    if (stats.withdrawn > 0) {
      roundsSub += ' · ' + stats.withdrawn + ' withdrawn';
    }

    var accHtml = '';
    if (accountsSet.length > 1) {
      var opts = '<option value="all"' + (selectedAccount === 'all' ? ' selected' : '') + '>All accounts (' + accountsSet.length + ')</option>';
      for (var a = 0; a < accountsSet.length; a++) {
        opts += '<option value="' + escHtml(accountsSet[a]) + '"' + (selectedAccount === accountsSet[a] ? ' selected' : '') + '>' + escHtml(shortAddr(accountsSet[a])) + '</option>';
      }
      accHtml = '<div class="pbar-acc-bar"><span class="pbar-acc-label">ACCOUNT</span><select id="__pb_ar_acc" class="pbar-acc-select">' + opts + '</select></div>';
    }

    var listHtml = '';
    if (isLoading && !lastData) {
      listHtml = '<div class="pbar-empty">جارٍ تحميل كل الجولات بالـ AVS...</div>';
    } else if (activeList.length === 0) {
      var emptyMsg = currentTab === 'open'
        ? 'لا توجد صفقات حية حالياً'
        : (currentTab === 'funding' ? 'لا توجد صفقات معلقة في مرحلة التمويل' : 'لا توجد جولات مغلقة بعد');
      listHtml = '<div class="pbar-empty">' + emptyMsg + '</div>';
    } else {
      var parts = [];
      for (var c = 0; c < activeList.length; c++) parts.push(renderCard(activeList[c]));
      listHtml = parts.join('');
    }

    overlayEl.innerHTML =
      '<div class="pbar-wrap">' +
        '<div class="pbar-top">' +
          '<button type="button" id="__pb_ar_close" class="pbar-back">← Back</button>' +
          '<div class="pbar-actions">' +
            '<span class="pbar-live"><span class="pbar-live-dot"></span>LIVE</span>' +
            '<button type="button" id="__pb_ar_refresh" class="pbar-refresh">↻ Refresh</button>' +
          '</div>' +
        '</div>' +
        '<div class="pbar-kick">ALL ROUNDS · PURE AVS</div>' +
        '<h1 class="pbar-title">All Rounds</h1>' +
        '<p class="pbar-lead">كل جولاتك وأرباحك وخسائرك بالـ AVS الصافي فقط (طوال الوقت) بدون التحويل للدولار أو سعر السواب.</p>' +
        (lastError ? '<div class="pbar-err">' + escHtml(lastError) + '</div>' : '') +
        accHtml +
        '<div class="pbar-kpis">' +
          '<div class="pbar-kpi hl">' +
            '<span class="pbar-kpi-k">IN POSITIONS</span>' +
            '<span class="pbar-kpi-v">' + (isLoading && !lastData ? '—' : escHtml(fmtAvs(stats.inPositionsAvs, false))) + '</span>' +
            '<span class="pbar-kpi-sub">' + stats.openRows.length + ' open · ' + stats.fundingRows.length + ' funding</span>' +
          '</div>' +
          '<div class="pbar-kpi">' +
            '<span class="pbar-kpi-k">LIVE P/L</span>' +
            '<span class="pbar-kpi-v ' + liveCls + '">' + (isLoading && !lastData ? '—' : escHtml(fmtAvs(stats.livePlAvs, true))) + '</span>' +
            '<span class="pbar-kpi-sub">live, before fees</span>' +
          '</div>' +
          '<div class="pbar-kpi">' +
            '<span class="pbar-kpi-k">ROUNDS</span>' +
            '<span class="pbar-kpi-v">' + (isLoading && !lastData ? '—' : stats.totalRounds) + '</span>' +
            '<span class="pbar-kpi-sub">' + escHtml(roundsSub) + '</span>' +
          '</div>' +
          '<div class="pbar-kpi">' +
            '<span class="pbar-kpi-k">REALISED · ALL TIME</span>' +
            '<span class="pbar-kpi-v ' + realCls + '">' + (isLoading && !lastData ? '—' : escHtml(fmtAvs(stats.realisedAllTimeAvs, true))) + '</span>' +
            '<span class="pbar-kpi-sub">all time · pure AVS · after fees</span>' +
          '</div>' +
        '</div>' +
        '<div class="pbar-tabs">' +
          '<button type="button" class="pbar-tab' + (currentTab === 'open' ? ' active' : '') + '" data-pbar-tab="open">Open <span class="pbar-badge">' + stats.openRows.length + '</span></button>' +
          '<button type="button" class="pbar-tab' + (currentTab === 'funding' ? ' active' : '') + '" data-pbar-tab="funding">Funding <span class="pbar-badge">' + stats.fundingRows.length + '</span></button>' +
          '<button type="button" class="pbar-tab' + (currentTab === 'closed' ? ' active' : '') + '" data-pbar-tab="closed">Closed <span class="pbar-badge">' + stats.closedRows.length + '</span></button>' +
        '</div>' +
        '<div class="pbar-list">' + listHtml + '</div>' +
      '</div>';

    var closeBtn = overlayEl.querySelector('#__pb_ar_close');
    if (closeBtn) closeBtn.addEventListener('click', closeAllRounds);

    var refBtn = overlayEl.querySelector('#__pb_ar_refresh');
    if (refBtn) refBtn.addEventListener('click', fetchAllData);

    var accSel = overlayEl.querySelector('#__pb_ar_acc');
    if (accSel) {
      accSel.addEventListener('change', function (e) {
        selectedAccount = e.target.value || 'all';
        renderOverlay();
      });
    }

    var tabBtns = overlayEl.querySelectorAll('[data-pbar-tab]');
    for (var t = 0; t < tabBtns.length; t++) {
      tabBtns[t].addEventListener('click', function () {
        window.__pbAllRoundsUserPickedTab = true;
        currentTab = this.getAttribute('data-pbar-tab');
        renderOverlay();
      });
    }

    var cards = overlayEl.querySelectorAll('[data-pbar-href]');
    for (var j = 0; j < cards.length; j++) {
      cards[j].addEventListener('click', function () {
        var target = this.getAttribute('data-pbar-href');
        closeAllRounds();
        if (target) {
          try {
            window.location.href = target;
          } catch (_) {}
        }
      });
    }
  }

  function openAllRounds() {
    ensureStyles();
    if (!overlayEl) {
      overlayEl = document.createElement('div');
      overlayEl.id = '__pb_ar_overlay';
      document.body.appendChild(overlayEl);
    }
    overlayEl.style.display = 'block';
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.onAllRoundsVisibility) {
        window.PumpBotBridge.onAllRoundsVisibility(true);
      }
    } catch (_) {}
    fetchAllData();
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(function () {
      if (overlayEl && overlayEl.style.display !== 'none') fetchAllData();
    }, 20000);
  }

  function closeAllRounds() {
    if (overlayEl) {
      overlayEl.style.display = 'none';
    }
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    try {
      if (window.PumpBotBridge && window.PumpBotBridge.onAllRoundsVisibility) {
        window.PumpBotBridge.onAllRoundsVisibility(false);
      }
    } catch (_) {}
  }

  window.__pbOpenAllRounds = openAllRounds;
  window.__pbCloseAllRounds = closeAllRounds;

  // Inject "All Rounds" button right next to "My positions" and "Rounds statement"
  function injectAllRoundsButtons() {
    try {
      ensureStyles();
      // 1. Profile / Creator Hub button row (next to Rounds statement & My positions)
      var hubPos = document.querySelector('[data-testid="link-hub-positions"]');
      var hubStmt = document.querySelector('[data-testid="link-hub-statement"]');
      var hubParent = (hubPos && hubPos.parentElement) || (hubStmt && hubStmt.parentElement);
      if (hubParent && !hubParent.querySelector('#__pb_btn_hub_allrounds')) {
        var b1 = document.createElement('button');
        b1.id = '__pb_btn_hub_allrounds';
        b1.type = 'button';
        b1.className = 'pbar-nav-btn';
        b1.textContent = 'All Rounds (AVS)';
        b1.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); openAllRounds(); });
        hubParent.appendChild(b1);
      }

      // 2. Rounds Statement page (.st-links, next to Back to profile & My positions)
      var stLinks = document.querySelector('.st-links');
      if (stLinks && !stLinks.querySelector('#__pb_btn_st_allrounds')) {
        var b2 = document.createElement('button');
        b2.id = '__pb_btn_st_allrounds';
        b2.type = 'button';
        b2.className = 'pbar-nav-btn';
        b2.textContent = 'All Rounds (AVS)';
        b2.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); openAllRounds(); });
        stLinks.appendChild(b2);
      }

      // 3. My Positions page (.hero-r)
      var posPage = document.querySelector('[data-testid="page-positions"] .hero-r');
      if (posPage && !posPage.querySelector('#__pb_btn_pos_allrounds')) {
        var b3 = document.createElement('button');
        b3.id = '__pb_btn_pos_allrounds';
        b3.type = 'button';
        b3.className = 'pbar-nav-btn';
        b3.textContent = 'All Rounds (AVS)';
        b3.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); openAllRounds(); });
        posPage.appendChild(b3);
      }
    } catch (_) {}
  }

  injectAllRoundsButtons();
  setInterval(injectAllRoundsButtons, 1500);
  if (document.body) {
    new MutationObserver(injectAllRoundsButtons).observe(document.body, { childList: true, subtree: true });
  }
})();
