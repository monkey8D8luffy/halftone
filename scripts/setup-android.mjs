import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const root = resolve('.');
const androidDir = join(root, 'gen', 'android', 'app');
const androidAppDir = join(androidDir, 'src', 'main');
const kotlinSrcDir = join(root, 'android-src', 'kotlin');
const kotlinDstDir = join(androidAppDir, 'java', 'com', 'saurav', 'halftone');
const manifestPath = join(androidAppDir, 'AndroidManifest.xml');
const proguardPath = join(androidDir, 'proguard-rules.pro');
const resXmlDir = join(androidAppDir, 'res', 'xml');

// ============================================================================
// 1. Generate a crisp 512x512 Halftone dot-matrix PNG icon
// ============================================================================
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function generateHalftoneIconPng(outPath, size = 512) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const grid = 9;
  const margin = size * 0.17;
  const step = (size - margin * 2) / (grid - 1);
  const center = (grid - 1) / 2;

  const dots = [];
  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const dx = gx - center;
      const dy = gy - center;
      const dist = Math.hypot(dx, dy);
      if (dist <= 4.15) {
        const wave = 1 - dist / 4.6;
        const r = Math.max(4, step * 0.41 * (0.35 + 0.65 * wave));
        dots.push({ cx: margin + gx * step, cy: margin + gy * step, r });
      }
    }
  }

  for (let y = 0; y < size; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      let cr = 11, cg = 13, cb = 14;
      for (let i = 0; i < dots.length; i++) {
        const d = dots[i];
        const dist = Math.hypot(x - d.cx, y - d.cy);
        if (dist <= d.r + 1.0) {
          const alpha = Math.max(0, Math.min(1, d.r + 0.5 - dist));
          cr = Math.round(cr * (1 - alpha) + 240 * alpha);
          cg = Math.round(cg * (1 - alpha) + 173 * alpha);
          cb = Math.round(cb * (1 - alpha) + 107 * alpha);
          break;
        }
      }
      const p = rowOff + 1 + x * 4;
      raw[p] = cr;
      raw[p + 1] = cg;
      raw[p + 2] = cb;
      raw[p + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  mkdirSync(join(root, 'icons'), { recursive: true });
  writeFileSync(outPath, png);
  console.log(`Generated clean Halftone dot-matrix icon -> ${outPath}`);
}

generateHalftoneIconPng(join(root, 'icons', 'icon.png'));

if (!existsSync(manifestPath)) {
  console.error('gen/android not found. Run `tauri android init --ci` first.');
  process.exit(1);
}

// ============================================================================
// 2. Copy all Halftone Kotlin sources into gen/android
// ============================================================================
mkdirSync(kotlinDstDir, { recursive: true });
for (const file of readdirSync(kotlinSrcDir)) {
  if (file.endsWith('.kt')) {
    copyFileSync(join(kotlinSrcDir, file), join(kotlinDstDir, file));
    console.log(`Copied ${file} -> ${kotlinDstDir}`);
  }
}

// ============================================================================
// 3. Create dedicated FileProvider paths XML for in-app APK updates
// ============================================================================
mkdirSync(resXmlDir, { recursive: true });
const updatePathsXml = `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="halftone_updates" path="updates/" />
</paths>
`;
writeFileSync(join(resXmlDir, 'halftone_update_paths.xml'), updatePathsXml, 'utf8');
console.log('Wrote res/xml/halftone_update_paths.xml');

// ============================================================================
// 4. Protect JNI, Updater & MediaSession classes from R8/ProGuard stripping
// ============================================================================
const keepBlock = `
# Halftone JNI Bridge, Updater & Android MediaSession Service (DO NOT STRIP/RENAME)
-keep class com.saurav.halftone.** { *; }
-keepclassmembers class com.saurav.halftone.** { *; }
`;
const existingProguard = existsSync(proguardPath) ? readFileSync(proguardPath, 'utf8') : '';
if (!existingProguard.includes('com.saurav.halftone.**')) {
  writeFileSync(proguardPath, existingProguard.trimEnd() + '\n' + keepBlock, 'utf8');
  console.log('Added R8/ProGuard JNI keep rules -> gen/android/app/proguard-rules.pro');
}

// ============================================================================
// 5. Patch AndroidManifest.xml with permissions, FileProvider, Service & deep links
// ============================================================================
let manifest = readFileSync(manifestPath, 'utf8');

const permissions = [
  '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
  '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
  '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />',
  '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />',
];

for (const perm of permissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace('<application', `    ${perm}\n    <application`);
  }
}

if (!manifest.includes('usesCleartextTraffic')) {
  manifest = manifest.replace('<application', '<application android:usesCleartextTraffic="true"');
}

if (!manifest.includes('HalftoneFileProvider')) {
  const providerBlock = `
        <provider
            android:name=".HalftoneFileProvider"
            android:authorities="\${applicationId}.halftone.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/halftone_update_paths" />
        </provider>
    </application>`;
  manifest = manifest.replace('</application>', providerBlock);
}

if (!manifest.includes('HalftoneMediaListenerService')) {
  const serviceBlock = `
        <service
            android:name=".HalftoneMediaListenerService"
            android:label="Halftone Media Sync"
            android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE"
            android:exported="true">
            <intent-filter>
                <action android:name="android.service.notification.NotificationListenerService" />
            </intent-filter>
        </service>
    </application>`;
  manifest = manifest.replace('</application>', serviceBlock);
}

if (!manifest.includes('android:scheme="halftone"')) {
  const deepLinkBlock = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="halftone" android:host="callback" />
            </intent-filter>
        </activity>`;
  manifest = manifest.replace('</activity>', deepLinkBlock);
}

writeFileSync(manifestPath, manifest, 'utf8');
console.log('Patched AndroidManifest.xml successfully.');
