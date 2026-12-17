// Regression tests for v1.0.25 fixes. Run: node all_rounds_count.test.js
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../main/assets/all_rounds.js'), 'utf8');
let fails = 0;
function check(name, cond) { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); if (!cond) fails++; }

// Extract and eval the pure computeStats function from the shipped file.
const m = src.match(/function computeStats\(rows, accPrefix\) \{[\s\S]*?\n  \}\n/);
check('computeStats found', !!m);
const computeStats = eval('(' + m[0].replace('function computeStats', 'function') + ')');

// 80 total incl. 3 withdrawn/cancelled -> 77; +1 new closed win -> 78.
function row(status, resultAvs) { return { account: '0xabc', status, resultAvs, fundedAvs: 100 }; }
const rows = [];
for (let i = 0; i < 40; i++) rows.push(row('closed', 1));
for (let i = 0; i < 35; i++) rows.push(row('closed', -2));
for (let i = 0; i < 2; i++) rows.push(row('closed', 0));
rows.push(row('withdrawn', null), row('withdrawn', null), row('cancelled', null));
let st = computeStats(rows, null);
check('count excludes withdrawn/cancelled: 80 total -> 77', st.rounds === 77);
check('closed count single number 77', st.won + st.lost + st.even === 77);
rows.push(row('closed', 4));
st = computeStats(rows, null);
check('after new round count is 78', st.rounds === 78);
check('win of 4 AVS reflected in realised', Math.abs(st.realisedAvs - (40 - 70 + 4)) < 1e-9);

// Double-number root cause must be gone: no appending count inside original badge.
check('no appendChild(numEl) inside original badge', !src.includes('badge.appendChild(numEl)'));
check('original badge hidden, clone sibling inserted',
  src.includes('pb-ar-closed-orig') && src.includes('badge.parentElement.insertBefore(numEl, badge.nextSibling)'));

// Button order: All Rounds after Rounds statement, Results after My positions.
check('All Rounds placed after Rounds statement', src.includes('placeAfter(allBtn, hubStmt)'));
check('Results Round placed after My positions', src.includes('placeAfter(resBtn, hubPos)'));

// Instant injection + freshness.
check('MutationObserver armed', src.includes('new MutationObserver'));
check('statement cache TTL shortened to 4s', src.includes('now - lastFetchAt < 4000'));
check('no 15s statement cache', !src.includes('now - lastFetchAt < 15000'));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
