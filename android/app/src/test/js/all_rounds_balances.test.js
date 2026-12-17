// Regression tests for v1.0.27 fixes. Run: node all_rounds_balances.test.js
// 1) Single-account Start/End balances (direct + derivation fallback).
// 2) Balance box replacing LIVE — AVS only since v1.0.28 (dollar line
//    removed entirely at the user's request).
// 3) Update-alert promptness logic present in AppUpdater.kt.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../main/assets/all_rounds.js'), 'utf8');
const updaterSrc = fs.readFileSync(
  path.join(__dirname, '../../main/java/com/riyad/pumpbot/AppUpdater.kt'), 'utf8');
const prefsSrc = fs.readFileSync(
  path.join(__dirname, '../../main/java/com/riyad/pumpbot/AppPrefs.kt'), 'utf8');
let fails = 0;
function check(name, cond) { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); if (!cond) fails++; }
function near(a, b) { return a !== null && a !== undefined && Math.abs(a - b) < 0.005; }

function extract(name) {
  const m = src.match(new RegExp('function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}\\n'));
  check(name + ' found', !!m);
  return eval('(' + m[0].replace('function ' + name, 'function') + ')');
}
const fmtAvs = extract('fmtAvs');
const escHtml = extract('escHtml');
const fmtUsd = extract('fmtUsd');
const saneAvsPrice = extract('saneAvsPrice');
const pickPriceField = extract('pickPriceField');
const pickUsdField = extract('pickUsdField');
const pickBalanceRaw = extract('pickBalanceRaw');
const pickAccountAddress = extract('pickAccountAddress');
const pbResolveBalance = extract('pbResolveBalance');
const pbInPositionAvs = extract('pbInPositionAvs');
// pbBalanceBoxHtml closes over fmtAvs/escHtml from module scope.
const pbBalanceBoxHtml = eval(
  '(function (fmtAvs, escHtml) { return ' +
  src.match(/function pbBalanceBoxHtml\([^)]*\) \{[\s\S]*?\n  \}\n/)[0]
    .replace('function pbBalanceBoxHtml', 'function') + '; })')(fmtAvs, escHtml);
check('pbBalanceBoxHtml found', typeof pbBalanceBoxHtml === 'function');

// ---- Period groups with a stubbed resolveSelectedBalance over test state ----
const pad2 = (n) => (n < 10 ? ('0' + n) : String(n)); // one-liner in source
const toMs = (ts) => (!ts || !isFinite(ts) ? 0 : (ts > 1e12 ? ts : ts * 1000));
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const getPeriodKeyAndLabel = eval(
  '(function (EN_MONTHS, pad2) { return ' +
  src.match(/function getPeriodKeyAndLabel\([^)]*\) \{[\s\S]*?\n  \}\n/)[0]
    .replace('function getPeriodKeyAndLabel', 'function') + '; })')(EN_MONTHS, pad2);

let testState = null;
function buildGroups(rows, mode, selectedAcc) {
  const resolveSelectedBalance = (acc) => pbResolveBalance(
    acc, testState.total, testState.balances, testState.accounts, testState.fresh);
  const buildPeriodGroups = eval(
    '(function (getPeriodKeyAndLabel, toMs, resolveSelectedBalance) { return ' +
    src.match(/function buildPeriodGroups\([^)]*\) \{[\s\S]*?\n  \}\n/)[0]
      .replace('function buildPeriodGroups', 'function') + '; })')(
    getPeriodKeyAndLabel, toMs, resolveSelectedBalance);
  return buildPeriodGroups(rows, mode, selectedAcc);
}
function closedRow(account, y, mo, d, resultAvs) {
  return { account, status: 'closed', joinedAt: 0, closedAt: new Date(y, mo, d, 12).getTime(), fundedAvs: 100, resultAvs };
}
const RIYAD = '0xc9c5000000000000000000000000000000001807';

// All accounts: Riyad's screenshot numbers (Dec 17 +1.47, 1,424.77 -> 1,426.24).
testState = { total: 1426.24, balances: {}, accounts: [RIYAD], fresh: true };
let groups = buildGroups([
  closedRow(RIYAD, 2026, 11, 17, 1.47),
  closedRow(RIYAD, 2026, 11, 16, -9.57),
], 'day', 'all');
check('All Dec17 end 1426.24', near(groups[0].endBal, 1426.24));
check('All Dec17 start 1424.77', near(groups[0].startBal, 1424.77));
check('All Dec16 end chains to 1424.77', near(groups[1].endBal, 1424.77));
check('All Dec16 start 1434.34', near(groups[1].startBal, 1434.34));

