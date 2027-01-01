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
const resAnimDir = join(androidAppDir, 'res', 'anim');
const resAnimatorDir = join(androidAppDir, 'res', 'animator');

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
// 3. Create Resource Directories & XML Provider Configs
// ============================================================================
for (const dir of [resXmlDir, resLayoutDir, resDrawableDir, resAnimDir, resAnimatorDir]) {
  mkdirSync(dir, { recursive: true });
}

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
// 4. Write Staggered 60 FPS ViewFlipper Lyric Transition Animations (res/anim/)
//    Eliminates text-on-text collision and awkward blank pauses.
// ============================================================================
writeFileSync(
  join(resAnimDir, 'widget_lyric_in.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<set xmlns:android="http://schemas.android.com/apk/res/android"
    android:interpolator="@android:anim/decelerate_interpolator"
    android:shareInterpolator="true"
    android:startOffset="85">
    <translate
        android:duration="340"
        android:fromYDelta="22%"
        android:toYDelta="0%" />
    <scale
        android:duration="340"
        android:fromXScale="0.90"
        android:toXScale="1.0"
        android:fromYScale="0.90"
        android:toYScale="1.0"
        android:pivotX="50%"
        android:pivotY="50%" />
    <alpha
        android:duration="290"
        android:fromAlpha="0.0"
        android:toAlpha="1.0" />
</set>
`,
  'utf8'
);

writeFileSync(
  join(resAnimDir, 'widget_lyric_out.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<set xmlns:android="http://schemas.android.com/apk/res/android"
    android:interpolator="@android:anim/accelerate_interpolator"
    android:shareInterpolator="true">
    <translate
        android:duration="200"
        android:fromYDelta="0%"
        android:toYDelta="-24%" />
    <scale
        android:duration="200"
        android:fromXScale="1.0"
        android:toXScale="0.92"
        android:fromYScale="1.0"
        android:toYScale="0.92"
        android:pivotX="50%"
        android:pivotY="50%" />
    <alpha
        android:duration="165"
        android:fromAlpha="1.0"
        android:toAlpha="0.0" />
</set>
`,
  'utf8'
);

// ============================================================================
// 5. Write 60 FPS GPU RenderThread ObjectAnimators (res/animator/)
// ============================================================================
writeFileSync(
  join(resAnimatorDir, 'widget_orb_a.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<set xmlns:android="http://schemas.android.com/apk/res/android" android:ordering="together">
    <objectAnimator
        android:propertyName="translateX"
        android:duration="9200"
        android:valueFrom="-28"
        android:valueTo="32"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
    <objectAnimator
        android:propertyName="translateY"
        android:duration="7400"
        android:valueFrom="-22"
        android:valueTo="26"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
    <objectAnimator
        android:propertyName="scaleX"
        android:duration="5600"
        android:valueFrom="0.88"
        android:valueTo="1.16"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
    <objectAnimator
        android:propertyName="scaleY"
        android:duration="5600"
        android:valueFrom="0.88"
        android:valueTo="1.16"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
</set>
`,
  'utf8'
);

writeFileSync(
  join(resAnimatorDir, 'widget_orb_b.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<set xmlns:android="http://schemas.android.com/apk/res/android" android:ordering="together">
    <objectAnimator
        android:propertyName="translateX"
        android:duration="10800"
        android:valueFrom="30"
        android:valueTo="-30"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
    <objectAnimator
        android:propertyName="translateY"
        android:duration="8100"
        android:valueFrom="24"
        android:valueTo="-24"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
    <objectAnimator
        android:propertyName="scaleX"
        android:duration="6300"
        android:valueFrom="1.14"
        android:valueTo="0.88"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
    <objectAnimator
        android:propertyName="scaleY"
        android:duration="6300"
        android:valueFrom="1.14"
        android:valueTo="0.88"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
</set>
`,
  'utf8'
);

writeFileSync(
  join(resAnimatorDir, 'widget_drift_slow.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<set xmlns:android="http://schemas.android.com/apk/res/android" android:ordering="together">
    <objectAnimator
        android:propertyName="translateY"
        android:duration="8400"
        android:valueFrom="20"
        android:valueTo="-20"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
    <objectAnimator
        android:propertyName="translateX"
        android:duration="11200"
        android:valueFrom="-12"
        android:valueTo="12"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
</set>
`,
  'utf8'
);

writeFileSync(
  join(resAnimatorDir, 'widget_drift_mid.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<set xmlns:android="http://schemas.android.com/apk/res/android" android:ordering="together">
    <objectAnimator
        android:propertyName="translateY"
        android:duration="5600"
        android:valueFrom="28"
        android:valueTo="-28"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
    <objectAnimator
        android:propertyName="translateX"
        android:duration="7300"
        android:valueFrom="14"
        android:valueTo="-14"
        android:valueType="floatType"
        android:repeatCount="infinite"
        android:repeatMode="reverse"
        android:interpolator="@android:interpolator/accelerate_decelerate" />
</set>
`,
  'utf8'
);

// Counter-phased independent star twinkles
writeFileSync(
  join(resAnimatorDir, 'widget_twinkle_a.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<objectAnimator xmlns:android="http://schemas.android.com/apk/res/android"
    android:propertyName="fillAlpha"
    android:duration="2300"
    android:valueFrom="0.18"
    android:valueTo="0.92"
    android:valueType="floatType"
    android:repeatCount="infinite"
    android:repeatMode="reverse"
    android:interpolator="@android:interpolator/accelerate_decelerate" />
`,
  'utf8'
);

writeFileSync(
  join(resAnimatorDir, 'widget_twinkle_b.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<objectAnimator xmlns:android="http://schemas.android.com/apk/res/android"
    android:propertyName="fillAlpha"
    android:duration="3100"
    android:valueFrom="0.88"
    android:valueTo="0.15"
    android:valueType="floatType"
    android:repeatCount="infinite"
    android:repeatMode="reverse"
    android:interpolator="@android:interpolator/accelerate_decelerate" />
`,
  'utf8'
);

const eqDurations = [480, 650, 410, 720, 540];
const eqFroms = [0.20, 0.36, 0.16, 0.30, 0.24];
const eqTos = [0.96, 0.86, 1.00, 0.90, 0.94];
for (let i = 0; i < 5; i++) {
  writeFileSync(
    join(resAnimatorDir, `widget_eq_bar${i + 1}.xml`),
    `<?xml version="1.0" encoding="utf-8"?>
<objectAnimator xmlns:android="http://schemas.android.com/apk/res/android"
    android:propertyName="scaleY"
    android:duration="${eqDurations[i]}"
    android:valueFrom="${eqFroms[i]}"
    android:valueTo="${eqTos[i]}"
    android:valueType="floatType"
    android:repeatCount="infinite"
    android:repeatMode="reverse"
    android:interpolator="@android:interpolator/accelerate_decelerate" />
`,
    'utf8'
  );
}

// ============================================================================
// 6. Write 60 FPS Radial-Gradient Bokeh & Multi-Depth Sparkle AVDs
//    Square 360x360 fills 4x2, 4x3, and 4x4 completely with zero dead bands.
// ============================================================================
const circlePath = (cx, cy, r) =>
  `M${(cx - r).toFixed(1)},${cy.toFixed(1)} a${r.toFixed(1)},${r.toFixed(1)} 0 1,0 ${(r * 2).toFixed(1)},0 a${r.toFixed(1)},${r.toFixed(1)} 0 1,0 ${(-r * 2).toFixed(1)},0`;
const starPath = (cx, cy, r) => {
  const k = r * 0.20;
  return `M${cx},${cy - r} L${cx + k},${cy - k} L${cx + r},${cy} L${cx + k},${cy + k} L${cx},${cy + r} L${cx - k},${cy + k} L${cx - r},${cy} L${cx - k},${cy - k} Z`;
};

const sqSlowMotes = [
  circlePath(28, 32, 1.6), circlePath(106, 22, 1.3), circlePath(188, 28, 1.5),
  circlePath(276, 24, 1.7), circlePath(336, 46, 1.4), circlePath(42, 112, 1.5),
  circlePath(324, 118, 1.8), circlePath(24, 206, 1.4), circlePath(334, 214, 1.6),
  circlePath(56, 294, 1.7), circlePath(142, 328, 1.4), circlePath(232, 336, 1.6),
  circlePath(318, 304, 1.8), circlePath(184, 344, 1.3), circlePath(78, 66, 1.4),
  circlePath(292, 72, 1.5),
].join(' ');

const sqMidMotes = [
  circlePath(54, 52, 2.0), circlePath(146, 44, 1.5), circlePath(248, 48, 1.9),
  circlePath(312, 86, 1.6), circlePath(34, 162, 1.8), circlePath(328, 168, 1.9),
  circlePath(68, 248, 1.7), circlePath(298, 256, 2.0), circlePath(112, 308, 1.6),
  circlePath(252, 312, 1.8), circlePath(184, 72, 1.3), circlePath(176, 288, 1.4),
].join(' ');

const sqStarsA = [
  starPath(46, 48, 5.4),
  starPath(314, 62, 5.8),
  starPath(54, 292, 5.0),
  starPath(292, 276, 5.6),
].join(' ');

const sqStarsB = [
  starPath(148, 32, 4.4),
  starPath(236, 322, 4.6),
  starPath(326, 184, 4.2),
  starPath(32, 182, 4.2),
].join(' ');

writeFileSync(
  join(resDrawableDir, 'widget_particles_sq_vec.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="360dp"
    android:height="360dp"
    android:viewportWidth="360"
    android:viewportHeight="360">

    <!-- True feathered RadialGradient bokeh orb A (zero hard edges!) -->
    <group android:name="orb_a" android:pivotX="115" android:pivotY="115">
        <path android:pathData="${circlePath(115, 115, 96)}">
            <aapt:attr name="android:fillColor">
                <gradient
                    android:type="radial"
                    android:centerX="115"
                    android:centerY="115"
                    android:gradientRadius="96"
                    android:startColor="#28FFF2DE"
                    android:centerColor="#0EFFF2DE"
                    android:endColor="#00FFF2DE" />
            </aapt:attr>
        </path>
    </group>

    <!-- True feathered RadialGradient bokeh orb B -->
    <group android:name="orb_b" android:pivotX="248" android:pivotY="242">
        <path android:pathData="${circlePath(248, 242, 104)}">
            <aapt:attr name="android:fillColor">
                <gradient
                    android:type="radial"
                    android:centerX="248"
                    android:centerY="242"
                    android:gradientRadius="104"
                    android:startColor="#24DCEEFF"
                    android:centerColor="#0CDCEEFF"
                    android:endColor="#00DCEEFF" />
            </aapt:attr>
        </path>
    </group>

    <group android:name="layer_slow">
        <path
            android:name="slow_motes"
            android:fillColor="#E9EEF5"
            android:fillAlpha="0.38"
            android:pathData="${sqSlowMotes}" />
        <path
            android:name="stars_b"
            android:fillColor="#E6F0FF"
            android:fillAlpha="0.72"
            android:pathData="${sqStarsB}" />
    </group>

    <group android:name="layer_mid">
        <path
            android:name="mid_motes"
            android:fillColor="#FFF0D8"
            android:fillAlpha="0.54"
            android:pathData="${sqMidMotes}" />
        <path
            android:name="stars_a"
            android:fillColor="#FFFAF0"
            android:fillAlpha="0.80"
            android:pathData="${sqStarsA}" />
    </group>
</vector>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_anim_particles_sq.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<animated-vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:drawable="@drawable/widget_particles_sq_vec">
    <target android:name="orb_a" android:animation="@animator/widget_orb_a" />
    <target android:name="orb_b" android:animation="@animator/widget_orb_b" />
    <target android:name="layer_slow" android:animation="@animator/widget_drift_slow" />
    <target android:name="layer_mid" android:animation="@animator/widget_drift_mid" />
    <target android:name="stars_a" android:animation="@animator/widget_twinkle_a" />
    <target android:name="stars_b" android:animation="@animator/widget_twinkle_b" />
</animated-vector>
`,
  'utf8'
);

// Wide 360x100 particle vector for the 4x1 Compact strip
const wideMotes = [
  circlePath(26, 22, 1.5), circlePath(88, 72, 1.4), circlePath(154, 18, 1.6),
  circlePath(222, 78, 1.5), circlePath(292, 24, 1.7), circlePath(338, 68, 1.4),
  circlePath(56, 52, 1.3), circlePath(264, 58, 1.5),
].join(' ');
const wideStars = [
  starPath(42, 28, 4.4),
  starPath(318, 30, 4.6),
  starPath(188, 80, 4.0),
].join(' ');

writeFileSync(
  join(resDrawableDir, 'widget_particles_wide_vec.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:aapt="http://schemas.android.com/aapt"
    android:width="360dp"
    android:height="100dp"
    android:viewportWidth="360"
    android:viewportHeight="100">

    <group android:name="orb_a" android:pivotX="120" android:pivotY="50">
        <path android:pathData="${circlePath(120, 50, 62)}">
            <aapt:attr name="android:fillColor">
                <gradient
                    android:type="radial"
                    android:centerX="120"
                    android:centerY="50"
                    android:gradientRadius="62"
                    android:startColor="#26FFF2DE"
                    android:centerColor="#0CFFF2DE"
                    android:endColor="#00FFF2DE" />
            </aapt:attr>
        </path>
    </group>

    <group android:name="layer_mid">
        <path
            android:name="wide_motes"
            android:fillColor="#FFF0D8"
            android:fillAlpha="0.50"
            android:pathData="${wideMotes}" />
        <path
            android:name="stars_a"
            android:fillColor="#FFFAF0"
            android:fillAlpha="0.78"
            android:pathData="${wideStars}" />
    </group>
</vector>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_anim_particles_wide.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<animated-vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:drawable="@drawable/widget_particles_wide_vec">
    <target android:name="orb_a" android:animation="@animator/widget_orb_a" />
    <target android:name="layer_mid" android:animation="@animator/widget_drift_mid" />
    <target android:name="stars_a" android:animation="@animator/widget_twinkle_a" />
</animated-vector>
`,
  'utf8'
);

// 60 FPS animated 5-bar equalizer
writeFileSync(
  join(resDrawableDir, 'widget_eq_vec.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="16dp"
    android:viewportWidth="24"
    android:viewportHeight="16">
    <group android:name="bar1" android:pivotX="3" android:pivotY="15">
        <path android:fillColor="#F0AD6B" android:pathData="M2,2 h2.2 v13 h-2.2 z" />
    </group>
    <group android:name="bar2" android:pivotX="7.5" android:pivotY="15">
        <path android:fillColor="#F0AD6B" android:pathData="M6.4,2 h2.2 v13 h-2.2 z" />
    </group>
    <group android:name="bar3" android:pivotX="12" android:pivotY="15">
        <path android:fillColor="#F0AD6B" android:pathData="M10.9,2 h2.2 v13 h-2.2 z" />
    </group>
    <group android:name="bar4" android:pivotX="16.5" android:pivotY="15">
        <path android:fillColor="#F0AD6B" android:pathData="M15.4,2 h2.2 v13 h-2.2 z" />
    </group>
    <group android:name="bar5" android:pivotX="21" android:pivotY="15">
        <path android:fillColor="#F0AD6B" android:pathData="M19.8,2 h2.2 v13 h-2.2 z" />
    </group>
</vector>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_anim_eq.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<animated-vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:drawable="@drawable/widget_eq_vec">
    <target android:name="bar1" android:animation="@animator/widget_eq_bar1" />
    <target android:name="bar2" android:animation="@animator/widget_eq_bar2" />
    <target android:name="bar3" android:animation="@animator/widget_eq_bar3" />
    <target android:name="bar4" android:animation="@animator/widget_eq_bar4" />
    <target android:name="bar5" android:animation="@animator/widget_eq_bar5" />
</animated-vector>
`,
  'utf8'
);

// ============================================================================
// 7. Write Widget Card & Control Button Drawables
// ============================================================================
writeFileSync(
  join(resDrawableDir, 'widget_bg_amoled.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#FF000000" />
    <stroke android:width="1dp" android:color="#22FFFFFF" />
    <corners android:radius="24dp" />
</shape>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_bg_glass.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#D60D0F13" />
    <stroke android:width="1dp" android:color="#30FFFFFF" />
    <corners android:radius="24dp" />
</shape>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_bg_clear.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#40000000" />
    <stroke android:width="1dp" android:color="#1AFFFFFF" />
    <corners android:radius="24dp" />
</shape>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_btn_bg.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="oval">
    <solid android:color="#18FFFFFF" />
    <stroke android:width="1dp" android:color="#1AFFFFFF" />
</shape>
`,
  'utf8'
);

writeFileSync(
  join(resDrawableDir, 'widget_btn_primary_bg.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#2EFFFFFF" />
    <stroke android:width="1dp" android:color="#3DFFFFFF" />
    <corners android:radius="999dp" />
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
    <path android:fillColor="#FFF9F2" android:pathData="M8,5.14v13.72L19,12L8,5.14z" />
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
    <path android:fillColor="#FFF9F2" android:pathData="M6,5h4v14H6V5zM14,5h4v14h-4V5z" />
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
    <path android:fillColor="#C6CECC" android:pathData="M6,6h2v12H6V6zM9.5,12l8.5,6V6l-8.5,6z" />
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
    <path android:fillColor="#C6CECC" android:pathData="M6,18l8.5,-6L6,6v12zM16,6v12h2V6h-2z" />
</vector>
`,
  'utf8'
);

// ============================================================================
// 8. Write 3 Cinema-Polished Animated RemoteViews Layouts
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
        android:id="@+id/widget_aura_bg"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:scaleType="fitXY"
        android:visibility="gone" />

    <ProgressBar
        android:id="@+id/widget_anim_bg"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:indeterminate="true"
        android:indeterminateOnly="true"
        android:minWidth="0dp"
        android:maxWidth="2000dp"
        android:minHeight="0dp"
        android:maxHeight="2000dp"
        android:indeterminateDrawable="@drawable/widget_anim_particles_wide"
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

                <ViewFlipper
                    android:id="@+id/widget_lyric_flipper"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:inAnimation="@anim/widget_lyric_in"
                    android:outAnimation="@anim/widget_lyric_out"
                    android:animateFirstView="false">

                    <TextView
                        android:id="@+id/widget_line_active_0"
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:ellipsize="end"
                        android:maxLines="2"
                        android:shadowColor="#40FFFFFF"
                        android:shadowDx="0"
                        android:shadowDy="0"
                        android:shadowRadius="8"
                        android:text="Play any song to sync live lyrics"
                        android:textColor="#F2EFE9"
                        android:textSize="15sp"
                        android:textStyle="bold" />

                    <TextView
                        android:id="@+id/widget_line_active_1"
                        android:layout_width="match_parent"
                        android:layout_height="wrap_content"
                        android:ellipsize="end"
                        android:maxLines="2"
                        android:shadowColor="#40FFFFFF"
                        android:shadowDx="0"
                        android:shadowDy="0"
                        android:shadowRadius="8"
                        android:text=""
                        android:textColor="#F2EFE9"
                        android:textSize="15sp"
                        android:textStyle="bold" />
                </ViewFlipper>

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
                android:layout_width="40dp"
                android:layout_height="34dp"
                android:layout_marginStart="8dp"
                android:background="@drawable/widget_btn_primary_bg"
                android:contentDescription="Play or Pause"
                android:padding="7dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_play" />
        </LinearLayout>

        <ImageView
            android:id="@+id/widget_progress"
            android:layout_width="match_parent"
            android:layout_height="10dp"
            android:layout_marginTop="3dp"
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
        android:id="@+id/widget_aura_bg"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:scaleType="fitXY"
        android:visibility="gone" />

    <ProgressBar
        android:id="@+id/widget_anim_bg"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:indeterminate="true"
        android:indeterminateOnly="true"
        android:minWidth="0dp"
        android:maxWidth="2000dp"
        android:minHeight="0dp"
        android:maxHeight="2000dp"
        android:indeterminateDrawable="@drawable/widget_anim_particles_sq"
        android:visibility="gone" />

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:orientation="vertical"
        android:paddingStart="16dp"
        android:paddingEnd="16dp"
        android:paddingTop="13dp"
        android:paddingBottom="11dp">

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
                    android:textColor="#F2EFE9"
                    android:textSize="13.5sp"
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

            <ProgressBar
                android:id="@+id/widget_anim_eq"
                android:layout_width="22dp"
                android:layout_height="15dp"
                android:layout_marginStart="8dp"
                android:indeterminate="true"
                android:indeterminateOnly="true"
                android:minWidth="0dp"
                android:maxWidth="64dp"
                android:minHeight="0dp"
                android:maxHeight="64dp"
                android:indeterminateDrawable="@drawable/widget_anim_eq"
                android:visibility="gone" />
        </LinearLayout>

        <ViewFlipper
            android:id="@+id/widget_lyric_flipper"
            android:layout_width="match_parent"
            android:layout_height="0dp"
            android:layout_weight="1"
            android:inAnimation="@anim/widget_lyric_in"
            android:outAnimation="@anim/widget_lyric_out"
            android:animateFirstView="false">

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="match_parent"
                android:gravity="center"
                android:orientation="vertical"
                android:paddingTop="4dp"
                android:paddingBottom="4dp">

                <TextView
                    android:id="@+id/widget_line_active_0"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:lineSpacingMultiplier="1.12"
                    android:maxLines="3"
                    android:shadowColor="#48FFFFFF"
                    android:shadowDx="0"
                    android:shadowDy="0"
                    android:shadowRadius="11"
                    android:text="Play any song to sync live lyrics"
                    android:textColor="#F2EFE9"
                    android:textSize="22sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/widget_line_next_0"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginTop="6dp"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:maxLines="2"
                    android:text=""
                    android:textColor="#94BAC0BE"
                    android:textSize="13.5sp"
                    android:visibility="gone" />
            </LinearLayout>

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="match_parent"
                android:gravity="center"
                android:orientation="vertical"
                android:paddingTop="4dp"
                android:paddingBottom="4dp">

                <TextView
                    android:id="@+id/widget_line_active_1"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:lineSpacingMultiplier="1.12"
                    android:maxLines="3"
                    android:shadowColor="#48FFFFFF"
                    android:shadowDx="0"
                    android:shadowDy="0"
                    android:shadowRadius="11"
                    android:text=""
                    android:textColor="#F2EFE9"
                    android:textSize="22sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/widget_line_next_1"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginTop="6dp"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:maxLines="2"
                    android:text=""
                    android:textColor="#94BAC0BE"
                    android:textSize="13.5sp"
                    android:visibility="gone" />
            </LinearLayout>
        </ViewFlipper>

        <LinearLayout
            android:id="@+id/widget_controls"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:gravity="center"
            android:orientation="horizontal"
            android:paddingBottom="6dp">

            <ImageButton
                android:id="@+id/widget_btn_prev"
                android:layout_width="36dp"
                android:layout_height="36dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Previous"
                android:padding="8dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_prev" />

            <ImageButton
                android:id="@+id/widget_btn_toggle"
                android:layout_width="56dp"
                android:layout_height="38dp"
                android:layout_marginStart="14dp"
                android:layout_marginEnd="14dp"
                android:background="@drawable/widget_btn_primary_bg"
                android:contentDescription="Play or Pause"
                android:padding="8dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_play" />

            <ImageButton
                android:id="@+id/widget_btn_next"
                android:layout_width="36dp"
                android:layout_height="36dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Next"
                android:padding="8dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_next" />
        </LinearLayout>

        <ImageView
            android:id="@+id/widget_progress"
            android:layout_width="match_parent"
            android:layout_height="12dp"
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
        android:id="@+id/widget_aura_bg"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:scaleType="fitXY"
        android:visibility="gone" />

    <ProgressBar
        android:id="@+id/widget_anim_bg"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:indeterminate="true"
        android:indeterminateOnly="true"
        android:minWidth="0dp"
        android:maxWidth="2000dp"
        android:minHeight="0dp"
        android:maxHeight="2000dp"
        android:indeterminateDrawable="@drawable/widget_anim_particles_sq"
        android:visibility="gone" />

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:orientation="vertical"
        android:padding="18dp">

        <LinearLayout
            android:id="@+id/widget_header"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:gravity="center_vertical"
            android:orientation="horizontal">

            <ImageView
                android:id="@+id/widget_cover"
                android:layout_width="48dp"
                android:layout_height="48dp"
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
                    android:textColor="#F2EFE9"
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

            <ProgressBar
                android:id="@+id/widget_anim_eq"
                android:layout_width="24dp"
                android:layout_height="16dp"
                android:layout_marginStart="8dp"
                android:indeterminate="true"
                android:indeterminateOnly="true"
                android:minWidth="0dp"
                android:maxWidth="64dp"
                android:minHeight="0dp"
                android:maxHeight="64dp"
                android:indeterminateDrawable="@drawable/widget_anim_eq"
                android:visibility="gone" />
        </LinearLayout>

        <ViewFlipper
            android:id="@+id/widget_lyric_flipper"
            android:layout_width="match_parent"
            android:layout_height="0dp"
            android:layout_weight="1"
            android:inAnimation="@anim/widget_lyric_in"
            android:outAnimation="@anim/widget_lyric_out"
            android:animateFirstView="false">

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="match_parent"
                android:gravity="center"
                android:orientation="vertical"
                android:paddingTop="8dp"
                android:paddingBottom="8dp">

                <TextView
                    android:id="@+id/widget_line_prev_0"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginBottom="8dp"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:maxLines="2"
                    android:text=""
                    android:textColor="#5AA5ACAA"
                    android:textSize="14sp"
                    android:visibility="gone" />

                <TextView
                    android:id="@+id/widget_line_active_0"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:lineSpacingMultiplier="1.12"
                    android:maxLines="4"
                    android:shadowColor="#48FFFFFF"
                    android:shadowDx="0"
                    android:shadowDy="0"
                    android:shadowRadius="12"
                    android:text="Play any song to sync live lyrics"
                    android:textColor="#F2EFE9"
                    android:textSize="28sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/widget_line_next_0"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginTop="10dp"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:maxLines="2"
                    android:text=""
                    android:textColor="#94BAC0BE"
                    android:textSize="15.5sp"
                    android:visibility="gone" />

                <TextView
                    android:id="@+id/widget_line_next2_0"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginTop="6dp"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:maxLines="1"
                    android:text=""
                    android:textColor="#4BA0A8A6"
                    android:textSize="13.5sp"
                    android:visibility="gone" />
            </LinearLayout>

            <LinearLayout
                android:layout_width="match_parent"
                android:layout_height="match_parent"
                android:gravity="center"
                android:orientation="vertical"
                android:paddingTop="8dp"
                android:paddingBottom="8dp">

                <TextView
                    android:id="@+id/widget_line_prev_1"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginBottom="8dp"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:maxLines="2"
                    android:text=""
                    android:textColor="#5AA5ACAA"
                    android:textSize="14sp"
                    android:visibility="gone" />

                <TextView
                    android:id="@+id/widget_line_active_1"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:lineSpacingMultiplier="1.12"
                    android:maxLines="4"
                    android:shadowColor="#48FFFFFF"
                    android:shadowDx="0"
                    android:shadowDy="0"
                    android:shadowRadius="12"
                    android:text=""
                    android:textColor="#F2EFE9"
                    android:textSize="28sp"
                    android:textStyle="bold" />

                <TextView
                    android:id="@+id/widget_line_next_1"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginTop="10dp"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:maxLines="2"
                    android:text=""
                    android:textColor="#94BAC0BE"
                    android:textSize="15.5sp"
                    android:visibility="gone" />

                <TextView
                    android:id="@+id/widget_line_next2_1"
                    android:layout_width="match_parent"
                    android:layout_height="wrap_content"
                    android:layout_marginTop="6dp"
                    android:ellipsize="end"
                    android:gravity="center"
                    android:maxLines="1"
                    android:text=""
                    android:textColor="#4BA0A8A6"
                    android:textSize="13.5sp"
                    android:visibility="gone" />
            </LinearLayout>
        </ViewFlipper>

        <LinearLayout
            android:id="@+id/widget_controls"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:gravity="center"
            android:orientation="horizontal"
            android:paddingBottom="8dp">

            <ImageButton
                android:id="@+id/widget_btn_prev"
                android:layout_width="40dp"
                android:layout_height="40dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Previous"
                android:padding="9dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_prev" />

            <ImageButton
                android:id="@+id/widget_btn_toggle"
                android:layout_width="64dp"
                android:layout_height="42dp"
                android:layout_marginStart="16dp"
                android:layout_marginEnd="16dp"
                android:background="@drawable/widget_btn_primary_bg"
                android:contentDescription="Play or Pause"
                android:padding="9dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_play" />

            <ImageButton
                android:id="@+id/widget_btn_next"
                android:layout_width="40dp"
                android:layout_height="40dp"
                android:background="@drawable/widget_btn_bg"
                android:contentDescription="Next"
                android:padding="9dp"
                android:scaleType="fitCenter"
                android:src="@drawable/ic_widget_next" />
        </LinearLayout>

        <ImageView
            android:id="@+id/widget_progress"
            android:layout_width="match_parent"
            android:layout_height="13dp"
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

console.log('Generated cinema-grade 60 FPS radial bokeh AVDs, staggered ViewFlipper anims & widget layouts.');

// ============================================================================
// 9. Protect JNI, Updater, Widget & MediaSession classes from R8/ProGuard stripping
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
// 10. Patch AndroidManifest.xml with permissions, FileProvider, Service, Widgets & deep links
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
