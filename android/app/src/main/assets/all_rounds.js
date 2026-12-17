(function () {
  if (window.__pbAllRoundsNativePatch) return;
  window.__pbAllRoundsNativePatch = true;

  var statementCache = null;
  var lastFetchAt = 0;
  var fetching = false;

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

  function isAllRoundsMode() {
    try {
      var u = new URL(window.location.href);
      return u.pathname === '/positions' && u.searchParams.get('allrounds') === '1';
    } catch (_) {
      return false;
    }
  }

  function fetchStatementIfNeeded(force) {
    var now = Date.now();
    if (fetching) return;
    if (!force && statementCache && (now - lastFetchAt < 25000)) return;
    fetching = true;
    fetch('/avs/v2/pb2/statement', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (json) {
        fetching = false;
        if (!json || json.ok !== true || !Array.isArray(json.rows)) return;
        statementCache = json.rows.map(function (r) {
          var resObj = r.result || null;
          return {
            account: String(r.account || '').toLowerCase(),
            status: String(r.status || 'trading').toLowerCase(),
            resultAvs: resObj ? parseWei(resObj.shares) : null
          };
        });
        lastFetchAt = Date.now();
        applyAllRoundsPatch();
      })
      .catch(function () {
        fetching = false;
      });
  }

  // Detect if user filtered to a single smart account in My Positions account dropdown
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
    var rounds = filtered.length;
    var won = 0, lost = 0, even = 0, running = 0, withdrawn = 0, realisedAvs = 0;

    for (var i = 0; i < filtered.length; i++) {
      var r = filtered[i];
      if (r.status === 'trading' || r.status === 'funding' || r.status === 'settling') {
        running++;
        continue;
      }
      if (r.status === 'withdrawn' || r.status === 'cancelled') {
        withdrawn++;
      }
      if (r.resultAvs !== null) {
        realisedAvs += r.resultAvs;
        if (r.status !== 'withdrawn' && r.status !== 'cancelled') {
          if (r.resultAvs > 0.0049) won++;
          else if (r.resultAvs < -0.0049) lost++;
          else even++;
        }
      }
    }
    return {
      rounds: rounds,
      won: won,
      lost: lost,
      even: even,
      running: running,
      withdrawn: withdrawn,
      realisedAvs: realisedAvs
    };
  }

  function navigateToAllRounds(enable) {
    var target = enable ? '/positions?allrounds=1' : '/positions';
    if (window.location.pathname === '/positions') {
      try {
        window.history.pushState({}, '', target);
        window.dispatchEvent(new PopStateEvent('popstate'));
      } catch (_) {
        window.location.href = target;
      }
      if (!enable) {
        // Reload cleanly to restore original React text nodes if switching back to My Positions
        window.location.href = '/positions';
      } else {
        fetchStatementIfNeeded(true);
        applyAllRoundsPatch();
      }
    } else {
      window.location.href = target;
    }
  }

  function injectNavButtons() {
    try {
      // 1. Profile / Creator Hub: exact same .ghost button next to Rounds statement & My positions
      var hubPos = document.querySelector('[data-testid="link-hub-positions"]');
      var hubStmt = document.querySelector('[data-testid="link-hub-statement"]');
      var hubParent = (hubPos && hubPos.parentElement) || (hubStmt && hubStmt.parentElement);
      if (hubParent && !hubParent.querySelector('#__pb_nav_allrounds_hub')) {
        var btn = document.createElement('a');
        btn.id = '__pb_nav_allrounds_hub';
        btn.className = (hubPos && hubPos.className) ? hubPos.className : 'ghost';
        btn.href = '/positions?allrounds=1';
        btn.textContent = 'All Rounds';
        btn.addEventListener('click', function (e) {
          e.preventDefault();
          navigateToAllRounds(true);
        });
        hubParent.appendChild(btn);
      }

      // 2. Rounds Statement page (.st-links): exact same .st-ghost button next to Back to profile & My positions
      var stLinks = document.querySelector('.st-links');
      if (stLinks && !stLinks.querySelector('#__pb_nav_allrounds_st')) {
        var stBtn = document.createElement('a');
        stBtn.id = '__pb_nav_allrounds_st';
        stBtn.className = 'st-ghost';
        stBtn.href = '/positions?allrounds=1';
        stBtn.textContent = 'All Rounds';
        stBtn.addEventListener('click', function (e) {
          e.preventDefault();
          navigateToAllRounds(true);
        });
        stLinks.appendChild(stBtn);
      }

      // 3. Inside My Positions page: subtle native pill to switch between My Positions & All Rounds
      var posHero = document.querySelector('[data-testid="page-positions"] .hero');
      if (posHero && !posHero.querySelector('#__pb_mode_switch_btn')) {
        var sw = document.createElement('button');
        sw.id = '__pb_mode_switch_btn';
        sw.type = 'button';
        sw.style.cssText = 'margin-top:10px;display:inline-flex;align-items:center;gap:6px;background:rgba(249,115,22,0.12);color:#f97316;border:1px solid rgba(249,115,22,0.38);border-radius:10px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;';
        sw.addEventListener('click', function () {
          navigateToAllRounds(!isAllRoundsMode());
        });
        var firstCol = posHero.firstElementChild || posHero;
        firstCol.appendChild(sw);
      }
      var existingSw = document.querySelector('#__pb_mode_switch_btn');
      if (existingSw) {
        existingSw.textContent = isAllRoundsMode() ? '← My Positions (7 days)' : 'All Rounds (كل الجولات · AVS)';
      }
    } catch (_) {}
  }

  function applyAllRoundsPatch() {
    injectNavButtons();
    if (!isAllRoundsMode()) return;

    var page = document.querySelector('[data-testid="page-positions"]');
    if (!page) return;

    fetchStatementIfNeeded(false);

    // Update hero title in-place
    var kick = page.querySelector('.hero .kick');
    if (kick && kick.textContent !== 'All rounds') kick.textContent = 'All rounds';
    var h1 = page.querySelector('.hero h1');
    if (h1 && h1.textContent !== 'All Rounds') h1.textContent = 'All Rounds';

    var kpis = page.querySelectorAll('.kpis .kpi');
    if (!kpis || kpis.length < 4) return;

    // KPI 0 (IN POSITIONS) and KPI 1 (LIVE P/L) stay 100% untouched real My Positions cards!
    var cardRealised = kpis[2]; // Originally: REALISED · 7 DAYS
    var cardRounds = kpis[3];   // Originally: SMART ACCOUNTS

    var accPrefix = detectSelectedAccountPrefix();
    var stats = statementCache ? computeStats(statementCache, accPrefix) : null;

    // Patch Card 3 -> REALISED · ALL TIME (Pure AVS, no USD swap conversion)
    var rSpan = cardRealised.querySelector('span');
    var rBold = cardRealised.querySelector('b');
    var rSmalls = cardRealised.querySelectorAll('small');
    if (rSpan && rSpan.textContent !== 'REALISED · ALL TIME') {
      rSpan.textContent = 'REALISED · ALL TIME';
    }
    if (rBold) {
      if (stats) {
        var valText = fmtAvs(stats.realisedAvs, true);
        if (rBold.textContent !== valText) rBold.textContent = valText;
        rBold.style.color = stats.realisedAvs > 0.0049 ? '#22c55e' : (stats.realisedAvs < -0.0049 ? '#ef4444' : '#ffffff');
      } else {
        if (rBold.textContent !== '…') rBold.textContent = '…';
      }
    }
    if (rSmalls.length >= 2) {
      rSmalls[0].style.display = 'none';
      if (rSmalls[1].textContent !== 'all time · pure AVS · after fees') {
        rSmalls[1].textContent = 'all time · pure AVS · after fees';
      }
    } else if (rSmalls.length === 1) {
      rSmalls[0].textContent = 'all time · pure AVS · after fees';
    }

    // Patch Card 4 -> ROUNDS (same breakdown as Rounds Statement)
    var nSpan = cardRounds.querySelector('span');
    var nBold = cardRounds.querySelector('b');
    var nSmalls = cardRounds.querySelectorAll('small');
    if (nSpan && nSpan.textContent !== 'ROUNDS') {
      nSpan.textContent = 'ROUNDS';
    }
    if (nBold) {
      var countStr = stats ? String(stats.rounds) : '…';
      if (nBold.textContent !== countStr) nBold.textContent = countStr;
      nBold.style.color = '#ffffff';
    }
    var subStr = stats
      ? (stats.won + ' won · ' + stats.lost + ' lost · ' + stats.even + ' even · ' + stats.running + ' running' + (stats.withdrawn > 0 ? ' · ' + stats.withdrawn + ' wd' : ''))
      : 'loading rounds…';
    if (nSmalls.length >= 2) {
      nSmalls[0].style.display = 'none';
      if (nSmalls[1].textContent !== subStr) nSmalls[1].textContent = subStr;
    } else if (nSmalls.length === 1) {
      nSmalls[0].textContent = subStr;
    }
  }

  applyAllRoundsPatch();
  setInterval(applyAllRoundsPatch, 1000);
  if (document.body) {
    new MutationObserver(applyAllRoundsPatch).observe(document.body, { childList: true, subtree: true });
  }
})();