// Single account with direct balance + in-position funded (screenshot 1:
// +0.72 Dec 17, -9.68 Dec 16, balance rows were missing before the fix).
testState = { total: 1426.24, balances: { [RIYAD]: 500 }, accounts: [RIYAD], fresh: true };
groups = buildGroups([
  closedRow(RIYAD, 2026, 11, 17, 0.72),
  closedRow(RIYAD, 2026, 11, 16, -9.68),
  { account: RIYAD, status: 'trading', joinedAt: 0, closedAt: null, fundedAvs: 400, resultAvs: null },
  closedRow('0xother', 2026, 11, 17, 99),
], 'day', RIYAD);
check('Single Dec17 end = 500 available + 400 in position', near(groups[0].endBal, 900));
check('Single Dec17 start = end - 0.72', near(groups[0].startBal, 899.28));
check('Single Dec16 end chains', near(groups[1].endBal, 899.28));
check('Single Dec16 start = end + 9.68', near(groups[1].startBal, 908.96));

// Missing-balance derivation fallback: exactly one missing + fresh total.
const others = { '0xaaa': 1000, '0xbbb': 226.24 };
check('Derivation: 1426.24 - 1226.24 = 200 for the one missing account',
  near(pbResolveBalance(RIYAD, 1426.24, others, [RIYAD, '0xaaa', '0xbbb'], true), 200));
check('Derivation blocked when total not fresh',
  pbResolveBalance(RIYAD, 1426.24, others, [RIYAD, '0xaaa', '0xbbb'], false) === null);
check('Derivation blocked when two accounts missing',
  pbResolveBalance(RIYAD, 1426.24, { '0xaaa': 1000 }, [RIYAD, '0xaaa', '0xbbb'], true) === null);
check('Direct balance wins over derivation',
  near(pbResolveBalance(RIYAD, 1426.24, { [RIYAD]: 500, ...others }, [RIYAD, '0xaaa', '0xbbb'], true), 500));

// Defensive pbswap parsing variants.
check('pickBalanceRaw availableShares', pickBalanceRaw({ availableShares: '123' }) === '123');
check('pickBalanceRaw nested balance.shares', pickBalanceRaw({ balance: { shares: '5' } }) === '5');
check('pickBalanceRaw avsBalance number', pickBalanceRaw({ avsBalance: 7 }) === 7);
check('pickBalanceRaw empty -> null', pickBalanceRaw({}) === null);
check('pickAccountAddress smartAccount variant',
  pickAccountAddress({ smartAccount: '0xABCDEF1234567890' }) === '0xabcdef1234567890');
check('pickAccountAddress numeric id rejected', pickAccountAddress({ id: 42 }) === '');
check('pickPriceField usdPrice', near(pickPriceField({ usdPrice: 0.25 }), 0.25));
check('pickPriceField wei-scaled price', near(pickPriceField({ price: '250000000000000000' }), 0.25));
check('pickUsdField usdValue', near(pickUsdField({ usdValue: '12.5' }), 12.5));

// Balance box content: All vs single, AVS only (v1.0.28: no dollar
// line at all), placeholder, no LIVE.
let box = pbBalanceBoxHtml(1426.24);
check('Box All shows 1,426.24 AVS', box.includes('1,426.24 AVS'));
check('Box All has NO dollar sign', !box.includes('$'));
box = pbBalanceBoxHtml(200);
check('Box single shows 200.00 AVS, no $', box.includes('200.00 AVS') && !box.includes('$'));
box = pbBalanceBoxHtml(null);
check('Box no-balance placeholder — AVS, no $', box.includes('— AVS') && !box.includes('$'));
check('Dollar placeholder $— gone from source', !src.includes('$—'));
check('USD box CSS gone', !src.includes('pbrr-bal-box-usd'));
check('LIVE pill removed from Results header', !src.includes('>LIVE<') && !src.includes('class="live"'));
check('Balance box wired into account row', src.includes('pbBalanceBoxHtml(selCurrentBal)'));
check('In-position sum scoped to selected account',
  near(pbInPositionAvs([
    { account: RIYAD, status: 'trading', fundedAvs: 400 },
    { account: '0xother', status: 'funding', fundedAvs: 50 },
    { account: RIYAD, status: 'closed', fundedAvs: 10 },
  ], RIYAD), 400));

// Refetch triggers: open, account switch, dropdown, pull-refresh all force.
check('Balances refetch forced on open/switch/dropdown/pull',
  (src.match(/fetchAvailableAvsFromApi\(true\)/g) || []).length >= 4);
check('Partial pbswap sum does not shrink total', src.includes('missingCount === 0'));
check('Price capture retained internally (not rendered)', src.includes('__pb_avs_usd_price'));

// Update-alert promptness (Kotlin source checks; logic is pure + mirrored).
check('Auto-check interval is 30 minutes', updaterSrc.includes('30L * 60 * 1000L'));
check('24h throttle gone', !updaterSrc.includes('24L * 60 * 60'));
check('Cold-start check bypasses throttle', updaterSrc.includes('coldStartChecked'));
check('Dismissal logic present', updaterSrc.includes('shouldShowUpdate') && updaterSrc.includes('setDismissedUpdate'));
check('Dismissed version persisted in prefs',
  prefsSrc.includes('dismissed_update_version') && prefsSrc.includes('getDismissedUpdateVersion'));
check('Browser-only download kept', updaterSrc.includes('Intent.ACTION_VIEW'));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
