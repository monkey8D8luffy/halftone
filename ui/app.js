import { hands, now, cover, lyrics, accent, css, on, clock, control, invoke, appName, nudge, setNudge, activeLine, lyricTime, start, loop, look } from './core.js';
import { draw, setView, lineAt, VIEWS, titleOnStage, coverBox, opts, shownView } from './stage.js';
import { icon, playKey, ripple, meter, line, listen, heard } from './deck.js';
import { openSearch, searching } from './search.js';
import { openSettings } from './settings.js';
import { suggested, play } from './suggest.js';
import { thumb, reveal } from './thumb.js';
import { spotify, here, level, setLevel } from './spotify.js';
import './player.js';
import { fill } from './home.js';
import { first } from './begin.js';
import { openPrints } from './prints.js';
import './share.js';
import './discord.js';
import './update.js';

const ALL = ['home', 'prints', ...VIEWS.slice(1)], $ = id => document.getElementById(id), stage = $('stage'), seek = $('seek');
const mmss = s => `${s / 60 | 0}:${String(s % 60 | 0).padStart(2, '0')}`;
const put = (el, s) => { if (el.textContent !== s) el.textContent = s; };
const PAGES = ['home', 'prints'];
const isMobile = () => matchMedia('(pointer: coarse)').matches || innerWidth <= 768;

// Inject the 4th playback layout ('kinetic') tab right after 'lyrics' in the navigation bar
(() => {
  const nav = document.querySelector('nav');
  if (nav && !nav.querySelector('[data-view="kinetic"]')) {
    const btn = document.createElement('button');
    btn.dataset.view = 'kinetic';
    btn.setAttribute('aria-label', 'Kinetic lyrics');
    btn.title = 'Kinetic lyrics: full motion, zoom & particles';
    const after = nav.querySelector('[data-view="lyrics"]');
    if (after) after.insertAdjacentElement('afterend', btn);
    else nav.appendChild(btn);
  }
})();

let view = ALL.includes(localStorage.view) ? localStorage.view : 'both', dragging = false, spoken = -1;

const TABS = [...ALL, 'focus'];
let back = 'both';
let touchDeckUntil = 0;

/** 'focus' is full-screen immersive; entering from 'kinetic' keeps the kinetic lyrics stage full-screen! */
function show(v) {
  const zen = v === 'focus', was = view === 'focus';
  if (zen && !was) back = view; else if (!zen) localStorage.view = v;
  view = v; opts.zen = zen;
  const stageMode = zen ? (back === 'kinetic' ? 'kinetic' : 'both') : (v === 'prints' ? 'home' : v);
  setView(stageMode);
  opts.sunk = v === 'prints' ? 1 : first() ? -.5 : Math.min(1, $('home').scrollTop / 320);
  document.body.classList.toggle('zen', zen);
  document.body.classList.toggle('at-home', PAGES.includes(v));
  document.body.classList.toggle('at-prints', v === 'prints');
  if (zen) touchDeckUntil = 0;
  if (zen !== was) invoke('window', { action: zen ? 'focus-on' : 'focus-off' });
  if (v === 'home') fill(); if (v === 'prints') openPrints();
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', b.dataset.view === v);
  document.querySelector('nav').style.setProperty('--at', TABS.indexOf(v));
}
window.__halftoneShow = show;
window.__halftoneExitFocus = () => { if (view === 'focus') show(back); };

addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && view === 'focus') show(back); });
queueMicrotask(() => {
  if (isMobile() && $('zen-tip')) {
    $('zen-tip').textContent = 'Tap anywhere for controls. Tap Exit Full Screen to leave.';
  }
  show(view);
});

