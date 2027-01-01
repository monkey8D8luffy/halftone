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
const resLayoutDir = join(androidAppDir, 'res', 'layout');
const resDrawableDir = join(androidAppDir, 'res', 'drawable');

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
// 3. Write XML configs (FileProvider paths + 3 responsive AppWidget providers)
// ============================================================================
mkdirSync(resXmlDir, { recursive: true });
mkdirSync(resLayoutDir, { recursive: true });
mkdirSync(resDrawableDir, { recursive: true });

writeFileSync(
  join(resXmlDir, 'halftone_update_paths.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <cache-path name="halftone_updates" path="updates/" />
</paths>
`,
  'utf8'
);

writeFileSync(
  join(resXmlDir, 'widget_info_compact.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="220dp"
    android:minHeight="52dp"
    android:minResizeWidth="140dp"
    android:minResizeHeight="48dp"
    android:targetCellWidth="4"
    android:targetCellHeight="1"
    android:updatePeriodMillis="0"
    android:initialLayout="@layout/widget_halftone_compact"
    android:previewLayout="@layout/widget_halftone_compact"
    android:resizeMode="horizontal|vertical"
    android:widgetCategory="home_screen" />
`,
  'utf8'
);

writeFileSync(
  join(resXmlDir, 'widget_info_medium.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="250dp"
    android:minHeight="110dp"
    android:minResizeWidth="180dp"
    android:minResizeHeight="64dp"
    android:targetCellWidth="4"
    android:targetCellHeight="2"
    android:updatePeriodMillis="0"
    android:initialLayout="@layout/widget_halftone_medium"
    android:previewLayout="@layout/widget_halftone_medium"
    android:resizeMode="horizontal|vertical"
    android:widgetCategory="home_screen" />
`,
  'utf8'
);

writeFileSync(
  join(resXmlDir, 'widget_info_large.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="250dp"
    android:minHeight="220dp"
    android:minResizeWidth="180dp"
    android:minResizeHeight="110dp"
    android:targetCellWidth="4"
    android:targetCellHeight="4"
    android:updatePeriodMillis="0"
    android:initialLayout="@layout/widget_halftone_large"
    android:previewLayout="@layout/widget_halftone_large"
    android:resizeMode="horizontal|vertical"
    android:widgetCategory="home_screen" />
`,
  'utf8'
);

// ============================================================================
// 4. Write Widget Drawables (AMOLED / Glass / Clear backgrounds + crisp icons)
// ============================================================================
writeFileSync(
  join(resDrawableDir, 'widget_bg_amoled.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#FF000000" />
    <stroke android:width="1dp" android:color="#1FFFFFFF" />
    <corners android:radius="22dp" />
</shape>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_bg_glass.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#D60D0F13" />
    <stroke android:width="1dp" android:color="#2EFFFFFF" />
    <corners android:radius="22dp" />
</shape>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_bg_clear.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#40000000" />
    <stroke android:width="1dp" android:color="#18FFFFFF" />
    <corners android:radius="22dp" />
</shape>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_btn_bg.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="oval">
    <solid android:color="#1CFFFFFF" />
</shape>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'ic_widget_play.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path android:fillColor="#ECE9E2" android:pathData="M8,5.14v13.72L19,12L8,5.14z" />
</vector>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'ic_widget_pause.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path android:fillColor="#ECE9E2" android:pathData="M6,5h4v14H6V5zM14,5h4v14h-4V5z" />
</vector>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'ic_widget_prev.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path android:fillColor="#B8C0BE" android:pathData="M6,6h2v12H6V6zM9.5,12l8.5,6V6l-8.5,6z" />
</vector>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'ic_widget_next.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path android:fillColor="#B8C0BE" android:pathData="M6,18l8.5,-6L6,6v12zM16,6v12h2V6h-2z" />
</vector>
`,
  'utf8'
);

// ============================================================================
// 5. Write 3 Space-Optimized RemoteViews Widget Layouts (Compact, Medium, Large)
// ============================================================================
writeFileSync(
  join(resLayoutDir, 'widget_halftone_compact.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@drawable/widget_bg_amoled">

    <ImageView
        android:id="@+id/widget_bg_fx"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:scaleType="centerCrop"
        android:visibility="gone" />

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:orientation="vertical"
        android:paddingStart="12dp"
        android:paddingEnd="12dp"
        android:paddingTop="8dp"
        android:paddingBottom="6dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="0dp"
            android:layout_weight="1"
            android:gravity="center_vertical"
            android:orientation="horizontal">

            <ImageView
                android:id="@+id/widget_cover"
                android:layout_width="40dp"
                android:layout_height="40dp"
                android:layout_marginEnd="10dp"
                android:scaleType="centerCrop"
                android:visibility="gone" />

            <LinearLayout
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:orientation="vertical">

                <TextView
                    android:id="@+id/widget_line_active"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:ellipsize="end"
                    android:maxLines="2"
                    android:text="Play any song to sync live lyrics"
                    android:textColor="#ECE9E2"
                    android:textSize="14sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/widget_meta"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginTop="1dp"
                    android:ellipsize="end"
                    android:maxLines="1"
                    android:text="Halftone"
                    android:textColor="#F0AD6B"
                    android:textSize="11sp" />
            </LinearLayout>

            <ImageButton
                android:id="@+id/widget_btn_toggle"
                android:layout_width="36dp"
                android:layout_height="36dp"
                android:layout_marginStart="8dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Play or Pause"
                android:padding="7dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_play" />
        </LinearLayout>

        <ImageView
            android:id="@+id/widget_progress"
            android:layout_width="match_parent"
            android:layout_height="7dp"
            android:layout_marginTop="4dp"
            android:scaleType="fitXY" />
    </LinearLayout>
</FrameLayout>
`,
  'utf8'
);

writeFileSync(
  join(resLayoutDir, 'widget_halftone_medium.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@drawable/widget_bg_amoled">

    <ImageView
        android:id="@+id/widget_bg_fx"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:scaleType="centerCrop"
        android:visibility="gone" />

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:orientation="vertical"
        android:padding="14dp">

        <LinearLayout
            android:id="@+id/widget_header"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:gravity="center_vertical"
            android:orientation="horizontal">

            <ImageView
                android:id="@+id/widget_cover"
                android:layout_width="38dp"
                android:layout_height="38dp"
                android:layout_marginEnd="10dp"
                android:scaleType="centerCrop"
                android:visibility="gone" />

            <LinearLayout
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:orientation="vertical">

                <TextView
                    android:id="@+id/widget_title"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:ellipsize="end"
                    android:maxLines="1"
                    android:text="Halftone"
                    android:textColor="#ECE9E2"
                    android:textSize="13sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/widget_artist"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:ellipsize="end"
                    android:maxLines="1"
                    android:text="Waiting for music"
                    android:textColor="#F0AD6B"
                    android:textSize="11sp" />
            </LinearLayout>

            <TextView
                android:id="@+id/widget_badge"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginStart="6dp"
                android:maxLines="1"
                android:text=""
                android:textColor="#8B9492"
                android:textSize="10sp" />
        </LinearLayout>

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="0dp"
            android:layout_weight="1"
            android:gravity="center"
            android:orientation="vertical"
            android:paddingTop="4dp"
            android:paddingBottom="4dp">

            <TextView
                android:id="@+id/widget_line_active"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:ellipsize="end"
                android:gravity="center"
                android:maxLines="2"
                android:text="Play any song to sync live lyrics"
                android:textColor="#ECE9E2"
                android:textSize="17sp"
                android:textStyle="bold" />

            <TextView
                android:id="@+id/widget_line_next"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="4dp"
                android:ellipsize="end"
                android:gravity="center"
                android:maxLines="1"
                android:text=""
                android:textColor="#80AFB6B4"
                android:textSize="12.5sp"
                android:visibility="gone" />
        </LinearLayout>

        <LinearLayout
            android:id="@+id/widget_controls"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:gravity="center"
            android:orientation="horizontal"
            android:paddingBottom="4dp">

            <ImageButton
                android:id="@+id/widget_btn_prev"
                android:layout_width="34dp"
                android:layout_height="34dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Previous"
                android:padding="7dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_prev" />

            <ImageButton
                android:id="@+id/widget_btn_toggle"
                android:layout_width="40dp"
                android:layout_height="40dp"
                android:layout_marginStart="16dp"
                android:layout_marginEnd="16dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Play or Pause"
                android:padding="8dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_play" />

            <ImageButton
                android:id="@+id/widget_btn_next"
                android:layout_width="34dp"
                android:layout_height="34dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Next"
                android:padding="7dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_next" />
        </LinearLayout>

        <ImageView
            android:id="@+id/widget_progress"
            android:layout_width="match_parent"
            android:layout_height="8dp"
            android:scaleType="fitXY" />
    </LinearLayout>
</FrameLayout>
`,
  'utf8'
);

writeFileSync(
  join(resLayoutDir, 'widget_halftone_large.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:id="@+id/widget_root"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="@drawable/widget_bg_amoled">

    <ImageView
        android:id="@+id/widget_bg_fx"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:scaleType="centerCrop"
        android:visibility="gone" />

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:orientation="vertical"
        android:padding="16dp">

        <LinearLayout
            android:id="@+id/widget_header"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:gravity="center_vertical"
            android:orientation="horizontal">

            <ImageView
                android:id="@+id/widget_cover"
                android:layout_width="50dp"
                android:layout_height="50dp"
                android:layout_marginEnd="12dp"
                android:scaleType="centerCrop"
                android:visibility="gone" />

            <LinearLayout
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:orientation="vertical">

                <TextView
                    android:id="@+id/widget_title"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:ellipsize="end"
                    android:maxLines="1"
                    android:text="Halftone"
                    android:textColor="#ECE9E2"
                    android:textSize="15sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/widget_artist"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginTop="2dp"
                    android:ellipsize="end"
                    android:maxLines="1"
                    android:text="Start a song in any player"
                    android:textColor="#F0AD6B"
                    android:textSize="12.5sp" />
            </LinearLayout>

            <TextView
                android:id="@+id/widget_badge"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginStart="8dp"
                android:maxLines="1"
                android:text=""
                android:textColor="#8B9492"
                android:textSize="11sp" />
        </LinearLayout>

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="0dp"
            android:layout_weight="1"
            android:gravity="center"
            android:orientation="vertical"
            android:paddingTop="10dp"
            android:paddingBottom="10dp">

            <TextView
                android:id="@+id/widget_line_prev"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginBottom="8dp"
                android:ellipsize="end"
                android:gravity="center"
                android:maxLines="2"
                android:text=""
                android:textColor="#5AA5ACAA"
                android:textSize="13.5sp"
                android:visibility="gone" />

            <TextView
                android:id="@+id/widget_line_active"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:ellipsize="end"
                android:gravity="center"
                android:maxLines="3"
                android:text="Play any song to sync live lyrics"
                android:textColor="#ECE9E2"
                android:textSize="22sp"
                android:textStyle="bold" />

            <TextView
                android:id="@+id/widget_line_next"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="10dp"
                android:ellipsize="end"
                android:gravity="center"
                android:maxLines="2"
                android:text=""
                android:textColor="#80AFB6B4"
                android:textSize="14.5sp"
                android:visibility="gone" />

            <TextView
                android:id="@+id/widget_line_next2"
                android:layout_width="match_parent"
                android:layout_height="wrap_content"
                android:layout_marginTop="6dp"
                android:ellipsize="end"
                android:gravity="center"
                android:maxLines="1"
                android:text=""
                android:textColor="#4BA0A8A6"
                android:textSize="13sp"
                android:visibility="gone" />
        </LinearLayout>

        <LinearLayout
            android:id="@+id/widget_controls"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:gravity="center"
            android:orientation="horizontal"
            android:paddingBottom="6dp">

            <ImageButton
                android:id="@+id/widget_btn_prev"
                android:layout_width="38dp"
                android:layout_height="38dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Previous"
                android:padding="8dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_prev" />

            <ImageButton
                android:id="@+id/widget_btn_toggle"
                android:layout_width="46dp"
                android:layout_height="46dp"
                android:layout_marginStart="20dp"
                android:layout_marginEnd="20dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Play or Pause"
                android:padding="10dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_play" />

            <ImageButton
                android:id="@+id/widget_btn_next"
                android:layout_width="38dp"
                android:layout_height="38dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Next"
                android:padding="8dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_next" />
        </LinearLayout>

        <ImageView
            android:id="@+id/widget_progress"
            android:layout_width="match_parent"
            android:layout_height="9dp"
            android:scaleType="fitXY" />

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="4dp"
            android:orientation="horizontal">

            <TextView
                android:id="@+id/widget_time_elapsed"
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text="0:00"
                android:textColor="#8B9492"
                android:textSize="10.5sp" />

            <TextView
                android:id="@+id/widget_time_total"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="0:00"
                android:textColor="#8B9492"
                android:textSize="10.5sp" />
        </LinearLayout>
    </LinearLayout>
</FrameLayout>
`,
  'utf8'
);

console.log('Generated all Halftone Android Widget XML layouts, drawables & provider metadata.');

// ============================================================================
// 6. Protect JNI, Updater, Widget & MediaSession classes from R8/ProGuard stripping
// ============================================================================
const keepBlock = `
# Halftone JNI Bridge, Updater, Home Screen Widgets & Android MediaSession Service
-keep class com.saurav.halftone.** { *; }
-keepclassmembers class com.saurav.halftone.** { *; }
`;
const existingProguard = existsSync(proguardPath) ? readFileSync(proguardPath, 'utf8') : '';
if (!existingProguard.includes('com.saurav.halftone.**')) {
  writeFileSync(proguardPath, existingProguard.trimEnd() + '\n' + keepBlock, 'utf8');
  console.log('Added R8/ProGuard JNI keep rules -> gen/android/app/proguard-rules.pro');
}

// ============================================================================
// 7. Patch AndroidManifest.xml with permissions, FileProvider, Service, Widgets & deep links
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

if (!manifest.includes('HalftoneWidgetCompactProvider')) {
  const widgetReceivers = `
        <receiver
            android:name=".HalftoneWidgetCompactProvider"
            android:label="Halftone · Strip (4×1)"
            android:exported="true">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/widget_info_compact" />
        </receiver>

        <receiver
            android:name=".HalftoneWidgetMediumProvider"
            android:label="Halftone · Lyric Card (4×2)"
            android:exported="true">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
                <action android:name="com.saurav.halftone.WIDGET_PREV" />
                <action android:name="com.saurav.halftone.WIDGET_TOGGLE" />
                <action android:name="com.saurav.halftone.WIDGET_NEXT" />
                <action android:name="com.saurav.halftone.WIDGET_REFRESH" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/widget_info_medium" />
        </receiver>

        <receiver
            android:name=".HalftoneWidgetLargeProvider"
            android:label="Halftone · Full Stage (4×4)"
            android:exported="true">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/widget_info_large" />
        </receiver>
    </application>`;
  manifest = manifest.replace('</application>', widgetReceivers);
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
