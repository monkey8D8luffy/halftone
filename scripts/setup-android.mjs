import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve('.');
const androidAppDir = join(root, 'gen', 'android', 'app', 'src', 'main');
const kotlinSrcDir = join(root, 'android-src', 'kotlin');
const kotlinDstDir = join(androidAppDir, 'java', 'com', 'saurav', 'halftone');
const manifestPath = join(androidAppDir, 'AndroidManifest.xml');

if (!existsSync(manifestPath)) {
  console.error('gen/android not found. Run `cargo tauri android init --ci` first.');
  process.exit(1);
}

// 1. Copy all Halftone Kotlin sources into gen/android
mkdirSync(kotlinDstDir, { recursive: true });
for (const file of readdirSync(kotlinSrcDir)) {
  if (file.endsWith('.kt')) {
    copyFileSync(join(kotlinSrcDir, file), join(kotlinDstDir, file));
    console.log(`Copied ${file} -> ${kotlinDstDir}`);
  }
}

// 2. Patch AndroidManifest.xml with permissions, NotificationListenerService, and OAuth deep link
let manifest = readFileSync(manifestPath, 'utf8');

const permissions = [
  '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
  '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
  '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="28" />',
];

for (const perm of permissions) {
  if (!manifest.includes(perm)) {
    manifest = manifest.replace('<application', `    ${perm}\n    <application`);
  }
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
