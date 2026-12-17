// Regression tests for v1.0.28 fixes. Run: node all_rounds_walker.test.js
// User report: single account «رياض» showed "— AVS" + "$—" and no
// Start/End rows; dollar line removed entirely, AVS only. Root cause:
// no per-account balance was ever captured (pbswap/me shape unmatched).
// Fix under test: generic deep-walk balance parser + same-origin /avs/
// interception + DOM scope hardening, feeding the existing Start/End
// chaining and AVS-only balance box.
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../main/assets/all_rounds.js'), 'utf8');
let fails = 0;
function check(name, cond) { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); if (!cond) fails++; }
function near(a, b) { return a !== null && a !== undefined && Math.abs(a - b) < 0.005; }

function extract(name) {
  const m = src.match(new RegExp('function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}\\n'));
  check(name + ' found', !!m);
  return m[0];
}
const fmtAvs = eval('(' + extract('fmtAvs').replace('function fmtAvs', 'function') + ')');
const escHtml = eval('(' + extract('escHtml').replace('function escHtml', 'function') + ')');
const pbBalanceValue = eval('(' + extract('pbBalanceValue').replace('function pbBalanceValue', 'function') + ')');
const pbWalkBalances = eval(
  '(function (pbBalanceValue) { return ' +
  extract('pbWalkBalances').replace('function pbWalkBalances', 'function') + '; })')(pbBalanceValue);
const pbResolveBalance = eval('(' + extract('pbResolveBalance').replace('function pbResolveBalance', 'function') + ')');
const pbBalanceBoxHtml = eval(
  '(function (fmtAvs, escHtml) { return ' +
  extract('pbBalanceBoxHtml').replace('function pbBalanceBoxHtml', 'function') + '; })')(fmtAvs, escHtml);

const RIYAD = '0xc9c5000000000000000000000000000000001807';
const OTHER = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

// ---- pbBalanceValue: wei / decimal / garbage ----
check('wei string -> AVS', near(pbBalanceValue('612340000000000000000'), 612.34));
check('decimal string as-is', near(pbBalanceValue('612.34'), 612.34));
check('plain integer string as-is', near(pbBalanceValue('500'), 500));
check('number as-is', near(pbBalanceValue(1426.24), 1426.24));
check('wei number scaled', near(pbBalanceValue(612340000000000000000), 612.34));
check('negative rejected', pbBalanceValue(-5) === null && pbBalanceValue('-5') === null);
check('garbage rejected', pbBalanceValue('abc') === null && pbBalanceValue('') === null &&
  pbBalanceValue(null) === null && pbBalanceValue({}) === null && pbBalanceValue(true) === null);
check('absurd magnitude rejected', pbBalanceValue(1e30) === null && pbBalanceValue('99999999999') === null);
check('zero accepted (empty account)', pbBalanceValue(0) === 0);

// ---- Walker shape variants ----
let w = pbWalkBalances({ accounts: [{ address: RIYAD, name: 'رياض', balances: { AVS: '612.34' } }] });
check('balances:{AVS} captured', near(w.balances[RIYAD], 612.34));
check('name captured beside address', w.names[RIYAD] === 'رياض');
check('accounts container is trusted', w.trusted[RIYAD] === true);

w = pbWalkBalances({ smartAccounts: [{ smartAccount: RIYAD, assets: [
  { symbol: 'USDT', amount: '99' }, { symbol: 'AVS', amount: '612.34' }] }] });
check('assets array picks AVS only', near(w.balances[RIYAD], 612.34));

w = pbWalkBalances({ data: { [RIYAD]: '612.34', [OTHER]: { name: 'x', availableAvs: 813.90 } } });
check('address->balance map (scalar)', near(w.balances[RIYAD], 612.34));
check('address->object map', near(w.balances[OTHER], 813.90) && w.names[OTHER] === 'x');

w = pbWalkBalances({ user: { account: { address: RIYAD, balance: { shares: '612340000000000000000' } } } });
check('nested account object + balance.shares wei', near(w.balances[RIYAD], 612.34));

w = pbWalkBalances({ accounts: [{ address: RIYAD, vaultShares: '612340000000000000000' },
  { address: OTHER, equity: 813.90 }] });
