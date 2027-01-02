#!/usr/bin/env node
// Builds the TypingKarle Android APK using only a JDK + Android SDK build-tools (no Gradle).
//
//   npm run build:renderer && node scripts/build-android.mjs
//
// Steps: bundle dist/ into assets/www -> javac -> d8 -> aapt2 -> zip -> zipalign -> apksigner.
// Output: release/TypingKarle-Android-<version>.apk
//
// Signing: uses android/keystore/typingkarle-release.jks + keystore.properties (both gitignored,
// auto-generated on first build). Override with ANDROID_KEYSTORE, ANDROID_KEYSTORE_PASS,
// ANDROID_KEY_ALIAS, ANDROID_KEY_PASS, or pass --keystore/--keystore-pass/--key-alias.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID = path.join(ROOT, 'android');
const SRC_MAIN = path.join(ANDROID, 'app', 'src', 'main');
const BUILD = path.join(ANDROID, 'build');
const DIST = path.join(ROOT, 'dist');
const RELEASE = path.join(ROOT, 'release');
const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';
const BAT = IS_WIN ? '.bat' : '';

function log(msg) {
  console.log(msg);
}
function fail(msg) {
  console.error('\n[build-android] ERROR: ' + msg);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Args + tool discovery
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
function argValue(name) {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
}

function listDirs(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(dir, d.name));
  } catch {
    return [];
  }
}

function findJavaHome() {
  const explicit = argValue('--java-home') || process.env.JAVA_HOME;
  const candidates = [];
  if (explicit) candidates.push(explicit);
  const home = process.env.HOME || process.env.USERPROFILE || '';
  candidates.push(
    ...listDirs('C:\\Program Files\\Java'),
    ...listDirs('C:\\Program Files\\Eclipse Adoptium'),
    ...listDirs('C:\\Program Files\\Microsoft'),
    ...listDirs('C:\\Program Files\\Android\\Android Studio\\jbr'),
    ...listDirs(path.join(home, '.jdks')),
    ...listDirs('/usr/lib/jvm'),
  );
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'bin', 'javac' + EXE))) return dir;
  }
  return null;
}

function findAndroidSdk() {
  const explicit = argValue('--sdk') || process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  const candidates = [];
  if (explicit) candidates.push(explicit);
  const home = process.env.HOME || process.env.USERPROFILE || '';
  if (process.env.LOCALAPPDATA) candidates.push(path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'));
  candidates.push(path.join(home, 'Android', 'Sdk'), path.join(home, 'Library', 'Android', 'sdk'));
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'build-tools'))) return dir;
  }
  return null;
}

function findBuildTools(sdk) {
  const dirs = listDirs(path.join(sdk, 'build-tools'));
  const ver = (d) => {
    const m = path.basename(d).match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    return m ? [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0)] : [0, 0, 0];
  };
  dirs.sort((a, b) => {
    const va = ver(a);
    const vb = ver(b);
    return va[0] - vb[0] || va[1] - vb[1] || va[2] - vb[2];
  });
  for (let i = dirs.length - 1; i >= 0; i--) {
    const d = dirs[i];
    if (
      fs.existsSync(path.join(d, 'aapt2' + EXE)) &&
      fs.existsSync(path.join(d, 'd8' + BAT)) &&
      fs.existsSync(path.join(d, 'zipalign' + EXE)) &&
      fs.existsSync(path.join(d, 'apksigner' + BAT))
    ) {
      return d;
    }
  }
  return null;
}

function findAndroidJar(sdk) {
  const dirs = listDirs(path.join(sdk, 'platforms'));
  const level = (d) => {
    const m = path.basename(d).match(/android-(\d+)/);
    return m ? Number(m[1]) : 0;
  };
  dirs.sort((a, b) => level(a) - level(b));
  for (let i = dirs.length - 1; i >= 0; i--) {
    const jar = path.join(dirs[i], 'android.jar');
    if (fs.existsSync(jar)) return jar;
  }
  return null;
}

const javaHome = findJavaHome();
if (!javaHome) fail('Could not find a JDK (javac). Install JDK 17+ and set JAVA_HOME.');
const sdk = findAndroidSdk();
if (!sdk) fail('Could not find the Android SDK. Set ANDROID_HOME.');
const buildTools = findBuildTools(sdk);
if (!buildTools) fail('No Android build-tools with aapt2/d8/zipalign/apksigner found under ' + sdk);
const androidJar = findAndroidJar(sdk);
if (!androidJar) fail('No platforms/android-*/android.jar found under ' + sdk);

