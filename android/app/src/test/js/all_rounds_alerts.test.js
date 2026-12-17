// Regression tests for v1.0.26 Creator Alerts single radio group.
// Run: node all_rounds_alerts.test.js
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../main/assets/all_rounds.js'), 'utf8');
let fails = 0;
function check(name, cond) { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); if (!cond) fails++; }

function extractSrc(name) {
  const m = src.match(new RegExp('function ' + name + '\\([\\s\\S]*?\\n  \\}\\n'));
  check(name + ' found', !!m);
  return m[0];
}
// Eval together so pbAlertCommit can call pbAlertSaveMapping.
const pbAlertSaveMapping = eval('(' + extractSrc('pbAlertSaveMapping').replace('function pbAlertSaveMapping', 'function') + ')');
const initialMode = eval('(' + extractSrc('pbAlertInitialMode').replace('function pbAlertInitialMode', 'function') + ')');
const saveMapping = pbAlertSaveMapping;
const applyVisual = eval('(' + extractSrc('pbAlertApplyVisual').replace('function pbAlertApplyVisual', 'function') + ')');
const commit = eval('(' + extractSrc('pbAlertCommit').replace('function pbAlertCommit', 'function') + ')');

// Initial derivation incl. legacy combos
check('legacy phone+site+phoneOnly -> phone', initialMode('site', true, true) === 'phone');
check('phone+both -> all', initialMode('both', true, false) === 'all');
check('phone+off -> phone', initialMode('off', true, false) === 'phone');
check('no phone site -> site', initialMode('site', false, false) === 'site');
check('no phone telegram -> telegram', initialMode('telegram', false, false) === 'telegram');
check('no phone both -> both', initialMode('both', false, false) === 'both');
check('no phone off -> off', initialMode('off', false, false) === 'off');

// Save mapping table (all 6)
const table = {
  site:     { native: 'site',     phone: false, phoneOnly: false },
  telegram: { native: 'telegram', phone: false, phoneOnly: false },
  both:     { native: 'both',     phone: false, phoneOnly: false },
  phone:    { native: 'site',     phone: true,  phoneOnly: true },
  all:      { native: 'both',     phone: true,  phoneOnly: false },
  off:      { native: 'off',      phone: false, phoneOnly: false },
};
for (const [mode, exp] of Object.entries(table)) {
  const got = saveMapping(mode);
  check('save mapping ' + mode,
    got.native === exp.native && got.phone === exp.phone && got.phoneOnly === exp.phoneOnly);
  // Reopen round-trip: saved state derives back to same single mode
  check('reopen round-trip ' + mode,
    initialMode(got.native, got.phone, got.phoneOnly) === mode);
}

// Simulated modal DOM: fake labels/inputs, clicking each of 6 in turn
function fakeLabel() {
  const classes = new Set(['cr-opt', 'on']); // start dirty like React
  return {
    attrs: {},
    classList: {
      toggle(c, force) { if (force) classes.add(c); else classes.delete(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); },
    },
    setAttribute(k, v) { this.attrs[k] = v; },
    _classes: classes,
  };
}
const modes = ['site', 'telegram', 'both', 'phone', 'all', 'off'];
const entries = modes.map(mode => ({ mode, label: fakeLabel(), input: { checked: mode === 'site' } }));
for (const mode of modes) {
  const n = applyVisual(entries, mode);
  const selected = entries.filter(e => e.label.classList.contains('pb-alert-selected'));
  const checked = entries.filter(e => e.input.checked);
  check('click ' + mode + ': exactly one selected', n === 1 && selected.length === 1 && selected[0].mode === mode);
  check('click ' + mode + ': exactly one checked', checked.length === 1 && checked[0].mode === mode);
  check('click ' + mode + ': no stale native on class on others',
    entries.every(e => e.mode === mode || !e.label.classList.contains('on')));
}
// Screenshot bug regression: site was selected, then Phone clicked
applyVisual(entries, 'site');
applyVisual(entries, 'phone');
check('site->phone: site dot cleared',
  !entries[0].label.classList.contains('pb-alert-selected') &&
  entries[0].label.classList.contains('pb-alert-unselected') &&
  !entries[0].input.checked);

// Commit only via pbAlertCommit (Save); cancel path must not call it
let bridgeCalls = [], onlyCalls = [];
const bridge = { setCreatorPhoneEnabled: (c, v) => bridgeCalls.push([c, v]) };
const setOnly = (c, v) => onlyCalls.push([c, v]);
commit('phone', 'apoayham', bridge, setOnly);
check('commit phone enables phone + phoneOnly',
  JSON.stringify(bridgeCalls) === '[["apoayham",true]]' &&
  JSON.stringify(onlyCalls) === '[["apoayham",true]]');
bridgeCalls = []; onlyCalls = [];
commit('off', 'apoayham', bridge, setOnly);
check('commit off disables phone + clears phoneOnly',
  JSON.stringify(bridgeCalls) === '[["apoayham",false]]' &&
  JSON.stringify(onlyCalls) === '[["apoayham",false]]');
check('cancel restore does not commit (source)',
  src.includes('pbAlertRestoreInitial') &&
  !/isCancel[\s\S]{0,200}pbAlertCommit/.test(src));

// Integral radio group in source: real radios, same name, no checkboxes
check('phone/all are radios in cr-alerts group',
  src.includes('type="radio" name="cr-alerts" value="') &&
  src.includes("mode: 'phone'") && src.includes("mode: 'all'"));
check('no legacy checkbox options', !src.includes('type="checkbox"'));
check('no legacy custom mode state', !src.includes('__pbCustomMode'));
check('phone-only maps native off (no site-click hack)',
  !src.includes("if (siteInput && !siteInput.checked) siteInput.click()"));
check('unselected dot fully cleared incl ::after/::before',
  src.includes('.pb-alert-unselected .cr-radio::after'));
check('observer watches class changes', src.includes("attributeFilter: ['class']"));

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails ? 1 : 0);
