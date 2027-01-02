# TypingKarle

**Hindi · English · Marathi typing practice — lessons, tests, exam mode and typing games.**

<p>
  <a href="https://typingkarle.netlify.app"><img alt="Live demo" src="https://img.shields.io/badge/live-demo-2ea44f?style=for-the-badge"></a>
  <img alt="Electron" src="https://img.shields.io/badge/desktop-Electron-47848F?style=for-the-badge">
  <img alt="React" src="https://img.shields.io/badge/UI-React%20%2B%20Vite-61DAFB?style=for-the-badge">
</p>

> **Live:** https://typingkarle.netlify.app · **Desktop build** included (`electron/`)

---

## Screenshots

| Dashboard | Typing Games |
|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) | ![Games](docs/screenshots/games-menu.png) |

| Hindi game with Remington GAIL | Exam Mode |
|---|---|
| ![Hindi game](docs/screenshots/games-hindi.png) | ![Exam mode](docs/screenshots/exam-mode.png) |

## Features

- **Lessons** — English (QWERTY), Hindi and Marathi with Remington GAIL / Remington CBI / InScript / Kruti Dev layouts.
- **Test Mode** — timed passages, live WPM, accuracy, error count, submit and result sheet.
- **Exam Mode** — CPCT-style exam flow with passage picker, timer, stats bar and submit.
- **Special Practice** — 29 English + 17 Hindi + 16 numeric exercises (row drills → paragraphs).
- **Typing Games** — Word Rain, 60s Sprint and Key Blaster, playable in **English or Hindi** with real keyboard layouts:
  - Remington GAIL, InScript and Kruti Dev 010 key maps (`src/public/games/layouts.js`)
  - live Devanagari buffer, backspace, auto-match, pre-base `ि` normalisation
- **Feedback dialog** with support contact + screenshot attachment.
- **Web + Desktop** from one codebase — the same renderer runs in the browser (via a small `electronAPI` shim) and inside Electron.
- **Android app** (`android/`) — lightweight WebView shell around the same web build, with offline-bundled assets, Google sign-in popup support and adaptive icons.
- **Responsive everywhere** — the layout auto-fits phones (320 px+), tablets, laptops, desktops and ultrawide screens (`src/public/css/responsive-fixes.css`, `src/public/js/tk-responsive.js`).

## Quick start

**Web (static)**

```powershell
npm install
npm run build          # dist/ -> upload anywhere (Netlify, GitHub Pages, nginx)
npm run dev:renderer   # local dev server
```

**Desktop (Electron)**

```powershell
npm install
npm run build          # renderer + electron bundle
npm start              # or: electron .
```

Build output:

| Path | What |
|---|---|
| `dist/` | renderer (Vite) |
| `dist-electron/main.js`, `preload.js` | Electron main + preload (esbuild) |
| `docs/` | deployed web build (GitHub Pages source) |

> On Windows, if `ELECTRON_RUN_AS_NODE=1` is set in the environment, Electron runs as plain Node and
> fails with `Cannot find module 'electron'`. Clear it before launching.

**Windows installer / portable exe**

```powershell
npm run dist:win       # build renderer + electron, then NSIS installer + portable exe in release/
npm run pack:win       # unpacked app only: release/win-unpacked/TypingKarle.exe
```

**Android APK** (needs JDK 17+ and Android SDK build-tools + a platform; no Gradle required)

```powershell
npm run build:android  # build renderer, then package release/TypingKarle-Android-<version>.apk
npm run android:apk    # repackage the APK from an existing dist/
```

See [`android/README.md`](android/README.md) for signing keys (generated locally in
`android/keystore/`, gitignored) and how the WebView app works.

## Project structure

```
electron/
  main/            53 modules — window, IPC, licence, updates, exam timing,
                   efficiency engine (Word/Excel scoring), question sets
  preload/         contextBridge API surface
  shared/          IPC channel names + window config
src/
  index.html       renderer entry
  assets/          app modules (React, routes, lessons, passages)
  public/          css/, fonts/, sounds/, games/ (+ responsive-fixes.css, tk-responsive.js, electron-shim.js)
android/
  app/src/main/    WebView shell: MainActivity.java, AndroidManifest.xml, icons/splash
scripts/           esbuild bundle, build-android.mjs (APK builder), fix-recovered-mapdeps.mjs
docs/              built site for GitHub Pages (+ screenshots, recovery notes)
```

## Billing & admin panel (`billing/`)

A standalone cloud service for selling Pro subscriptions — monthly, 3/6/12-month plans, Razorpay
checkout, automatic license keys and an admin panel where **you set the prices yourself**. It does
not touch the app code, and the license API is ready for the app to connect later.

```powershell
cd billing
npm install
Copy-Item .env.example .env   # set ADMIN_PASSWORD; PAYMENTS_TEST_MODE=1 for local tests
npm start
```

- Admin panel: `http://localhost:4000/admin`
- Pricing page: `http://localhost:4000/pricing`
- Full setup, Razorpay and deploy guide: [`billing/README.md`](billing/README.md)

## How this codebase was made

The original TypeScript sources were not available — only the shipped build. The `electron/` tree was
recovered module-by-module from the esbuild bundle (non-minified, so comments and strings survived),
and the renderer was beautified from the Vite chunks. Details, fidelity matrix and the recovery
scripts: **[docs/RECOVERY.md](docs/RECOVERY.md)**.

## Support

**7033822233** — call or WhatsApp (also shown inside the app's Send Feedback dialog).

---

<sub>TypingKarle is an independent practice tool. Exam names are used descriptively; always check the current official notice.</sub>
