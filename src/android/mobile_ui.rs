/// Injected into the Android WebView before Halftone's ui/ scripts run.
/// Provides native full-screen phone ergonomics, True AMOLED #000000 black option,
/// native Gyroscope 3D motion controls, Android Home Screen Widget settings & pin buttons,
/// 7-tab Liquid Glass bottom dock, floating tap-to-reveal deck, full-width search sheet,
/// safe-area insets, and live update progress.
pub const ANDROID_INIT_SCRIPT: &str = r#"
(() => {
  if (window.__HALFTONE_ANDROID_INIT__) return;
  window.__HALFTONE_ANDROID_INIT__ = true;

  // 1. Cap DPR at 2.0 for buttery 60 FPS WebGL dot-matrix rendering on 3x OLED phone screens
  try {
    const rawDpr = window.devicePixelRatio || 1;
    if (rawDpr > 2) {
      Object.defineProperty(window, 'devicePixelRatio', {
        get: () => 2,
        configurable: true,
      });
    }
  } catch (_) {}

  function applyInsets(insets) {
    const root = document.documentElement;
    if (!root || !insets) return;
    const top = Math.max(Number(insets.top) || 0, 32);
    const bottom = Math.max(Number(insets.bottom) || 0, 18);
    const left = Math.max(Number(insets.left) || 0, 0);
    const right = Math.max(Number(insets.right) || 0, 0);
    root.style.setProperty('--sat', `${top}px`);
    root.style.setProperty('--sab', `${bottom}px`);
    root.style.setProperty('--sal', `${left}px`);
    root.style.setProperty('--sar', `${right}px`);
  }

  function applyAmoledClass() {
    const on = localStorage.amoled !== '0';
    document.documentElement.classList.toggle('amoled', on);
    if (document.body) document.body.classList.toggle('amoled', on);
  }

  function injectHead() {
    const head = document.head || document.documentElement;
    if (!head) return;

    let vp = document.querySelector('meta[name="viewport"]');
    if (!vp) {
      vp = document.createElement('meta');
      vp.name = 'viewport';
      head.appendChild(vp);
    }
    vp.content = 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover';

    if (!document.getElementById('halftone-android-css')) {
      const style = document.createElement('style');
      style.id = 'halftone-android-css';
      style.textContent = `
        :root {
          --sat: 38px;
          --sab: 20px;
          --sal: 0px;
          --sar: 0px;
        }
        * {
          box-sizing: border-box;
        }
        html, body {
          overscroll-behavior: none !important;
          -webkit-tap-highlight-color: transparent !important;
          -webkit-touch-callout: none !important;
          touch-action: manipulation;
          width: 100vw;
          height: 100dvh;
          overflow: hidden;
        }

        /* ==============================================================
           TRUE AMOLED BLACK (#000000) THEME OVERRIDES
           ============================================================== */
        html.amoled,
        body.amoled {
          --bg: #000000 !important;
          background-color: #000000 !important;
        }
        body.amoled #prints,
        body.amoled #settings,
        body.amoled #settings .top,
        body.amoled #share,
        body.amoled #home canvas,
        body.amoled #cover-small {
          background-color: #000000 !important;
          background: #000000 !important;
        }
        body.amoled #home {
          background: radial-gradient(90vw 420px at 50% 0, color-mix(in srgb, var(--glow) 9%, transparent), transparent), linear-gradient(180deg, rgba(0, 0, 0, 0.72), #000000 72%) !important;
        }
        body.amoled #shade {
          background: linear-gradient(transparent, #000000 48%) !important;
        }
        body.amoled header {
          background: linear-gradient(#000000 68%, transparent) !important;
        }
        body.amoled nav,
        body.amoled #drop,
        body.amoled:not(.at-home) #deck,
        body.amoled.at-home #deck,
        body.amoled #ht-android-banner,
        body.amoled #ht-focus-exit {
          background: rgba(0, 0, 0, 0.86) !important;
          border-color: rgba(255, 255, 255, 0.11) !important;
        }

        body[data-shown="kinetic"] #song,
        body[data-shown="kinetic"] #shelf {
          opacity: 0 !important;
          pointer-events: none !important;
        }

        [data-win], .ht-desktop-only {
          display: none !important;
        }

        /* ==============================================================
           PHONE TOP BAR
           ============================================================== */
        @media (max-width: 768px) {
          header {
            position: fixed !important;
            inset: 0 0 auto 0 !important;
            height: auto !important;
            padding: calc(var(--sat) + 6px) max(12px, var(--sar)) 8px max(12px, var(--sal)) !important;
            display: flex !important;
            align-items: center !important;
            gap: 8px !important;
            background: linear-gradient(rgba(5, 6, 7, 0.88) 72%, transparent) !important;
            z-index: 25 !important;
          }
          header .from {
            display: flex !important;
            align-items: center !important;
            gap: 6px !important;
            max-width: 24vw !important;
            flex: 0 1 auto !important;
          }
          #meter {
            width: 16px !important;
            height: 16px !important;
          }
          #source {
            font-size: 11.5px !important;
          }
          #search {
            flex: 1 1 auto !important;
            min-width: 0 !important;
            height: 38px !important;
            position: relative !important;
            background: rgba(255, 255, 255, 0.06) !important;
            border: 1px solid rgba(255, 255, 255, 0.09) !important;
            border-radius: 999px !important;
            padding: 0 12px !important;
          }
          #search.on {
            background: rgba(12, 14, 18, 0.96) !important;
            border-color: color-mix(in srgb, var(--accent) 45%, transparent) !important;
          }
          #search .ask {
            justify-content: flex-start !important;
            gap: 8px !important;
            width: 100% !important;
            height: 100% !important;
          }
          #ask {
            width: 100% !important;
            min-width: 0 !important;
            font-size: 13.5px !important;
            padding-right: 26px !important;
          }
          #clear {
            right: 4px !important;
            top: 1px !important;
            width: 34px !important;
            height: 34px !important;
          }
          #drop {
            position: fixed !important;
            left: 12px !important;
            right: 12px !important;
            top: calc(var(--sat) + 56px) !important;
            width: auto !important;
            border-radius: 18px !important;
            background: rgba(10, 11, 14, 0.95) !important;
            backdrop-filter: blur(24px) !important;
            -webkit-backdrop-filter: blur(24px) !important;
            border: 1px solid rgba(255, 255, 255, 0.12) !important;
            box-shadow: 0 24px 64px rgba(0, 0, 0, 0.85) !important;
            overflow: hidden !important;
            z-index: 40 !important;
          }
          #search.on #drop {
            clip-path: inset(0 0 0 0 round 18px) !important;
            opacity: 1 !important;
            visibility: visible !important;
          }
          #answers {
            max-height: 58dvh !important;
          }
          #answers [role=option] {
            padding: 10px 14px !important;
          }

          .win {
            display: flex !important;
            align-items: center !important;
            height: auto !important;
            flex: none !important;
          }
          #gear {
            width: 40px !important;
            height: 40px !important;
            margin: 0 !important;
            padding: 0 !important;
            border-radius: 999px !important;
            display: grid !important;
            place-items: center !important;
            background: rgba(255, 255, 255, 0.06) !important;
            border: 1px solid rgba(255, 255, 255, 0.09) !important;
          }
          #gear svg {
            height: 15px !important;
            width: auto !important;
          }
          #ripple {
            bottom: -10px !important;
            height: 14px !important;
          }

          /* ==============================================================
             FLOATING LIQUID GLASS BOTTOM NAVIGATION DOCK (All 7 Views)
             ============================================================== */
          nav {
            --nav-w: min(44px, calc((100vw - 36px) / 7));
            position: fixed !important;
            left: 50% !important;
            bottom: calc(var(--sab) + 10px) !important;
            transform: translateX(-50%) !important;
            margin: 0 !important;
            padding: 4px !important;
            display: flex !important;
            align-items: center !important;
            border-radius: 999px !important;
            background: rgba(14, 15, 19, 0.80) !important;
            backdrop-filter: blur(22px) !important;
            -webkit-backdrop-filter: blur(22px) !important;
            border: 1px solid rgba(255, 255, 255, 0.13) !important;
            box-shadow: 0 12px 36px rgba(0, 0, 0, 0.65) !important;
            z-index: 30 !important;
            transition: transform 0.45s cubic-bezier(.16, 1, .3, 1), opacity 0.35s !important;
          }
          nav button {
            width: var(--nav-w) !important;
            height: 40px !important;
            border-radius: 999px !important;
            position: relative !important;
            z-index: 1 !important;
          }
          nav::before {
            inset: 4px auto 4px 4px !important;
            width: var(--nav-w) !important;
            height: 40px !important;
            border-radius: 999px !important;
            transform: translateX(calc(var(--at, 0) * var(--nav-w))) !important;
          }
          body.zen nav,
          body:has(#search.on) nav {
            opacity: 0 !important;
            pointer-events: none !important;
            transform: translate(-50%, calc(100% + var(--sab) + 28px)) !important;
          }

          /* ==============================================================
             SONG LABEL & STATUS NOTE
             ============================================================== */
          #song {
            left: 18px !important;
            right: 18px !important;
            bottom: calc(var(--sab) + 70px) !important;
            max-width: calc(100vw - 36px) !important;
            text-align: center !important;
          }
          #song h1 {
            font-size: 16px !important;
          }
          #song p {
            font-size: 13px !important;
          }
          #note {
            left: 18px !important;
            right: 18px !important;
            top: calc(var(--sat) + 60px) !important;
            max-width: none !important;
            text-align: center !important;
            font-size: 12.5px !important;
          }
          #zen-tip {
            bottom: calc(var(--sab) + 24px) !important;
            padding: 0 24px !important;
            font-size: 12.5px !important;
          }

          /* ==============================================================
             FLOATING TAP-TO-REVEAL PLAYER DECK
             ============================================================== */
          body:not(.at-home) #deck {
            position: fixed !important;
            left: 14px !important;
            right: 14px !important;
            top: auto !important;
            bottom: calc(var(--sab) + 70px) !important;
            width: auto !important;
            max-width: 440px !important;
            margin: 0 auto !important;
            padding: 16px 18px 14px !important;
            border-radius: 22px !important;
            background: rgba(12, 13, 17, 0.88) !important;
            backdrop-filter: blur(26px) !important;
            -webkit-backdrop-filter: blur(26px) !important;
            border: 1px solid rgba(255, 255, 255, 0.13) !important;
            box-shadow: 0 18px 48px rgba(0, 0, 0, 0.78) !important;
            z-index: 28 !important;
            transform: none !important;
          }
          body.zen #deck {
            bottom: calc(var(--sab) + 20px) !important;
          }
          body:not(.at-home) #deck h2 {
            font-size: 17px !important;
          }
          body:not(.at-home) #deck p {
            font-size: 13px !important;
          }
          body:not(.at-home) .keys {
            margin: 10px 0 8px !important;
            gap: 4px !important;
          }
          body:not(.at-home) .keys #toggle,
          body:not(.at-home) #key {
            width: 112px !important;
            height: 54px !important;
          }
          #shade {
            height: 260px !important;
          }

          body.at-home #deck {
            position: fixed !important;
            left: 12px !important;
            right: 12px !important;
            bottom: calc(var(--sab) + 66px) !important;
            width: auto !important;
            padding: 10px 12px !important;
            border-radius: 18px !important;
            background: rgba(14, 15, 19, 0.90) !important;
            backdrop-filter: blur(22px) !important;
            -webkit-backdrop-filter: blur(22px) !important;
            border: 1px solid rgba(255, 255, 255, 0.12) !important;
            grid-template: auto auto / auto 1fr auto !important;
            column-gap: 10px !important;
            align-items: center !important;
            z-index: 24 !important;
          }
          body.at-home #cover-key {
            width: 44px !important;
            height: 44px !important;
            border-radius: 10px !important;
            overflow: hidden !important;
          }
          body.at-home #cover-small {
            width: 44px !important;
            height: 44px !important;
          }
          body.at-home #deck :is(h2, p) {
            grid-column: 2 !important;
            margin-left: 0 !important;
          }
          body.at-home #deck h2 {
            font-size: 14px !important;
          }
          body.at-home #deck p {
            font-size: 12px !important;
          }
          body.at-home .keys {
            grid-area: 1 / 3 / 3 / 4 !important;
            gap: 0 !important;
          }
          body.at-home .keys #toggle,
          body.at-home #key {
            width: 72px !important;
            height: 40px !important;
          }
          body.at-home .keys button:is(#shuffle, #repeat, #prev) {
            display: none !important;
          }
          body.at-home .strip,
          body.at-home .vol {
            display: none !important;
          }

          /* ==============================================================
             HOME & SONG PRINTS PAGES
             ============================================================== */
          #home, #prints {
            inset: 0 !important;
            padding: calc(var(--sat) + 64px) 16px calc(var(--sab) + 175px) !important;
          }
          #hero {
            min-height: 220px !important;
            max-width: none !important;
          }
          #onair {
            font-size: clamp(26px, 8vw, 40px) !important;
          }
          #home .record {
            flex: 0 0 156px !important;
          }
          .record canvas {
            width: 156px !important;
            height: 156px !important;
          }
          #wall .items {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            gap: 16px !important;
          }
          #easel {
            grid-template-columns: 1fr !important;
            gap: 16px !important;
          }
          #print {
            max-width: 280px !important;
            margin: 0 auto !important;
          }

          /* ==============================================================
             SETTINGS & SHARE DIALOGS
             ============================================================== */
          #settings {
            width: 100vw !important;
            max-width: 100vw !important;
            height: 100dvh !important;
            max-height: 100dvh !important;
            margin: 0 !important;
            padding: 0 18px calc(var(--sab) + 34px) !important;
            border: 0 !important;
            background: rgba(7, 8, 10, 0.98) !important;
          }
          #settings .top {
            padding-top: var(--sat) !important;
            height: calc(var(--sat) + 56px) !important;
            background: rgba(7, 8, 10, 0.98) !important;
            z-index: 5 !important;
          }
          #settings-close {
            width: 44px !important;
            height: 44px !important;
            display: grid !important;
            place-items: center !important;
          }
          #share {
            width: 100vw !important;
            max-width: 100vw !important;
            height: 100dvh !important;
            max-height: 100dvh !important;
            margin: 0 !important;
            padding: 0 16px calc(var(--sab) + 28px) !important;
            border: 0 !important;
            background: rgba(7, 8, 10, 0.98) !important;
          }
          #share .top {
            padding-top: var(--sat) !important;
            height: calc(var(--sat) + 54px) !important;
          }
          #share .look {
            width: 100% !important;
            height: 42dvh !important;
            margin-bottom: 12px !important;
          }
          .pick {
            display: flex !important;
            flex-wrap: wrap !important;
            gap: 4px !important;
            border-radius: 10px !important;
          }
          .pick label {
            flex: 1 1 auto !important;
            padding: 9px 8px !important;
            border-radius: 8px !important;
            font-size: 12.5px !important;
          }
          .do {
            border-radius: 10px !important;
            padding: 10px 16px !important;
            font-weight: 600 !important;
          }
        }

        /* ==============================================================
           FOCUS MODE EXIT PILL
           ============================================================== */
        #ht-focus-exit {
          position: fixed;
          top: calc(var(--sat) + 12px);
          left: 50%;
          transform: translate(-50%, -140%);
          z-index: 50;
          padding: 9px 18px;
          border-radius: 999px;
          background: rgba(16, 17, 21, 0.85);
          backdrop-filter: blur(20px);
          -webkit-backdrop-filter: blur(20px);
          border: 1px solid rgba(255, 255, 255, 0.16);
          color: #f4f4f6;
          font-family: system-ui, -apple-system, sans-serif;
          font-size: 13px;
          font-weight: 600;
          opacity: 0;
          pointer-events: none;
          transition: transform 0.35s cubic-bezier(.16, 1, .3, 1), opacity 0.25s;
        }
        body.zen.top #ht-focus-exit {
          transform: translate(-50%, 0);
          opacity: 1;
          pointer-events: auto;
        }

        /* ==============================================================
           BOTTOM-DOCKED ANDROID PERMISSION CARD
           ============================================================== */
        #ht-android-banner {
          position: fixed;
          left: 14px;
          right: 14px;
          bottom: calc(var(--sab) + 70px);
          z-index: 99999;
          display: flex;
          flex-direction: column;
          gap: 10px;
          padding: 14px 16px;
          border-radius: 18px;
          background: rgba(16, 17, 21, 0.92);
          backdrop-filter: blur(24px);
          -webkit-backdrop-filter: blur(24px);
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 14px 40px rgba(0, 0, 0, 0.75);
          color: #f4f4f6;
          font-family: system-ui, -apple-system, sans-serif;
          font-size: 13.5px;
          line-height: 1.35;
        }
        #ht-android-banner[hidden] {
          display: none !important;
        }
        .ht-banner-top {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 10px;
        }
        .ht-banner-actions {
          display: flex;
          align-items: center;
          gap: 8px;
        }
        #ht-android-banner button {
          min-height: 38px !important;
          padding: 8px 14px !important;
          border-radius: 11px !important;
          border: none;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
        }
        #ht-android-action {
          flex: 1;
          background: #f0ad6b !important;
          color: #0b0d0e !important;
        }
        #ht-android-test {
          background: rgba(255, 255, 255, 0.1) !important;
          color: #f4f4f6 !important;
        }
        #ht-android-dismiss {
          min-width: 32px !important;
          min-height: 32px !important;
          padding: 4px 8px !important;
          background: rgba(255, 255, 255, 0.08) !important;
          color: #c7cbd1 !important;
        }
        #ht-android-err {
          color: #ff8c82;
          font-size: 12px;
          margin: 0;
        }
        #ht-android-err:empty {
          display: none;
        }

        /* ==============================================================
           EMBEDDED ANDROID SETTINGS SECTIONS
           ============================================================== */
        #ht-android-settings {
          margin: 6px 0 18px 0;
          padding: 14px;
          border-radius: 14px;
          background: rgba(240, 173, 107, 0.06);
          border: 1px solid rgba(240, 173, 107, 0.22);
        }
        #ht-android-settings h3 {
          margin: 0 0 10px 0 !important;
          color: #f0ad6b !important;
        }
        .ht-diag-grid {
          display: grid;
          grid-template-columns: 1fr auto;
          gap: 8px 12px;
          font-size: 13px;
          margin-bottom: 12px;
        }
        .ht-diag-val {
          font-weight: 600;
          color: #f4f4f6;
          text-align: right;
        }
        .ht-diag-ok { color: #7ee081; }
        .ht-diag-warn { color: #f0ad6b; }
        .ht-diag-btns {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 8px;
        }
        .ht-pin-btns {
          display: grid;
          grid-template-columns: 1fr 1fr 1fr;
          gap: 8px;
          margin-top: 10px;
        }
        .ht-diag-btns button,
        .ht-pin-btns button {
          width: 100%;
          min-height: 40px !important;
          padding: 8px 8px !important;
          border-radius: 10px !important;
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: rgba(255, 255, 255, 0.08);
          color: #f4f4f6;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .ht-diag-btns button.primary,
        .ht-pin-btns button.primary {
          background: #f0ad6b;
          color: #0b0d0e;
          border-color: transparent;
        }
        #ht-widget-say {
          margin: 8px 0 0 0;
          font-size: 12.5px;
          color: var(--dim);
          line-height: 1.35;
        }
        #ht-up-progress {
          margin: 8px 0 0 0;
          font-size: 12.5px;
          color: #f0ad6b;
        }
        #ht-up-progress:empty {
          display: none;
        }
      `;
      head.appendChild(style);
    }
  }

  function stripDesktopSections() {
    const blockedHeadings = ['discord', 'desktop widget', 'live wallpaper', 'keys'];
    for (const sec of document.querySelectorAll('#settings section')) {
      const h = sec.querySelector('h2, h3, h4');
      if (!h) continue;
      const txt = (h.textContent || '').trim().toLowerCase();
      if (blockedHeadings.some((b) => txt === b || txt.includes(b))) {
        sec.classList.add('ht-desktop-only');
      }
    }
    for (const btn of document.querySelectorAll('button, a')) {
      const txt = (btn.textContent || '').trim().toLowerCase();
      if (txt === 'connect discord' || txt.includes('start with windows')) {
        btn.classList.add('ht-desktop-only');
      }
    }
    for (const p of document.querySelectorAll('p')) {
      if (p.textContent && p.textContent.includes('Connect Discord and friends see what you play.')) {
        p.textContent = p.textContent.replace(' Connect Discord and friends see what you play.', '');
      }
      if (p.textContent && p.textContent.includes('Kept on this PC only.')) {
        p.textContent = p.textContent.replace('Kept on this PC only.', 'Kept on this phone only.');
      }
    }
  }

  function attachUpdateProgressEl() {
    const upGo = document.getElementById('up-go');
    if (!upGo || document.getElementById('ht-up-progress')) return;
    const p = document.createElement('p');
    p.id = 'ht-up-progress';
    const sec = upGo.closest('section') || upGo.parentElement;
    if (sec) sec.appendChild(p);
  }

  function injectAndroidSettingsSection(T) {
    const settingsDialog = document.getElementById('settings');
    if (!settingsDialog) return;
    const firstSection = settingsDialog.querySelector('section');
    if (!firstSection) return;

    // 1. Home Screen Widget Settings (layout, background, controls & 1-tap pin for 4x1 / 4x2 / 4x4)
    if (!document.getElementById('ht-widget-settings')) {
      const wid = document.createElement('section');
      wid.id = 'ht-widget-settings';
      wid.innerHTML = `
        <h3>Home Screen Widget</h3>
        <fieldset class="row">
          <legend>Widget layout</legend>
          <div class="pick">
            <label><input type="radio" name="ht-w-layout" value="both">cover &amp; lyrics</label>
            <label><input type="radio" name="ht-w-layout" value="lyrics">lyrics</label>
            <label><input type="radio" name="ht-w-layout" value="kinetic">kinetic</label>
            <label><input type="radio" name="ht-w-layout" value="cover">cover</label>
          </div>
        </fieldset>
        <fieldset class="row">
          <legend>Widget background</legend>
          <div class="pick">
            <label><input type="radio" name="ht-w-bg" value="amoled">AMOLED</label>
            <label><input type="radio" name="ht-w-bg" value="glass">glass</label>
            <label><input type="radio" name="ht-w-bg" value="clear">clear</label>
          </div>
        </fieldset>
        <label class="row">
          <span>Playback controls on widget</span>
          <input type="checkbox" role="switch" id="ht-w-controls">
        </label>
        <div class="ht-pin-btns">
          <button id="ht-pin-compact" type="button">+ Strip (4×1)</button>
          <button id="ht-pin-medium" class="primary" type="button">+ Card (4×2)</button>
          <button id="ht-pin-large" type="button">+ Stage (4×4)</button>
        </div>
        <p id="ht-widget-say">Updates live on your home screen without opening Halftone.</p>
      `;
      settingsDialog.insertBefore(wid, firstSection);

      const sayEl = wid.querySelector('#ht-widget-say');
      const ctrlSwitch = wid.querySelector('#ht-w-controls');
      let curLayout = 'both', curBg = 'amoled', curControls = true;

      function applyWidgetUi(cfg) {
        if (!cfg) return;
        curLayout = cfg.layout || 'both';
        curBg = cfg.bgStyle || 'amoled';
        curControls = cfg.showControls !== false;
        for (const r of wid.querySelectorAll('input[name="ht-w-layout"]')) r.checked = r.value === curLayout;
        for (const r of wid.querySelectorAll('input[name="ht-w-bg"]')) r.checked = r.value === curBg;
        ctrlSwitch.checked = curControls;
        const n = Number(cfg.widgetCount) || 0;
        sayEl.textContent = n > 0
          ? `${n} Halftone widget${n === 1 ? '' : 's'} active on your home screen. Changes apply live.`
          : 'Tap a size above to pin, or long-press your home screen -> Widgets -> Halftone.';
      }

      function saveWidgetConfig() {
        T.core.invoke('android_set_widget_config', {
          layout: curLayout,
          bgStyle: curBg,
          showControls: curControls,
        }).then(() => {
          sayEl.textContent = 'Widget updated live on your home screen.';
        }).catch((e) => {
          sayEl.textContent = String(e);
        });
      }

      for (const r of wid.querySelectorAll('input[name="ht-w-layout"]')) {
        r.addEventListener('change', () => { curLayout = r.value; saveWidgetConfig(); });
      }
      for (const r of wid.querySelectorAll('input[name="ht-w-bg"]')) {
        r.addEventListener('change', () => { curBg = r.value; saveWidgetConfig(); });
      }
      ctrlSwitch.addEventListener('change', () => {
        curControls = ctrlSwitch.checked;
        saveWidgetConfig();
      });

      const doPin = (size) => {
        T.core.invoke('android_pin_widget', { size }).then((msg) => {
          sayEl.textContent = msg || 'Confirm on the Android popup to place the widget on your home screen.';
        }).catch((e) => {
          sayEl.textContent = String(e);
        });
      };
      wid.querySelector('#ht-pin-compact').onclick = () => doPin('compact');
      wid.querySelector('#ht-pin-medium').onclick = () => doPin('medium');
      wid.querySelector('#ht-pin-large').onclick = () => doPin('large');

      const loadWidgetCfg = () => T.core.invoke('android_widget_config').then(applyWidgetUi).catch(() => {});
      loadWidgetCfg();
      new MutationObserver(() => { if (settingsDialog.open) loadWidgetCfg(); })
        .observe(settingsDialog, { attributes: true, attributeFilter: ['open'] });
    }

    // 2. Display & Gyroscope settings
    if (!document.getElementById('ht-display-settings')) {
      const anchor = document.getElementById('ht-widget-settings') || firstSection;
      const disp = document.createElement('section');
      disp.id = 'ht-display-settings';
      disp.innerHTML = `
        <h3>Display &amp; Gyroscope</h3>
        <label class="row">
          <span>AMOLED pure black (#000000)</span>
          <input type="checkbox" role="switch" id="ht-amoled-on">
        </label>
        <fieldset class="row">
          <legend>Gyroscope 3D lyric motion</legend>
          <div class="pick">
            <label><input type="radio" name="ht-gyro" value="off">off</label>
            <label><input type="radio" name="ht-gyro" value="subtle">subtle</label>
            <label><input type="radio" name="ht-gyro" value="immersive">immersive</label>
          </div>
        </fieldset>
      `;
      settingsDialog.insertBefore(disp, anchor);

      const amoledSwitch = disp.querySelector('#ht-amoled-on');
      amoledSwitch.checked = localStorage.amoled !== '0';
      amoledSwitch.addEventListener('change', (e) => {
        localStorage.amoled = e.target.checked ? '1' : '0';
        applyAmoledClass();
        window.dispatchEvent(new Event('halftone-prefs'));
      });

      const currentGyro = localStorage.gyro || 'immersive';
      for (const r of disp.querySelectorAll('input[name="ht-gyro"]')) {
        r.checked = r.value === currentGyro;
        r.addEventListener('change', () => {
          localStorage.gyro = r.value;
          window.dispatchEvent(new Event('halftone-prefs'));
          T.core.invoke('android_set_gyro', { enabled: r.value !== 'off' }).catch(() => {});
        });
      }
    }

    // 3. Android Music Sync diagnostics
    if (!document.getElementById('ht-android-settings')) {
      const anchor = document.getElementById('ht-display-settings') || firstSection;
      const sec = document.createElement('section');
      sec.id = 'ht-android-settings';
      sec.innerHTML = `
        <h3>Android Music Sync</h3>
        <div class="ht-diag-grid">
          <span>Notification Access (All Apps)</span><span id="ht-d-notif" class="ht-diag-val">Checking…</span>
          <span>Live Equalizer (Audio)</span><span id="ht-d-audio" class="ht-diag-val">Checking…</span>
          <span>Detected App</span><span id="ht-d-app" class="ht-diag-val">None</span>
          <span>Active Song</span><span id="ht-d-song" class="ht-diag-val">Nothing playing</span>
        </div>
        <div class="ht-diag-btns">
          <button id="ht-btn-notif" class="primary" type="button">Notification Access</button>
          <button id="ht-btn-audio" type="button">Live Equalizer</button>
          <button id="ht-btn-rescan" type="button">Rescan Players</button>
          <button id="ht-btn-sandbox" type="button">Run Sandbox Song</button>
        </div>
        <p id="ht-d-err" style="color:#ff8c82;font-size:12px;margin:8px 0 0 0;"></p>
      `;
      settingsDialog.insertBefore(sec, anchor);

      const errEl = sec.querySelector('#ht-d-err');
      const sandboxBtn = sec.querySelector('#ht-btn-sandbox');
      let sandboxOn = false;

      async function refreshDiag() {
        if (!settingsDialog.open) return;
        try {
          const d = await T.core.invoke('android_diagnostics');
          const notifEl = sec.querySelector('#ht-d-notif');
          const audioEl = sec.querySelector('#ht-d-audio');
          const appEl = sec.querySelector('#ht-d-app');
          const songEl = sec.querySelector('#ht-d-song');

          notifEl.textContent = d.notificationAccess ? 'Enabled' : 'Not Enabled';
          notifEl.className = 'ht-diag-val ' + (d.notificationAccess ? 'ht-diag-ok' : 'ht-diag-warn');

          audioEl.textContent = d.visualizerActive
            ? 'Live FFT'
            : d.audioPermission
            ? 'Ready'
            : 'Groove Fallback';
          audioEl.className = 'ht-diag-val ' + (d.audioPermission ? 'ht-diag-ok' : 'ht-diag-warn');

          appEl.textContent = d.activeApp || 'None';
          songEl.textContent = d.activeTitle
            ? `${d.activeTitle}${d.activeArtist ? ' — ' + d.activeArtist : ''}`
            : 'Nothing playing';

          sandboxOn = !!d.sandboxMode;
          sandboxBtn.textContent = sandboxOn ? 'Stop Sandbox Song' : 'Run Sandbox Song';
          if (d.insets) applyInsets(d.insets);
        } catch (e) {
          errEl.textContent = String(e);
        }
      }

      sec.querySelector('#ht-btn-notif').onclick = () => {
        errEl.textContent = '';
        T.core.invoke('android_open_notification_settings').catch((e) => {
          errEl.textContent = String(e);
        });
      };
      sec.querySelector('#ht-btn-audio').onclick = () => {
        errEl.textContent = '';
        T.core.invoke('android_request_audio_permission').catch((e) => {
          errEl.textContent = String(e);
        });
      };
      sec.querySelector('#ht-btn-rescan').onclick = async () => {
        errEl.textContent = '';
        try {
          await T.core.invoke('android_refresh_media');
          await refreshDiag();
        } catch (e) {
          errEl.textContent = String(e);
        }
      };
      sandboxBtn.onclick = async () => {
        errEl.textContent = '';
        try {
          await T.core.invoke('android_sandbox_test', { enable: !sandboxOn });
          await refreshDiag();
        } catch (e) {
          errEl.textContent = String(e);
        }
      };

      const diagObserver = new MutationObserver(() => {
        if (settingsDialog.open) refreshDiag();
      });
      diagObserver.observe(settingsDialog, { attributes: true, attributeFilter: ['open'] });
      setInterval(refreshDiag, 2500);
    }
  }

  function setupAndroidUX() {
    injectHead();
    applyAmoledClass();
    stripDesktopSections();
    attachUpdateProgressEl();

    if (!document.getElementById('ht-focus-exit')) {
      const exitBtn = document.createElement('button');
      exitBtn.id = 'ht-focus-exit';
      exitBtn.type = 'button';
      exitBtn.textContent = 'Exit Full Screen';
      exitBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof window.__halftoneExitFocus === 'function') {
          window.__halftoneExitFocus();
        }
      });
      document.body.appendChild(exitBtn);
    }

    const T = window.__TAURI__;
    if (!T) return;

    T.core.invoke('android_set_gyro', { enabled: (localStorage.gyro || 'immersive') !== 'off' }).catch(() => {});

    T.event.listen('android-update-progress', (e) => {
      attachUpdateProgressEl();
      const el = document.getElementById('ht-up-progress');
      if (el && e.payload && e.payload.message) {
        el.textContent = e.payload.message;
      }
    });

    T.event.listen('android-insets', (e) => applyInsets(e.payload));
    T.core.invoke('android_insets').then(applyInsets).catch(() => {});

    const obs = new MutationObserver(() => {
      stripDesktopSections();
      attachUpdateProgressEl();
      injectAndroidSettingsSection(T);
    });
    obs.observe(document.body, { childList: true, subtree: true });
    injectAndroidSettingsSection(T);

    const banner = document.createElement('div');
    banner.id = 'ht-android-banner';
    banner.hidden = true;
    banner.innerHTML = `
      <div class="ht-banner-top">
        <span id="ht-android-msg">Allow Notification Access so Halftone syncs lyrics with Spotify, YouTube Music, and all apps.</span>
        <button id="ht-android-dismiss" type="button" aria-label="Dismiss">✕</button>
      </div>
      <div class="ht-banner-actions">
        <button id="ht-android-action" type="button">Grant Access</button>
        <button id="ht-android-test" type="button">Test Lyrics</button>
      </div>
      <p id="ht-android-err"></p>
    `;
    document.body.appendChild(banner);

    const msgEl = banner.querySelector('#ht-android-msg');
    const errEl = banner.querySelector('#ht-android-err');
    const actionBtn = banner.querySelector('#ht-android-action');
    const testBtn = banner.querySelector('#ht-android-test');
    const dismissBtn = banner.querySelector('#ht-android-dismiss');

    let currentMode = 'none';
    let dismissedThisSession = false;
    let audioDismissed = localStorage.getItem('ht_android_audio_dismissed') === '1';

    function renderPermissions(status) {
      if (!status || dismissedThisSession) return;
      if (!status.notificationAccess) {
        currentMode = 'notif';
        msgEl.textContent = 'Allow Notification Access so Halftone syncs with Spotify, YouTube Music & all apps.';
        actionBtn.textContent = 'Grant Access';
        testBtn.hidden = false;
        banner.hidden = false;
      } else if (!status.audioPermission && !audioDismissed) {
        currentMode = 'audio';
        msgEl.textContent = 'Optional: enable live audio-reactive equalizer for your dot-matrix stage.';
        actionBtn.textContent = 'Enable Equalizer';
        testBtn.hidden = true;
        banner.hidden = false;
      } else {
        currentMode = 'none';
        banner.hidden = true;
      }
    }

    actionBtn.addEventListener('click', () => {
      errEl.textContent = '';
      if (currentMode === 'notif') {
        T.core.invoke('android_open_notification_settings').catch((e) => {
          errEl.textContent = 'Could not open settings: ' + String(e);
        });
      } else if (currentMode === 'audio') {
        T.core.invoke('android_request_audio_permission').catch((e) => {
          errEl.textContent = 'Could not request audio permission: ' + String(e);
        });
      }
    });

    testBtn.addEventListener('click', () => {
      errEl.textContent = '';
      dismissedThisSession = true;
      banner.hidden = true;
      T.core.invoke('android_sandbox_test', { enable: true }).catch((e) => {
        errEl.textContent = String(e);
      });
    });

    dismissBtn.addEventListener('click', () => {
      if (currentMode === 'audio') {
        audioDismissed = true;
        localStorage.setItem('ht_android_audio_dismissed', '1');
      } else {
        dismissedThisSession = true;
      }
      banner.hidden = true;
    });

    T.event.listen('android-permissions', (e) => renderPermissions(e.payload));
    T.core.invoke('android_permission_status').then(renderPermissions).catch(() => {});
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupAndroidUX, { once: true });
  } else {
    setupAndroidUX();
  }
})();
"#;