check('expanded field vaultShares (wei)', near(w.balances[RIYAD], 612.34));
check('generic equity inside accounts container', near(w.balances[OTHER], 813.90));

w = pbWalkBalances({ wallets: [{ walletAddress: RIYAD, smartAccountBalance: 612.34 }] });
check('walletAddress + smartAccountBalance', near(w.balances[RIYAD], 612.34));

// Statement rows must NEVER become balances (funded/result shares).
w = pbWalkBalances({ ok: true, rows: [
  { account: RIYAD, status: 'closed', joinedAt: 1, closedAt: 2,
    funded: { shares: '400000000000000000000' }, result: { shares: '720000000000000000' } },
  { account: RIYAD, status: 'trading', joinedAt: 3, funded: { shares: '100000000000000000000' } },
] });
check('statement round rows yield no balance', w.balances[RIYAD] === undefined);

// Generic amount outside account context is not a balance; price neither.
w = pbWalkBalances({ tx: { address: RIYAD, amount: 50 }, price: { address: OTHER, price: 0.25 } });
check('tx amount without account context rejected', w.balances[RIYAD] === undefined);
check('price field is not a balance', w.balances[OTHER] === undefined);

// Garbage values beside an address are rejected, good sibling wins.
w = pbWalkBalances({ accounts: [{ address: RIYAD, avsBalance: -3, availableAvs: '612.34' }] });
check('negative field skipped, valid field kept', near(w.balances[RIYAD], 612.34));
w = pbWalkBalances({ accounts: [{ address: RIYAD, availableAvs: 'not-a-number' }] });
check('non-numeric balance rejected', w.balances[RIYAD] === undefined);

// Explicit total field captured; per-account totalAvs is not the total.
w = pbWalkBalances({ totalAvailableAvs: '1426.24', accounts: [{ address: RIYAD, totalAvs: 612.34 }] });
check('explicit total captured', near(w.total, 1426.24));
check('account totalAvs stays per-account', near(w.balances[RIYAD], 612.34));

// Strong field beats generic regardless of order.
w = pbWalkBalances({ accounts: [{ address: RIYAD, amount: 10, availableAvs: 612.34 }] });
check('strong field wins over generic amount', near(w.balances[RIYAD], 612.34));

// ---- Single-account Start/End from a walker-captured balance ----
// Screenshot P/L (single «رياض»): Dec 17 +0.72, Dec 16 -9.68,
// Dec 14 -8.33. Fixture balance 612.34 available, nothing in position.
const pad2 = (n) => (n < 10 ? ('0' + n) : String(n));
const toMs = (ts) => (!ts || !isFinite(ts) ? 0 : (ts > 1e12 ? ts : ts * 1000));
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const getPeriodKeyAndLabel = eval(
  '(function (EN_MONTHS, pad2) { return ' +
  extract('getPeriodKeyAndLabel').replace('function getPeriodKeyAndLabel', 'function') + '; })')(EN_MONTHS, pad2);
function buildGroups(rows, mode, selectedAcc, total, balances, accounts) {
  const resolveSelectedBalance = (acc) =>
    pbResolveBalance(acc, total, balances, accounts, true);
  const buildPeriodGroups = eval(
    '(function (getPeriodKeyAndLabel, toMs, resolveSelectedBalance) { return ' +
    extract('buildPeriodGroups').replace('function buildPeriodGroups', 'function') + '; })')(
    getPeriodKeyAndLabel, toMs, resolveSelectedBalance);
  return buildPeriodGroups(rows, mode, selectedAcc);
}
function closedRow(account, y, mo, d, resultAvs) {
  return { account, status: 'closed', joinedAt: 0, closedAt: new Date(y, mo, d, 12).getTime(), fundedAvs: 100, resultAvs };
}
const walked = pbWalkBalances({ accounts: [
  { address: RIYAD, name: 'رياض', balances: { AVS: '612.34' } },
  { address: OTHER, availableAvs: 813.90 }] });
