# Pump Bot — Android App (`bots.avsdex.com`)

تطبيق أندرويد مخصص لـ **Pump Bot** (`https://bots.avsdex.com/`) مبني بـ Kotlin + WebView خفيف، مع حفظ الحالة، وتشغيل فوري من الرام، وقائمة النقاط الثلاث (`⋮`) للتكبير والتصغير ووضع الكمبيوتر، وفحص التحديثات التلقائي عبر GitHub Releases.

## الميزات الرئيسية
- **أول فتح على `Funding Bots`** تلقائياً بحجم نص افتراضي **75%** وتكبير صفحة **90%**.
- **تجاوز تلقائي لصفحة الدخول** عبر النقر التلقائي على `Continue as explorer` عند ظهورها.
- **حفظ آخر صفحة وتبويب** حتى بعد إغلاق التطبيق نهائياً أو إعادة تشغيل الهاتف.
- **دورة حياة طبيعية بدون استهلاك رام في الخلفية:** يغلق التطبيق ويتحرر من الرام فور إزالته من التطبيقات الأخيرة، مع لقطة فورية (`snapshot`) وكاش لفتح سريع جداً.
- **قائمة النقاط الثلاث (`⋮`) القابلة للسحب**:
  - شريط **حجم النص** (50% – 150%، الافتراضي 75%) مع معاينة فورية.
  - شريط **تكبير/تصغير صفحة الويب** (50% – 150%، الافتراضي 90%) مع معاينة فورية.
  - زر **عرض ككمبيوتر (وضع سطح المكتب)** للتبديل الفوري بين عرض الهاتف وعرض سطح المكتب.
  - زر **فحص التحديثات** اليدوي، وتحديث الصفحة، وإعادة ضبط التكبير للافتراضي.
- **فحص التحديثات عبر GitHub Releases**:
  - يتصل بـ `https://api.github.com/repos/riadsaleem/Pump-Bot/releases/latest`.
  - فحص تلقائي مرة يومياً كحد أقصى + زر يدوي في القائمة.
  - مقارنة `SemVer` و`versionCode`، وتحميل يدعم الاستئناف (`Range`) مع النسبة المئوية والسرعة، وتثبيت عبر `FileProvider` + `REQUEST_INSTALL_PACKAGES` بموافقة المستخدم فقط.

## مفتاح التوقيع (Keystore)
- المسار المحلي داخل المشروع: `android/app/pumpbot.keystore`
- `alias`: `pumpbot`
- **مهم:** احتفظ بهذا الملف ولا تحذفه، واستخدمه نفسه في كل التحديثات القادمة حتى يقبل أندرويد التحديث فوق الإصدار المثبّت. (ومستبعد من `.gitignore` لحمايته عند رفع الكود لمستودع عام).

## طريقة البناء (Windows PowerShell)
```powershell
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
cd android
.\gradlew.bat assembleRelease --no-daemon
```
ملف الـ APK الموقّع يُنتَج في:
`android/app/build/outputs/apk/release/app-release.apk`

## طريقة نشر تحديث جديد على GitHub Releases
1. ارفع `versionCode` و`versionName` في `android/app/build.gradle.kts` (مثلاً `versionCode = 2`, `versionName = "1.0.1"`).
2. ابنِ الـ APK الموقّع بنفس المفتاح `pumpbot.keystore`.
3. أنشئ Release جديداً في `https://github.com/riadsaleem/Pump-Bot/releases` بوسم مثل `v1.0.1` واكتب في الوصف `versionCode: 2` ثم أرفق ملف `.apk`.

## v1.0.25 (local build, not yet published)

- Rounds count shows ONE number excluding withdrawn/cancelled trades
  (exited before start). Root cause of the old "8077" display: the
  Closed badge held its original count as a bare text node, which CSS
  cannot hide, so the filtered count appended inside the same badge
  rendered both numbers together. Now the original badge is hidden and
  a clone sibling shows the single filtered count.
- All Rounds / Results Round dashboard buttons inject instantly:
  all_rounds.js is injected onPageStarted as well as onPageFinished,
  and a MutationObserver inserts the buttons the moment the profile
  button container appears (900ms poll kept only as fallback).
- Dashboard order swapped only: [Rounds statement | All Rounds] /
  [My positions | Results Round] / [Creator Hub].
- Profit/loss freshness: statement cache TTL cut from 15s to 4s while
  relevant pages are visible, a fresh fetch is forced on entering
  Dashboard/My Positions/Rounds Statement/All Rounds/Results (SPA
  navigation included), and Results refresh runs every 5s, so a newly
  closed round is reflected promptly without a page reload.

## v1.0.26 (local build, not yet published)

- Creator Alerts is now ONE integral radio group of 6 options
  (On the site | On Telegram | Both | On Phone (Pump Bot app) |
  All channels | Off) with exactly one selected at all times.
  Phone/All are real `input[type=radio][name=cr-alerts]` options in
  the same list with the same label structure as the native options,
  replacing the old checkbox + native-click + CSS dot-suppression
  hack that showed two orange dots at once.
- Save mapping (committed only on Save; Cancel/X/backdrop commits
  nothing): site/telegram/both -> native as-is, phone off;
  phone -> native off, phone on (true phone-only, no site banner);
  all -> native both, phone on; off -> native off, phone off.
  Legacy phone-only state (native site + phone on + phoneOnly flag)
  migrates to the single Phone selection on open.

## v1.0.27 (local build, not yet published)

- Results Round single account now shows Start/End balances on every
  period card (day/week/month), same as All accounts. Root cause: the
  selected account's balance field in `/avs/v2/pbswap/me` was not parsed
  (name/address were known, balance missing), and account switching never
  refetched. Parsing is now defensive (address/balance field variants,
  nested balance objects), balances refetch on Results open, account
  switch, dropdown open, and pull-to-refresh, a partial per-account sum
  no longer shrinks the all-accounts total, and fallbacks recover a
  missing balance: My Positions Smart Accounts KPI capture for the
  selected account, then total-minus-known derivation when exactly one
  account is missing and the total is fresh.
- The green LIVE pill beside the account picker is replaced by a
  Balance box: current balance (available + in-position) in AVS with
  its USD value underneath, for All accounts or the selected account.
  The AVS/USD price is captured from pbswap/statement USD fields or
  My Positions KPI $/AVS pairs and persisted; `$—` is shown until a
  real price has been seen (never invented).
- Update alert promptness: auto-check on every cold start and on resume
  when the last auto-check was over 30 minutes ago (was 24h). Dismissing
  a version with «لاحقاً» hides that same version for the rest of the
  day; a newer version alerts immediately. Manual check always shows
  the result; download stays browser-only via GitHub Releases.