const tool = {
  java: path.join(javaHome, 'bin', 'java' + EXE),
  javac: path.join(javaHome, 'bin', 'javac' + EXE),
  jar: path.join(javaHome, 'bin', 'jar' + EXE),
  keytool: path.join(javaHome, 'bin', 'keytool' + EXE),
  aapt2: path.join(buildTools, 'aapt2' + EXE),
  d8: path.join(buildTools, 'd8' + BAT),
  zipalign: path.join(buildTools, 'zipalign' + EXE),
  apksigner: path.join(buildTools, 'apksigner' + BAT),
};

const childEnv = {
  ...process.env,
  JAVA_HOME: javaHome,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  PATH: path.join(javaHome, 'bin') + path.delimiter + (process.env.PATH || ''),
};

function q(s) {
  return '"' + String(s) + '"';
}

function run(exe, cmdArgs, opts = {}) {
  let cmd = [q(exe), ...cmdArgs.map((a) => (/^[@\w./:\\-]+$/.test(a) ? a : q(a)))].join(' ');
  const shown = (opts.secrets || []).reduce(
    (s, secret) => (secret ? s.split(secret).join('***') : s),
    cmd,
  );
  if (!opts.quiet) log('  $ ' + shown);
  const r = spawnSync(cmd, {
    cwd: opts.cwd || ROOT,
    env: opts.env ? { ...childEnv, ...opts.env } : childEnv,
    shell: true,
    stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
  });
  if (r.status !== 0) {
    if (opts.capture) {
      if (r.stdout) console.error(r.stdout);
      if (r.stderr) console.error(r.stderr);
    }
    fail(`Command failed (exit ${r.status}): ${shown}`);
  }
  return r;
}

// ---------------------------------------------------------------------------
// Minimal ZIP reader/writer. The APK has to be assembled by hand because
// Android 11+ rejects APKs whose resources.arsc is compressed (the JDK's jar
// tool always deflates). We copy aapt2's entries, add classes.dex and keep
// resources.arsc stored; zipalign aligns it afterwards.
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function readZipEntries(file) {
  const buf = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('ZIP EOCD not found: ' + file);
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error('Bad ZIP central directory');
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    // aapt2 on Windows writes asset entry names with backslashes (assets\www\...); ZIP
    // entries (and Android's AssetManager) require forward slashes.
    const name = buf
      .subarray(off + 46, off + 46 + nameLen)
      .toString('utf8')
      .replace(/\\/g, '/');
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error('Unsupported ZIP method ' + method + ' for ' + name);
    entries.push({ name, data });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function writeZip(file, entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | (Math.floor(now.getSeconds() / 2) & 0x1f);
  const dosDate = (((now.getFullYear() - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    let data;
    let method;
    if (e.store) {
      data = e.data;
      method = 0;
    } else {
      data = zlib.deflateRawSync(e.data, { level: 9 });
      method = 8;
      if (data.length >= e.data.length) {
        data = e.data;
        method = 0;
      }
    }
    const crc = crc32(e.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(e.data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    chunks.push(lh, nameBuf, data);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x031e, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(e.data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + data.length;
  }
  const cdStart = offset;
  let cdSize = 0;
  for (const c of central) cdSize += c.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdStart, 16);
  fs.writeFileSync(file, Buffer.concat([...chunks, ...central, eocd]));
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
const semver = version.match(/^(\d+)\.(\d+)\.(\d+)/);
if (!semver) fail('package.json version is not semver: ' + version);
const versionCode = Number(semver[1]) * 1000000 + Number(semver[2]) * 1000 + Number(semver[3]);

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  fail('dist/index.html not found. Run "npm run build:renderer" first (or use "npm run build:android").');
}

log('=== TypingKarle Android build ===');
log('  version      : ' + version + ' (code ' + versionCode + ')');
log('  java         : ' + javaHome);
log('  build-tools  : ' + buildTools);
log('  platform jar : ' + androidJar);

// ---------------------------------------------------------------------------
// 1. Stage assets (web build -> android/build/assets/www)
// ---------------------------------------------------------------------------
log('\n=== 1/7 Stage web assets ===');
fs.rmSync(BUILD, { recursive: true, force: true });
const assetsDir = path.join(BUILD, 'assets');
const wwwDir = path.join(assetsDir, 'www');
fs.mkdirSync(wwwDir, { recursive: true });
fs.cpSync(DIST, wwwDir, { recursive: true });
let fileCount = 0;
let byteCount = 0;
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else {
      fileCount++;
      byteCount += fs.statSync(p).size;
    }
  }
})(wwwDir);
log(`  bundled ${fileCount} files (${(byteCount / 1024 / 1024).toFixed(1)} MB) into assets/www`);

// ---------------------------------------------------------------------------
// 2. Manifest with version from package.json
// ---------------------------------------------------------------------------
const manifestSrc = fs.readFileSync(path.join(SRC_MAIN, 'AndroidManifest.xml'), 'utf8');
const manifestOut = manifestSrc
  .replace(/android:versionCode="[^"]*"/, `android:versionCode="${versionCode}"`)
  .replace(/android:versionName="[^"]*"/, `android:versionName="${version}"`);
const manifestFile = path.join(BUILD, 'AndroidManifest.xml');
fs.writeFileSync(manifestFile, manifestOut, 'utf8');

// ---------------------------------------------------------------------------
// 3. Compile Java -> classes
// ---------------------------------------------------------------------------
log('\n=== 2/7 Compile Java ===');
const classesDir = path.join(BUILD, 'classes');
fs.mkdirSync(classesDir, { recursive: true });
const javaFiles = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.java')) javaFiles.push(path.relative(ROOT, p));
  }
})(path.join(SRC_MAIN, 'java'));
const javaList = path.join(BUILD, 'java-sources.txt');
fs.writeFileSync(javaList, javaFiles.join('\n'), 'utf8');
run(
  tool.javac,
  [
    '-encoding',
    'UTF-8',
    '-source',
    '17',
    '-target',
    '17',
    '-nowarn',
    '-Xlint:-options',
    '-d',
    path.relative(ROOT, classesDir),
    '-cp',
    androidJar,
    '@' + path.relative(ROOT, javaList),
  ],
  {},
);