on('now', () => {
  const idle = !now.title;
  document.body.classList.toggle('idle', idle);
  put($('source'), idle ? 'waiting for music' : appName(now.app)); $('source').title = now.playing ? 'playing' : 'paused';
  put($('title'), now.title); put($('artist'), now.artist); put($('title2'), now.title); put($('artist2'), now.artist);
  const mode = repeatMode();
  $('shuffle').disabled = now.shuffle == null; $('shuffle').title = now.shuffle == null ? 'This player has no shuffle control' : now.shuffle ? 'Shuffle is on' : 'Shuffle is off';
  $('shuffle').setAttribute('aria-pressed', !!now.shuffle);
  $('repeat').setAttribute('aria-pressed', mode > 0); $('repeat').title = ['Repeat is off', 'Repeating this song', 'Repeating the list'][mode]; icon($('repeat'), mode === 1 ? 'one' : 'loop');
  document.body.classList.toggle('playing', now.playing);
  seek.disabled = !now.seekable || !now.dur; seek.max = Math.max(1, now.dur | 0);
  note();
});
function note() {
  put($('note'), hands.going ? 'Finding what plays next…' : !now.title ? 'Nothing is playing. Start a song in Spotify, YouTube Music, or any player.' : {
    loading: 'Finding lyrics…', none: 'No lyrics found for this song.', instrumental: 'This one is instrumental.', offline: 'Can’t reach the lyrics service. Trying again shortly.',
  }[lyrics.state] || (lyrics.lines.length && !lyrics.synced ? 'These lyrics have no timing, so they scroll with the song.' : ''));
}
on('lyrics', note); on('going', note);
reveal($('cover-key'), $('cover-small')); $('cover-key').onclick = () => show('both');
on('cover', () => { document.documentElement.style.setProperty('--accent', css(accent)); thumb($('cover-small'), cover, 26, 60); });
on('track', () => { spoken = -1; heard.fill(0); document.title = now.title ? `${now.title} · ${now.artist}` : 'Halftone'; });

const panel = () => !!document.querySelector('dialog[open]'), isOpen = () => searching() || panel();
let over = -1, before = 0;
function controls(time) {
  const dt = Math.min(.1, (time - before) / 1000); before = time;
  listen(dt); ripple($('ripple'), dt, searching(), $('search').clientWidth); meter($('meter'));
  if (document.body.classList.contains('open') || $('deck').contains(document.activeElement)) {
    const t = dragging ? +seek.value : clock();
    playKey($('key'), dt, $('toggle').matches(':hover'), $('toggle').matches(':active')); line($('wave'), t, over);
    put($('elapsed'), mmss(t)); put($('length'), now.dur ? mmss(now.dur) : 'live');
    if (!dragging) seek.value = t;
  }
}

let px = -1, py = -1, movedAt = 0, leaveAt = 0;
addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  px = e.clientX; py = e.clientY; movedAt = performance.now();
});
document.documentElement.addEventListener('pointerleave', () => { px = py = -1; });

$('deck').addEventListener('touchstart', () => {
  if (isMobile() && !PAGES.includes(view)) touchDeckUntil = performance.now() + 5500;
}, { passive: true });
$('deck').addEventListener('pointerdown', () => {
  if (isMobile() && !PAGES.includes(view)) touchDeckUntil = performance.now() + 5500;
});

