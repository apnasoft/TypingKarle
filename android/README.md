# TypingKarle Android app

A lightweight WebView app around the same web build that ships to `https://typingkarle.vercel.app`.
No Gradle is required: `scripts/build-android.mjs` compiles the Java source with `javac`, dexes it
with `d8`, packages resources/assets with `aapt2`, aligns with `zipalign` and signs with
`apksigner` using the Android SDK build-tools + a JDK.

## Build

Requirements: JDK 17+ (`JAVA_HOME` or auto-detected) and Android SDK build-tools + a platform
(`ANDROID_HOME`, or the default `%LOCALAPPDATA%\Android\Sdk`).

```powershell
npm install
npm run build:android      # builds dist/ (renderer) and packages release/TypingKarle-Android-<version>.apk
# or, if dist/ is already built:
npm run android:apk
```

On the first build a local signing key is generated in `android/keystore/` (gitignored) together
with `keystore.properties`. Keep that folder safe: Android only installs updates signed with the
same key. To sign with your own key instead, set `ANDROID_KEYSTORE`, `ANDROID_KEYSTORE_PASS`,
`ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASS` (or pass `--keystore`, `--keystore-pass`, `--key-alias`,
`--key-pass`).

Install on a device/emulator:

```powershell
adb install -r release\TypingKarle-Android-1.9.43.apk
```

## How it works

- `dist/` is copied into the APK at `assets/www/` during the build (not committed).
- `MainActivity` loads `https://typingkarle.vercel.app/index.html` and serves every bundled file
  from `assets/www/` through `shouldInterceptRequest`. The app shell, lessons, passages, fonts and
  sounds therefore start instantly and work offline, while keeping the real production origin so
  Supabase sessions, redirect URLs and `localStorage` behave exactly like on the web.
- Requests that are not in the APK (e.g. `/api/version`) fall through to the network.
- Google sign-in opens a popup (`window.open`); the WebView hosts it in a full-screen dialog
  WebView sharing the same asset loader, so `oauth-callback.html` posts the code back to the
  opener just like in a desktop browser. The WebView User-Agent drops the `; wv` token because
  Google blocks sign-in from WebViews that identify themselves as embedded.
- External links (billing/pricing, live tests, privacy/terms, mailto/tel) open in the system
  browser. Back navigates the web history first, then leaves the app.
- Responsive layout: phones, tablets, foldables and landscape all use the same auto-fitting
  responsive layer as the website (`viewport-fit=cover`, safe-area + IME insets handled natively,
  status/navigation bars are drawn edge-to-edge on Android 11+ with light icons).
- App icons: adaptive icon (gradient background + white TK foreground, plus monochrome for themed
  icons) on Android 8+, legacy/round PNG icons below. Splash screen uses the brand logo.