// ---------------------------------------------------------------------------
// 4. DEX
// ---------------------------------------------------------------------------
log('\n=== 3/7 d8 -> classes.dex ===');
const classesJar = path.join(BUILD, 'classes.jar');
run(tool.jar, ['cf', classesJar, '-C', classesDir, '.'], { cwd: ROOT });
const dexDir = path.join(BUILD, 'dex');
fs.mkdirSync(dexDir, { recursive: true });
run(tool.d8, [
  '--lib',
  androidJar,
  '--min-api',
  '24',
  '--output',
  path.relative(ROOT, dexDir),
  classesJar,
]);
if (!fs.existsSync(path.join(dexDir, 'classes.dex'))) fail('d8 did not produce classes.dex');

// ---------------------------------------------------------------------------
// 5. Resources + packaging (aapt2)
// ---------------------------------------------------------------------------
log('\n=== 4/7 aapt2 resources ===');
const compiledRes = path.join(BUILD, 'res-compiled.zip');
run(tool.aapt2, [
  'compile',
  '--dir',
  path.relative(ROOT, path.join(SRC_MAIN, 'res')),
  '-o',
  path.relative(ROOT, compiledRes),
]);
const resApk = path.join(BUILD, 'resources.apk');
run(tool.aapt2, [
  'link',
  '-o',
  path.relative(ROOT, resApk),
  '-I',
  androidJar,
  '--manifest',
  path.relative(ROOT, manifestFile),
  '-R',
  path.relative(ROOT, compiledRes),
  '-A',
  path.relative(ROOT, assetsDir),
  '--auto-add-overlay',
]);
if (!fs.existsSync(resApk)) fail('aapt2 link did not produce resources.apk');

log('\n=== 5/7 Assemble APK ===');
const apkEntries = readZipEntries(resApk).map((e) => ({
  ...e,
  store: e.name === 'resources.arsc', // required uncompressed for targetSdk 30+
}));
apkEntries.push({ name: 'classes.dex', data: fs.readFileSync(path.join(dexDir, 'classes.dex')) });
const unsignedApk = path.join(BUILD, 'unsigned.apk');
writeZip(unsignedApk, apkEntries);

// ---------------------------------------------------------------------------
// 6. zipalign + sign
// ---------------------------------------------------------------------------
log('\n=== 6/7 zipalign ===');
const alignedApk = path.join(BUILD, 'aligned.apk');
run(tool.zipalign, ['-f', '-p', '4', unsignedApk, alignedApk]);

log('\n=== 7/7 Sign ===');
const keystoreDir = path.join(ANDROID, 'keystore');
const defaultKeystore = path.join(keystoreDir, 'typingkarle-release.jks');
const propsFile = path.join(keystoreDir, 'keystore.properties');

function readProps(file) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([^#=]+?)\s*=\s*(.*)\s*$/);
    if (m) out[m[1].trim()] = m[2].trim();
  }
  return out;
}