function hover(t) {
  const cl = document.body.classList;
  if (PAGES.includes(view)) {
    cl.toggle('open', !!now.title); cl.remove('docked', 'asleep', 'top'); opts.veil = false; document.body.dataset.shown = 'home'; return;
  }
  if (isMobile()) {
    const open = !!now.title && !isOpen() && (dragging || t < touchDeckUntil);
    $('deck').style.transform = '';
    cl.toggle('open', open);
    cl.toggle('docked', open);
    cl.toggle('top', view === 'focus' && t < touchDeckUntil);
    cl.remove('asleep');
    opts.veil = false;
    document.body.dataset.shown = shownView();
    return;
  }
  const b = coverBox, deck = $('deck'), was = cl.contains('open'), asleep = t - movedAt > 2600 && !dragging;
  const inside = b ? px > b.l && px < b.r && py > b.t && py < b.b : py > innerHeight - (was ? 270 : 110);
  const want = !!now.title && !isOpen() && (dragging || deck.matches(':hover') || (inside && !asleep));
  if (want) leaveAt = t + 350;
  const open = want || (was && t < leaveAt);
  if (!was) {
    const w = deck.offsetWidth, h = deck.offsetHeight, x = b ? (b.l + b.r) / 2 - w / 2 : innerWidth / 2 - w / 2, y = b ? b.b - h - (b.b - b.t) * .03 : innerHeight - h - 18;
    deck.style.transform = `translate(${Math.round(Math.max(12, Math.min(innerWidth - w - 12, x)))}px, ${Math.round(Math.min(innerHeight - h - 12, y))}px)`;
  }
  cl.toggle('top', py >= 0 && py < (cl.contains('top') ? 70 : 20));
  cl.toggle('open', open); cl.toggle('docked', !b); cl.toggle('asleep', asleep); opts.veil = open;
  document.body.dataset.shown = shownView();
}

on('suggest', () => {
  const shelf = $('shelf'), rows = $('shelf-rows'); shelf.classList.toggle('on', suggested.songs.length > 0);
  if (!suggested.songs.length) return;
  put($('shelf-name'), suggested.label);
  rows.replaceChildren(...suggested.songs.map((s, i) => {
    const b = document.createElement('button'), pic = document.createElement('canvas'), words = document.createElement('span');
    b.style.setProperty('--i', i); b.title = `${s.title} · ${s.artist}`;
    words.append(Object.assign(document.createElement('b'), { textContent: s.title }), Object.assign(document.createElement('i'), { textContent: s.artist }));
    b.append(pic, words); thumb(pic, s.art); reveal(b, pic);
    b.onclick = async () => { b.classList.add('busy'); try { await play(s); } catch (e) { put($('note'), e.message || String(e)); } b.classList.remove('busy'); b.blur(); };
    return b;
  }));
});
on('first-song', () => setTimeout(() => show('both'), 900));
let greeted = false;
on('spotify', () => { if (spotify.user && !greeted) { greeted = true; show('home'); } });
seek.addEventListener('pointermove', e => {
  const w = seek.clientWidth; over = e.offsetX;
  if (!now.dur) return;
  const t = Math.max(0, Math.min(1, over / w)) * now.dur, line = lyrics.synced && lyrics.lines[activeLine(lyrics.lines, t + nudge())]?.text, peek = $('peek');
  put(peek, mmss(t) + (line ? '  ' + line : '')); peek.classList.add('on');
  peek.style.transform = `translateX(${Math.max(0, Math.min(w - peek.offsetWidth, over - peek.offsetWidth / 2))}px)`;
});
seek.addEventListener('pointerleave', () => { over = -1; $('peek').classList.remove('on'); });
seek.addEventListener('input', () => { dragging = true; if (isMobile()) touchDeckUntil = performance.now() + 5500; });
seek.addEventListener('change', () => { dragging = false; control('seek', +seek.value); if (isMobile()) touchDeckUntil = performance.now() + 4500; });

