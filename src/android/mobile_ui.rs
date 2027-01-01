/// Injected into the Android WebView before Halftone's ui/ scripts run.
/// - Applies real Kotlin WindowInsetsCompat safe areas (--sat/--sab) so punch-hole cameras,
///   status bar clocks, and gesture bars NEVER overlap headers or Settings
/// - Caps canvas DPR at 2.0 for cool, locked 60 FPS motion graphics on OLED phones
/// - Strips Windows-only sections (Discord RPC, Desktop Widget, Start with Windows, Live Wallpaper)
/// - Keeps Halftone's native Updates section enabled & shows live APK download progress
/// - Adds a native-feeling Android Media Sync & Sandbox Test panel inside Settings
/// - Docks the permission prompt cleanly at the bottom (never covering "Good evening")
/// - Adds swipe left/right (next/prev) and double-tap (play/pause) gestures on the stage
pub const ANDROID_INIT_SCRIPT: &str = r#"
(() => {
  if (window.__HALFTONE_ANDROID_INIT__) return;
  window.__HALFTONE_ANDROID_INIT__ = true;

  // 1. Cap DPR at 2.0 for smooth 60 FPS canvas rendering on 3x OLED phone displays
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

  // 2. Inject viewport-fit=cover + full phone-optimized CSS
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
          background-color: #000000 !important;
          overscroll-behavior: none !important;
          -webkit-tap-highlight-color: transparent !important;
          -webkit-touch-callout: none !important;
          touch-action: manipulation;
          width: 100vw;
          height: 100dvh;
          overflow: hidden;
        }

        /* Top bar: cleanly below status bar & punch-hole, search never clipped */
        header {
          padding-top: calc(var(--sat) + 10px) !important;
          padding-left: max(14px, var(--sal)) !important;
          padding-right: max(14px, var(--sar)) !important;
          padding-bottom: 10px !important;
          height: auto !important;
          min-height: calc(var(--sat) + 56px) !important;
          display: flex !important;
          align-items: center !important;
          gap: 10px !important;
          flex-wrap: nowrap !important;
        }
        header .from {
          max-width: 28vw !important;
          overflow: hidden !important;
          text-overflow: ellipsis !important;
          white-space: nowrap !important;
          flex-shrink: 1 !important;
        }
        #search {
          flex: 1 1 auto !important;
          min-width: 0 !important;
          max-width: none !important;
          width: auto !important;
        }
        #search .ask {
          width: 100% !important;
          max-width: none !important;
          display: flex !important;
          align-items: center !important;
        }
        #ask {
          width: 100% !important;
          min-width: 0 !important;
          font-size: 15px !important;
        }

        /* Hide Windows window-chrome buttons & Windows-only elements */
        [data-win], .win-controls, #win-min, #win-max, #win-close,
        .ht-desktop-only {
          display: none !important;
        }

        /* Settings drawer/sheet/modal: ALWAYS clear status bar & gesture bar */
        aside, dialog, #settings, .settings, [aria-label="Settings"], [id*="sheet"], [class*="drawer"] {
          padding-top: calc(var(--sat) + 14px) !important;
          padding-bottom: calc(var(--sab) + 28px) !important;
          padding-left: max(16px, var(--sal)) !important;
          padding-right: max(16px, var(--sar)) !important;
          max-width: 100vw !important;
          width: 100vw !important;
          max-height: 100dvh !important;
          overflow-y: auto !important;
          -webkit-overflow-scrolling: touch !important;
          background: rgba(9, 10, 12, 0.96) !important;
          backdrop-filter: blur(22px) !important;
          -webkit-backdrop-filter: blur(22px) !important;
        }

        /* Home screen: crisp mobile portrait spacing & rounded buttons */
        #home, .home, main {
          padding-left: max(16px, var(--sal)) !important;
          padding-right: max(16px, var(--sar)) !important;
          padding-bottom: calc(var(--sab) + 96px) !important;
        }
        body.at-home #home, body.at-home main {
          overflow-y: auto !important;
          -webkit-overflow-scrolling: touch !important;
          padding-top: calc(var(--sat) + 64px) !important;
        }

        /* Playback bar / deck: sit cleanly above Android gesture nav bar */
        footer, .deck, .bar, .controls, #deck, #player-bar, #transport {
          padding-bottom: calc(var(--sab) + 12px) !important;
          padding-left: max(14px, var(--sal)) !important;
          padding-right: max(14px, var(--sar)) !important;
        }

        /* Touch-friendly rounded buttons & segmented controls on phones */
        @media (max-width: 768px) {
          button {
            min-width: 42px;
            min-height: 42px;
            border-radius: 12px !important;
          }
          .pick {
            display: flex !important;
            flex-wrap: wrap !important;
            gap: 6px !important;
            border-radius: 12px !important;
            overflow: hidden !important;
          }
          .pick label {
            flex: 1 1 auto !important;
            text-align: center !important;
            padding: 10px 8px !important;
            font-size: 13px !important;
          }
          .row {
            gap: 10px !important;
          }
        }

        /* Bottom-docked dark Liquid Glass Android Setup Card (never blocks header/greeting) */
        #ht-android-banner {
          position: fixed;
          left: 14px;
          right: 14px;
          bottom: calc(var(--sab) + 14px);
          z-index: 99999;
          display: flex;
          flex-direction: column;
          gap: 10px;
          padding: 14px 16px;
          border-radius: 18px;
          background: rgba(16, 17, 21, 0.88);
          backdrop-filter: blur(24px);
          -webkit-backdrop-filter: blur(24px);
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 14px 40px rgba(0, 0, 0, 0.65);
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

        /* Embedded Android Media Sync & Diagnostics section inside Settings */
        #ht-android-settings {
          margin: 0 0 18px 0;
          padding: 14px;
          border-radius: 14px;
          background: rgba(240, 173, 107, 0.07);
          border: 1px solid rgba(240, 173, 107, 0.24);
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
        .ht-diag-btns button {
          width: 100%;
          min-height: 40px !important;
          padding: 8px 10px !important;
          border-radius: 10px !important;
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: rgba(255, 255, 255, 0.08);
          color: #f4f4f6;
          font-size: 12.5px;
          font-weight: 600;
          cursor: pointer;
        }
        .ht-diag-btns button.primary {
          background: #f0ad6b;
          color: #0b0d0e;
          border-color: transparent;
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

  // 3. Remove Windows-only UI sections (keep Halftone's native Updates section active!)
  function stripDesktopSections() {
    const blockedHeadings = ['discord', 'desktop widget', 'live wallpaper'];
    for (const sec of document.querySelectorAll('section')) {
      const h = sec.querySelector('h2, h3, h4');
      if (!h) continue;
      const txt = (h.textContent || '').trim().toLowerCase();
      if (blockedHeadings.some((b) => txt.includes(b))) {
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
    }
  }

  // 4. Attach live download progress display next to Halftone's built-in #up-go update button
  function attachUpdateProgressEl() {
    const upGo = document.getElementById('up-go');
    if (!upGo || document.getElementById('ht-up-progress')) return;
    const p = document.createElement('p');
    p.id = 'ht-up-progress';
    const sec = upGo.closest('section') || upGo.parentElement;
    if (sec) sec.appendChild(p);
  }

  // 5. Inject native Android Media Sync + Diagnostics + Sandbox Test controls into Settings
  function injectAndroidSettingsSection(T) {
    if (document.getElementById('ht-android-settings')) return;
    let anchor = null;
    for (const sec of document.querySelectorAll('section')) {
      const h = sec.querySelector('h3');
      if (h && /spotify/i.test(h.textContent || '')) {
        anchor = sec;
        break;
      }
    }
    if (!anchor || !anchor.parentElement) return;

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
    anchor.parentElement.insertBefore(sec, anchor);

    const errEl = sec.querySelector('#ht-d-err');
    const sandboxBtn = sec.querySelector('#ht-btn-sandbox');
    let sandboxOn = false;

    async function refreshDiag() {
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

    refreshDiag();
    setInterval(refreshDiag, 2500);
  }

  function setupAndroidUX() {
    injectHead();
    stripDesktopSections();
    attachUpdateProgressEl();

    const T = window.__TAURI__;
    if (!T) return;

    // Live APK download progress for the in-app Update button
    T.event.listen('android-update-progress', (e) => {
      attachUpdateProgressEl();
      const el = document.getElementById('ht-up-progress');
      if (el && e.payload && e.payload.message) {
        el.textContent = e.payload.message;
      }
    });

    // Fetch & subscribe to real Kotlin WindowInsets
    T.event.listen('android-insets', (e) => applyInsets(e.payload));
    T.core.invoke('android_insets').then(applyInsets).catch(() => {});

    const obs = new MutationObserver(() => {
      stripDesktopSections();
      attachUpdateProgressEl();
      injectAndroidSettingsSection(T);
    });
    obs.observe(document.body, { childList: true, subtree: true });
    injectAndroidSettingsSection(T);

    // Bottom-docked dark Liquid Glass setup card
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

    // Touch gestures on main canvas: swipe left = next, swipe right = prev, double-tap = play/pause
    let startX = 0, startY = 0, startTime = 0, lastTap = 0;
    document.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const target = e.target;
      if (target && target.closest('button, input, textarea, select, a, dialog, aside, #settings, [role="slider"]')) {
        startTime = 0;
        return;
      }
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startTime = Date.now();
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
      if (!startTime || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      const dt = Date.now() - startTime;
      startTime = 0;

      if (dt < 420 && Math.abs(dx) > 72 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        T.core.invoke('control', { action: dx < 0 ? 'next' : 'prev', pos: null }).catch(() => {});
        return;
      }
      if (dt < 260 && Math.abs(dx) < 16 && Math.abs(dy) < 16) {
        const now = Date.now();
        if (now - lastTap < 300) {
          lastTap = 0;
          T.core.invoke('control', { action: 'toggle', pos: null }).catch(() => {});
        } else {
          lastTap = now;
        }
      }
    }, { passive: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupAndroidUX, { once: true });
  } else {
    setupAndroidUX();
  }
})();
"#;