let storeFile = argValue('--keystore') || process.env.ANDROID_KEYSTORE || null;
let storePass = argValue('--keystore-pass') || process.env.ANDROID_KEYSTORE_PASS || null;
let keyAlias = argValue('--key-alias') || process.env.ANDROID_KEY_ALIAS || null;
let keyPass = argValue('--key-pass') || process.env.ANDROID_KEY_PASS || null;

if (!storeFile && fs.existsSync(propsFile)) {
  const p = readProps(propsFile);
  storeFile = path.resolve(keystoreDir, p.storeFile || 'typingkarle-release.jks');
  storePass = storePass || p.storePassword || null;
  keyAlias = keyAlias || p.keyAlias || 'typingkarle';
  keyPass = keyPass || p.keyPassword || storePass;
}
if (!storeFile) {
  storeFile = defaultKeystore;
  keyAlias = keyAlias || 'typingkarle';
  if (!storePass) {
    storePass = crypto.randomBytes(18).toString('base64url');
    keyPass = keyPass || storePass;
  }
}
keyPass = keyPass || storePass;

if (!fs.existsSync(storeFile)) {
  log('  generating release keystore: ' + storeFile);
  fs.mkdirSync(path.dirname(storeFile), { recursive: true });
  run(tool.keytool, [
    '-genkeypair',
    '-v',
    '-keystore',
    storeFile,
    '-alias',
    keyAlias,
    '-keyalg',
    'RSA',
    '-keysize',
    '2048',
    '-validity',
    '10000',
    '-storepass:env',
    'TK_KS_PASS',
    '-keypass:env',
    'TK_KEY_PASS',
    '-dname',
    'CN=TypingKarle, OU=Mobile, O=TypingKarle, L=India, C=IN',
  ], { quiet: true, env: { TK_KS_PASS: storePass, TK_KEY_PASS: keyPass } });
  log('  generated keystore ' + storeFile + ' (alias ' + keyAlias + ')');
  if (path.resolve(storeFile) === path.resolve(defaultKeystore)) {
    fs.mkdirSync(keystoreDir, { recursive: true });
    fs.writeFileSync(
      propsFile,
      [
        '# TypingKarle Android signing (generated on first build; do not commit)',
        'storeFile=' + path.basename(storeFile),
        'storePassword=' + storePass,
        'keyAlias=' + keyAlias,
        'keyPassword=' + keyPass,
        '',
      ].join('\n'),
      'utf8',
    );
    log('  saved signing passwords to ' + propsFile);
  }
}
if (!storePass) fail('Keystore password missing. Set ANDROID_KEYSTORE_PASS or pass --keystore-pass.');

fs.mkdirSync(RELEASE, { recursive: true });
const outApk = argValue('--out') || path.join(RELEASE, `TypingKarle-Android-${version}.apk`);
fs.mkdirSync(path.dirname(outApk), { recursive: true });
const signedApk = outApk + '.signed.tmp';
run(tool.apksigner, [
  'sign',
  '--ks',
  storeFile,
  '--ks-key-alias',
  keyAlias,
  '--ks-pass',
  'env:TK_KS_PASS',
  '--key-pass',
  'env:TK_KEY_PASS',
  '--v4-signing-enabled',
  'false',
  '--out',
  signedApk,
  alignedApk,
], { quiet: true, env: { TK_KS_PASS: storePass, TK_KEY_PASS: keyPass } });
log('  signed APK with alias ' + keyAlias);
fs.renameSync(signedApk, outApk);
try {
  fs.rmSync(signedApk + '.idsig', { force: true });
} catch {}

// ---------------------------------------------------------------------------
// Verify + summary
// ---------------------------------------------------------------------------
log('\n=== Verify ===');
run(tool.zipalign, ['-c', '4', outApk]);
const verify = run(tool.apksigner, ['verify', '--verbose', '--print-certs', outApk], { capture: true });
log(
  verify.stdout
    .split(/\r?\n/)
    .filter((l) => /Verifies|Verified using|Signer #1 certificate DN|Signer #1 certificate SHA-256/i.test(l))
    .join('\n'),
);
const badging = run(tool.aapt2, ['dump', 'badging', outApk], { capture: true });
for (const line of badging.stdout.split(/\r?\n/)) {
  if (/^package:|^application-label:|^launchable-activity:|^uses-permission:|^sdkVersion:|^targetSdkVersion:/.test(line)) {
    log('  ' + line.trim());
  }
}

log('\nAPK ready: ' + outApk);
log('Size: ' + (fs.statSync(outApk).size / 1024 / 1024).toFixed(3) + ' MB');
log('Install with: adb install -r "' + outApk + '"');