const rows = [
  closedRow(RIYAD, 2026, 11, 17, 0.72),
  closedRow(RIYAD, 2026, 11, 16, -9.68),
  closedRow(RIYAD, 2026, 11, 14, -8.33),
  closedRow(OTHER, 2026, 11, 17, 0.75),
];
let g = buildGroups(rows, 'day', RIYAD, 1426.24, walked.balances, [RIYAD, OTHER]);
check('Single Dec17 end = walker balance 612.34', near(g[0].endBal, 612.34));
check('Single Dec17 start = 612.34 - 0.72', near(g[0].startBal, 611.62));
check('Single Dec16 end chains 611.62', near(g[1].endBal, 611.62));
check('Single Dec16 start = 611.62 + 9.68', near(g[1].startBal, 621.30));
check('Single Dec14 start = 621.30 + 8.33', near(g[2].startBal, 629.63));
check('Single weekly Start/End present',
  (() => { const wk = buildGroups(rows, 'week', RIYAD, 1426.24, walked.balances, [RIYAD, OTHER]);
    return wk.length > 0 && wk[0].startBal !== null && wk[0].endBal !== null; })());
check('Single monthly Start/End present',
  (() => { const mo = buildGroups(rows, 'month', RIYAD, 1426.24, walked.balances, [RIYAD, OTHER]);
    return mo.length > 0 && near(mo[0].endBal, 612.34) &&
      near(mo[0].startBal, 612.34 - (0.72 - 9.68 - 8.33)); })());

// All accounts unchanged (screenshot: Dec 17 +1.47, 1,424.77 -> 1,426.24).
g = buildGroups(rows, 'day', 'all', 1426.24, walked.balances, [RIYAD, OTHER]);
check('All Dec17 end 1426.24 unchanged', near(g[0].endBal, 1426.24));
check('All Dec17 start 1424.77 unchanged', near(g[0].startBal, 1424.77));

// ---- Balance box: AVS only, no dollar anywhere ----
let box = pbBalanceBoxHtml(walked.balances[RIYAD]);
check('Box single shows real AVS number', box.includes('612.34 AVS'));
check('Box contains NO $', !box.includes('$'));
check('Box placeholder has NO $', !pbBalanceBoxHtml(null).includes('$'));
check('No $— placeholder in source', !src.includes('$—'));
check('No USD box class in source', !src.includes('pbrr-bal-box-usd'));

// ---- Interceptor + wiring source guards ----
const hook = src.slice(src.indexOf('function installNetworkInterceptor'),
  src.indexOf('function fmtUsd'));
check('Interceptor installed', hook.length > 0 && src.includes('installNetworkInterceptor();'));
check('Double-wrap guard', hook.includes('__pbNetHooked') && hook.includes('__pbWrapped'));
check('Fetch clone-parsed, original returned', hook.includes('.clone()') && hook.includes('return p;'));
check('XHR wrapped', hook.includes('XMLHttpRequest') && hook.includes('origSend.apply'));
check('/avs/ same-origin path filter', src.includes("u.pathname.indexOf('/avs/')") &&
  src.includes('u.origin === window.location.origin'));
check('Interceptor never touches headers/cookies/tokens',
  !/cookie|authorization|headers/i.test(hook));
check('Interceptor errors swallowed', (hook.match(/catch \(_\) \{\}/g) || []).length >= 4);
check('Walker applied to pbswap + statement fetches',
  (src.match(/applyWalkedBalances\(pbWalkBalances\(json\), true\)/g) || []).length >= 2);
check('Interception merge is unknown-safe (acceptUnknown=false)',
  (src.match(/applyWalkedBalances\(pbWalkBalances\(j\), false\)/g) || []).length >= 2);
check('Partial sum never shrinks total (walkComplete gate)',
  src.includes('walkComplete') && src.includes('missingCount === 0'));
check('Balances persisted to existing keys',
  src.includes('__pb_last_acc_bals') && src.includes('__pb_last_acc_names') &&
  src.includes('__pb_last_avail_avs') && src.includes('__pb_prefix_bals'));

// ---- DOM scope hardening guards ----
check('Total only when All accounts explicit',
  src.includes("if (!prefix && /all accounts/i.test(heroTxt))"));
check('Name-based single-account detection',
  src.includes('txt.indexOf(nm)') && src.includes('hits.length === 1'));
check('Picker scrape throttled + container-scoped',
  src.includes('scrapeAccountPickerBalances') && src.includes('lastPickerScrapeAt') &&
  src.includes('[role="listbox"]'));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
