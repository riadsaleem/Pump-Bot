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