/* Volume */
const vol = $('vol'); let unmuted = 1, volAt = 0;
const own = () => !!here.song && here.song === now.title;
function showVol(v) { document.querySelector('.vol').hidden = v == null; if (v == null) return; vol.value = v; vol.style.setProperty('--v', v * 100 + '%'); icon($('mute'), v > 0 ? 'volume' : 'muted'); $('mute').setAttribute('aria-label', v > 0 ? 'Mute' : 'Unmute'); $('mute').title = v > 0 ? `Volume ${Math.round(v * 100)}%` : 'Muted'; }
let via = 'mixer', sendAt;
const mixer = (app, set) => invoke('volume', { app, set }).catch(() => null), picture = v => mixer('', v);
async function readVol() {
  const calm = () => performance.now() - volAt < 2500;
  if (calm() || !document.body.classList.contains('open')) return;
  let v = null, from = 'mixer';
  if (own()) { from = 'own'; v = await here.player.getVolume().catch(() => null); }
  else if (spotify.user && /spotify/i.test(now.app)) {
    v = await level().catch(() => null);
    if (v != null) { from = 'spotify'; if (!localStorage.mixerReset) { localStorage.mixerReset = '1'; await mixer(now.app, 1); } }
  }
  if (v == null) { from = 'mixer'; v = now.title ? await mixer(now.app) : null; } else picture(v);
  if (!calm()) { via = from; showVol(v); }
}
function setVol(v) {
  v = Math.round(Math.max(0, Math.min(1, v)) * 100) / 100; volAt = performance.now(); showVol(v);
  if (via === 'mixer') return mixer(now.app, v);
  picture(v);
  if (via === 'own') { here.volume = v; localStorage.volume = v; return here.player?.setVolume(v); }
  clearTimeout(sendAt); sendAt = setTimeout(() => setLevel(v).catch(() => {}), 180);
}
const mute = () => { const v = +vol.value; if (v > 0) unmuted = v; setVol(v > 0 ? 0 : unmuted); };
vol.addEventListener('input', () => { setVol(+vol.value); if (isMobile()) touchDeckUntil = performance.now() + 5500; });
vol.addEventListener('pointerup', () => vol.blur()); $('mute').onclick = mute;
on('track', () => setTimeout(readVol, 600)); setInterval(readVol, 3000);
let said = '';
on('player', () => { put($('home-say'), here.why); if (here.why || $('note').textContent === said) put($('note'), here.why); said = here.why; });

/* Repeat & Shuffle */
const repeatMode = () => now.repeat ?? (loop.on ? 1 : 0);
const stepRepeat = () => { if (now.repeat == null) loop.on = !loop.on; else { now.repeat = { 0: 2, 2: 1, 1: 0 }[now.repeat]; control('repeat', now.repeat); } };
const flipShuffle = () => { if (now.shuffle != null) { now.shuffle = !now.shuffle; control('shuffle', now.shuffle ? 1 : 0); } };
for (const k of ['prev', 'next', 'shuffle']) icon($(k), k);
$('shuffle').onclick = flipShuffle; $('repeat').onclick = stepRepeat; $('gear').onclick = openSettings;
for (const [id, name] of [['gear', 'sliders'], ['glass', 'search'], ['clear', 'cross'], ['settings-close', 'cross'], ['share-close', 'cross']]) icon($(id), name);
for (const b of document.querySelectorAll('[data-view]')) icon(b, b.dataset.view);
for (const b of document.querySelectorAll('[data-win]')) icon(b, { minimize: 'minus', maximize: 'box', close: 'cross' }[b.dataset.win]);
$('toggle').onclick = () => control('toggle'); $('prev').onclick = () => control('prev'); $('next').onclick = () => control('next');
document.addEventListener('click', e => {
  const d = e.target.closest?.('button')?.dataset;
  if (d?.view) show(d.view);
  if (d?.win === 'minimize') minimize(); else if (d?.win) invoke('window', { action: d.win });
  if (d && !panel()) e.target.closest('button').blur();
});
stage.addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  stage.classList.toggle('pick', now.seekable && !!lineAt(e.clientX, e.clientY));
});

let lastTapAt = 0, tapTimer = null;
stage.addEventListener('click', e => {
  if (isOpen() || PAGES.includes(view)) return;
  const l = now.seekable && lineAt(e.clientX, e.clientY);
  if (l) {
    clearTimeout(tapTimer);
    control('seek', Math.max(0, l.t - nudge()));
    return;
  }
  if (!isMobile()) return;
  const nowMs = performance.now();
  if (nowMs - lastTapAt < 290) {
    lastTapAt = 0;
    clearTimeout(tapTimer);
    control('toggle');
    touchDeckUntil = nowMs + 3500;
    return;
  }
  lastTapAt = nowMs;
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => {
    const t = performance.now();
    if (t < touchDeckUntil) {
      touchDeckUntil = 0;
    } else {
      touchDeckUntil = t + 5200;
      readVol();
    }
  }, 240);
});

