(function () {
  if (window.__pbAllRoundsSafePatch) return;
  window.__pbAllRoundsSafePatch = true;

  var statementCache = null;
  var lastError = null;
  var lastFetchAt = 0;
  var fetching = false;
  var allRoundsActive = false;

  function ensureCss() {
    if (document.getElementById('__pb_ar_safe_css')) return;
    var s = document.createElement('style');
    s.id = '__pb_ar_safe_css';
    s.textContent =
      '.pb-ar-card > :not(.pb-ar-slot) { display: none !important; }' +
      '.pb-ar-slot { display: contents; }' +
      '.pb-ar-pos { color: #22c55e !important; }' +
      '.pb-ar-neg { color: #ef4444 !important; }' +
      '.pb-phone-notif-box { margin-top: 10px; padding: 11px 12px; border-radius: 12px; border: 1px solid rgba(249,115,22,0.38); background: rgba(249,115,22,0.08); display: flex; align-items: center; justify-content: space-between; gap: 10px; direction: rtl; }' +
      '.pb-phone-notif-box b { display: block; font-size: 13px; color: #ffffff; margin-bottom: 2px; }' +
      '.pb-phone-notif-box small { display: block; font-size: 11.5px; color: #94a3b8; line-height: 1.35; }' +
      '.pb-phone-notif-btn { flex-shrink: 0; border-radius: 9px; padding: 6px 12px; font-size: 12px; font-weight: 700; cursor: pointer; border: 1px solid rgba(255,255,255,0.18); background: #262626; color: #e2e8f0; }' +
      '.pb-phone-notif-btn.on { background: #f97316; color: #0b0d12; border-color: #f97316; }' +
      '.pb-bell-phone-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(249,115,22,0.06); direction: rtl; font-size: 12.5px; color: #e2e8f0; }';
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

  function isPositionsPath() {
    try {
      return window.location.pathname === '/positions';
    } catch (_) {
      return false;
    }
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
          var resObj = r.result || null;
          return {
            account: String(r.account || '').toLowerCase(),
            status: String(r.status || 'trading').toLowerCase(),
            resultAvs: resObj ? parseWei(resObj.shares) : null
          };
        });
        lastError = null;
        lastFetchAt = Date.now();
        tick();
      })
      .catch(function (err) {
        fetching = false;
        lastError = (err && err.message) ? err.message : 'Error';
        lastFetchAt = Date.now();
        tick();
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

  // Excludes withdrawn/cancelled rounds completely from ALL totals and stats
  function computeStats(rows, accPrefix) {
    var filtered = accPrefix
      ? rows.filter(function (r) { return r.account.indexOf(accPrefix) === 0; })
      : rows;
    var rounds = 0, won = 0, lost = 0, even = 0, running = 0, realisedAvs = 0;

    for (var i = 0; i < filtered.length; i++) {
      var r = filtered[i];
      // Completely ignore rounds withdrawn or cancelled before trading
      if (r.status === 'withdrawn' || r.status === 'cancelled') {
        continue;
      }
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
    return {
      rounds: rounds,
      won: won,
      lost: lost,
      even: even,
      running: running,
      realisedAvs: realisedAvs
    };
  }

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
      // If user enabled phone notifications inside creator modal while "Off" is checked, switch to "On the site"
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

    // 1. Inside Creator Alerts modal (.cr-portal — right alongside On the site / On Telegram / Both / Off)
    var modal = document.querySelector('.cr-portal');
    if (modal) {
      var foot = modal.querySelector('.cr-modal-foot');
      var box = modal.querySelector('#__pb_modal_phone_notif');
      if (!box && foot && foot.parentElement) {
        box = document.createElement('div');
        box.id = '__pb_modal_phone_notif';
        box.className = 'pb-phone-notif-box';
        box.innerHTML =
          '<div><b>🔔 إشعارات الهاتف (تطبيق Pump Bot)</b><small>إشعار رسمي يظهر على هاتفك عند فتح جولة جديدة (طبيعي بدون تشغيل 24/7 في الرام)</small></div>' +
          '<button type="button" class="pb-phone-notif-btn"></button>';
        var btn = box.querySelector('button');
        btn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          togglePhoneNotif(!getPhoneNotifState(), modal);
        });
        foot.parentElement.insertBefore(box, foot);
      }
      if (box) {
        var b = box.querySelector('button');
        if (b) {
          b.textContent = enabled ? 'مفعّل ✓' : 'تفعيل';
          b.className = 'pb-phone-notif-btn' + (enabled ? ' on' : '');
        }
      }
    }

    // 2. Inside Bell Notifications dropdown ([data-testid="panel-notifications"])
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
    var hubPos = document.querySelector('[data-testid="link-hub-positions"]');
    var hubStmt = document.querySelector('[data-testid="link-hub-statement"]');
    var hubParent = (hubPos && hubPos.parentElement) || (hubStmt && hubStmt.parentElement);
    if (hubParent && !hubParent.querySelector('#__pb_nav_allrounds_hub')) {
      var btn = document.createElement('button');
      btn.id = '__pb_nav_allrounds_hub';
      btn.type = 'button';
      btn.className = (hubPos && hubPos.className) ? hubPos.className : 'ghost';
      btn.textContent = 'All Rounds';
      btn.addEventListener('click', function (e) {
        e.preventDefault();
        openAllRoundsViaSpa();
      });
      hubParent.appendChild(btn);
    }

    var stLinks = document.querySelector('.st-links');
    if (stLinks && !stLinks.querySelector('#__pb_nav_allrounds_st')) {
      var stBtn = document.createElement('button');
      stBtn.id = '__pb_nav_allrounds_st';
      stBtn.type = 'button';
      stBtn.className = 'st-ghost';
      stBtn.textContent = 'All Rounds';
      stBtn.addEventListener('click', function (e) {
        e.preventDefault();
        openAllRoundsViaSpa();
      });
      stLinks.appendChild(stBtn);
    }

    var posHero = document.querySelector('[data-testid="page-positions"] .hero');
    if (posHero) {
      var sw = posHero.querySelector('#__pb_mode_switch_btn');
      if (!sw) {
        sw = document.createElement('button');
        sw.id = '__pb_mode_switch_btn';
        sw.type = 'button';
        sw.style.cssText = 'margin-top:10px;display:inline-flex;align-items:center;gap:6px;background:rgba(249,115,22,0.12);color:#f97316;border:1px solid rgba(249,115,22,0.38);border-radius:10px;padding:6px 12px;font-size:12px;font-weight:700;cursor:pointer;';
        sw.addEventListener('click', function () {
          allRoundsActive = !allRoundsActive;
          if (allRoundsActive) fetchStatementIfNeeded(true);
          tick();
        });
        var firstCol = posHero.firstElementChild || posHero;
        firstCol.appendChild(sw);
      }
      var desiredLabel = allRoundsActive ? '← My Positions (7 days)' : 'All Rounds (كل الجولات · AVS)';
      if (sw.textContent !== desiredLabel) sw.textContent = desiredLabel;
    }
  }

  function tick() {
    try {
      ensureCss();
      checkQueryFlag();
      injectNavButtons();
      injectNotificationControls();

      var page = document.querySelector('[data-testid="page-positions"]');
      if (!page) return;
      var kpis = page.querySelectorAll('.kpis .kpi');
      if (!kpis || kpis.length < 4) return;

      if (!allRoundsActive) {
        clearCardPatch(kpis[2]);
        clearCardPatch(kpis[3]);
        return;
      }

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
        // Only show non-zero counts (no "0 even", no withdrawn rounds)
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
