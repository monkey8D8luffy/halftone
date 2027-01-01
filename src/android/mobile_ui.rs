/// Injected into the Android WebView before Halftone's ui/ scripts run.
/// - Sets mobile viewport + safe-area handling (punch-hole & gesture bar)
/// - Caps canvas devicePixelRatio to 2.0 so dot-matrix motion graphics stay 60fps & cool
/// - Adapts desktop layout/controls to touch-friendly phone ergonomics
/// - Adds a sleek dark-glass permission pill for Android Notification Access & Live Visualizer
/// - Adds swipe left/right (next/prev) and double-tap (play/pause) gestures on the stage
pub const ANDROID_INIT_SCRIPT: &str = r#"
(() => {
  if (window.__HALFTONE_ANDROID_INIT__) return;
  window.__HALFTONE_ANDROID_INIT__ = true;

  // 1. Cap DPR at 2.0 for buttery 60 FPS canvas rendering on 3x+ OLED phone screens
  try {
    const rawDpr = window.devicePixelRatio || 1;
    if (rawDpr > 2) {
      Object.defineProperty(window, 'devicePixelRatio', {
        get: () => 2,
        configurable: true,
      });
    }
  } catch (_) {}

  // 2. Inject viewport-fit=cover + responsive Android CSS as soon as <head> exists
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
          --sat: env(safe-area-inset-top, 24px);
          --sab: env(safe-area-inset-bottom, 16px);
          --sal: env(safe-area-inset-left, 0px);
          --sar: env(safe-area-inset-right, 0px);
        }
        html, body {
          background-color: #000000 !important;
          overscroll-behavior: none !important;
          -webkit-tap-highlight-color: transparent !important;
          -webkit-touch-callout: none !important;
          touch-action: manipulation;
          overflow: hidden;
        }
        /* Push top bar cleanly below punch-hole camera & status bar */
        header {
          padding-top: calc(var(--sat) + 8px) !important;
          padding-left: max(14px, var(--sal)) !important;
          padding-right: max(14px, var(--sar)) !important;
          gap: 8px !important;
        }
        /* Push bottom deck/controls cleanly above Android gesture navigation bar */
        footer, .deck, .bar, .controls, #deck, #player-bar {
          padding-bottom: max(14px, var(--sab)) !important;
        }
        /* Hide Windows desktop window-chrome buttons & Windows-only settings */
        [data-win], .win-controls, #win-min, #win-max, #win-close,
        #boot, label[for="boot"],
        [data-group="widget"], [data-group="wall"],
        #wall-on, #up-go, #up-on {
          display: none !important;
        }
        /* Touch-friendly target sizing on phones */
        @media (max-width: 768px) {
          button {
            min-width: 40px;
            min-height: 40px;
          }
          #search, .ask {
            max-width: 56vw !important;
          }
          dialog, .sheet, .drawer, #settings {
            max-width: 100vw !important;
            max-height: calc(100dvh - var(--sat) - var(--sab) - 16px) !important;
            overflow-y: auto !important;
            -webkit-overflow-scrolling: touch;
          }
        }
        /* Glassmorphic Android permission prompt pill */
        #ht-android-banner {
          position: fixed;
          left: 50%;
          top: calc(var(--sat) + 58px);
          transform: translateX(-50%);
          z-index: 99999;
          display: flex;
          align-items: center;
          gap: 10px;
          max-width: calc(100vw - 28px);
          padding: 10px 14px;
          border-radius: 999px;
          background: rgba(14, 15, 18, 0.84);
          backdrop-filter: blur(18px);
          -webkit-backdrop-filter: blur(18px);
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 10px 32px rgba(0, 0, 0, 0.55);
          color: #f4f4f6;
          font-family: system-ui, -apple-system, sans-serif;
          font-size: 13px;
          line-height: 1.25;
        }
        #ht-android-banner[hidden] {
          display: none !important;
        }
        #ht-android-banner button {
          min-height: 32px;
          min-width: auto;
          padding: 6px 12px;
          border-radius: 999px;
          border: none;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
        }
        #ht-android-action {
          background: #f0ad6b;
          color: #0b0d0e;
        }
        #ht-android-dismiss {
          background: rgba(255, 255, 255, 0.1);
          color: #d0d3d8;
          padding: 6px 9px !important;
        }
      `;
      head.appendChild(style);
    }
  }

  function setupAndroidUX() {
    injectHead();

    const T = window.__TAURI__;
    if (!T) return;

    // Create floating Android permission pill
    const banner = document.createElement('div');
    banner.id = 'ht-android-banner';
    banner.hidden = true;
    banner.innerHTML = `
      <span id="ht-android-msg">Enable Music Access so Halftone follows all apps</span>
      <button id="ht-android-action" type="button">Enable</button>
      <button id="ht-android-dismiss" type="button" aria-label="Dismiss">✕</button>
    `;
    document.body.appendChild(banner);

    const msgEl = banner.querySelector('#ht-android-msg');
    const actionBtn = banner.querySelector('#ht-android-action');
    const dismissBtn = banner.querySelector('#ht-android-dismiss');

    let currentMode = 'none';
    let audioDismissed = localStorage.getItem('ht_android_audio_dismissed') === '1';

    function renderPermissions(status) {
      if (!status) return;
      if (!status.notificationAccess) {
        currentMode = 'notif';
        msgEl.textContent = 'Allow Notification Access to sync lyrics with all music apps';
        actionBtn.textContent = 'Grant Access';
        banner.hidden = false;
      } else if (!status.audioPermission && !audioDismissed) {
        currentMode = 'audio';
        msgEl.textContent = 'Optional: enable live audio-reactive equalizer';
        actionBtn.textContent = 'Enable';
        banner.hidden = false;
      } else {
        currentMode = 'none';
        banner.hidden = true;
      }
    }

    actionBtn.addEventListener('click', () => {
      if (currentMode === 'notif') {
        T.core.invoke('android_open_notification_settings').catch(() => {});
      } else if (currentMode === 'audio') {
        T.core.invoke('android_request_audio_permission').catch(() => {});
      }
    });

    dismissBtn.addEventListener('click', () => {
      if (currentMode === 'audio') {
        audioDismissed = true;
        localStorage.setItem('ht_android_audio_dismissed', '1');
      }
      banner.hidden = true;
    });

    T.event.listen('android-permissions', (e) => renderPermissions(e.payload));
    T.core.invoke('android_permission_status').then(renderPermissions).catch(() => {});

    // Touch gestures on the main stage canvas: swipe left = next, swipe right = prev, double-tap = play/pause
    let startX = 0, startY = 0, startTime = 0, lastTap = 0;
    document.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const target = e.target;
      if (target && target.closest('button, input, textarea, select, a, dialog, [role="slider"]')) {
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