let sx = 0, sy = 0, st = 0;
stage.addEventListener('touchstart', e => {
  if (e.touches.length !== 1 || isOpen() || PAGES.includes(view)) { st = 0; return; }
  sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = performance.now();
}, { passive: true });
stage.addEventListener('touchend', e => {
  if (!st || e.changedTouches.length !== 1) return;
  const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy, dt = performance.now() - st;
  st = 0;
  if (dt < 420 && Math.abs(dx) > 74 && Math.abs(dx) > Math.abs(dy) * 1.7) {
    clearTimeout(tapTimer);
    control(dx < 0 ? 'next' : 'prev');
  }
}, { passive: true });

addEventListener('keydown', e => {
  if (isOpen()) return;
  if (e.key === '/' || (e.key === 'k' && e.ctrlKey)) { e.preventDefault(); return openSearch(); }
  if (e.key === ',') return openSettings();
  if (e.ctrlKey || e.altKey || e.metaKey) return;
  const inSeek = e.target.type === 'range', onButton = e.target.tagName === 'BUTTON';
  const act = {
    ' ': () => !onButton && control('toggle'), n: () => control('next'), s: flipShuffle, r: stepRepeat, p: () => control('prev'),
    ArrowRight: () => !inSeek && now.seekable && control('seek', Math.min(now.dur, clock() + 5)),
    ArrowLeft: () => !inSeek && now.seekable && control('seek', Math.max(0, clock() - 5)),
    ArrowUp: () => !inSeek && !PAGES.includes(view) && setVol(+vol.value + .05), ArrowDown: () => !inSeek && !PAGES.includes(view) && setVol(+vol.value - .05), m: mute,
    '[': () => setNudge(nudge() - .1), ']': () => setNudge(nudge() + .1),
    v: () => show(ALL[(ALL.indexOf(view) + 1) % ALL.length]), z: () => show(view === 'focus' ? back : 'focus'), Escape: () => view === 'focus' && show(back), f: () => invoke('window', { action: 'fullscreen' }),
  }[e.key];
  if (act && act() !== false) e.preventDefault();
});

const flies = () => !look.calm && localStorage.widget !== 'off' && localStorage.wall !== '1';
let landed;
function leave(on) { opts.leaving = on; document.body.classList.toggle('leaving', on); document.body.classList.toggle('landing', !on); clearTimeout(landed); if (!on) landed = setTimeout(() => document.body.classList.remove('landing'), 700); }
async function minimize() {
  if (!flies() || opts.leaving) return invoke('window', { action: 'minimize' });
  const [x, y] = await invoke('widget_at') ?? [innerWidth - 456, innerHeight - 184], w = innerWidth / 2, h = innerHeight / 2;
  opts.away = [(x + 60) / w - 1, 1 - (y + 60) / h, 120 / w, 120 / h]; leave(true);
  setTimeout(() => invoke('window', { action: 'minimize' }), 500);
  setTimeout(() => { if (!down) leave(false); }, 1500);
}
let down = false;
globalThis.__TAURI__?.event.listen('away', e => { down = e.payload; if (down && flies()) { leave(true); opts.leave = 1; } if (!down) leave(false); });

let drawn = 0;
function frame(t) {
  requestAnimationFrame(frame);
  if (t - drawn < (look.less ? 30 : 11)) return;
  drawn = t; draw(t); hover(t); controls(t);
  document.body.classList.toggle('titled', titleOnStage());
  if (lyrics.synced) { const i = activeLine(lyrics.lines, lyricTime()); if (i !== spoken) { spoken = i; put($('spoken'), lyrics.lines[i]?.text || ''); } }
}
requestAnimationFrame(frame);
start();
