// Updates: looked for at start and every six hours, downloaded & installed via GitHub Releases on Android.
import { invoke } from './core.js';

const $ = id => document.getElementById(id), auto = () => localStorage.update !== '0';
let ready = '', busy = false, mine = '';
const say = (text, bad) => { $('up-say').textContent = text; $('up-say').classList.toggle('bad', !!bad); };
function paint() {
  $('up-go').textContent = ready ? 'Install update' : 'Check now';
  $('gear').classList.toggle('news', !!ready);
  $('gear').title = ready ? `Settings. Halftone ${ready} is ready` : 'Settings';
  say(ready ? `Halftone ${ready} is ready on GitHub. Tap Install update to download and install.` : `This is Halftone ${mine || 'Android'}.`);
}
async function look(asked) {
  if (busy || ready) return;
  busy = true; $('up-go').disabled = true; if (asked) say('Checking GitHub…');
  try { ready = await invoke('update_find') || ''; paint(); if (asked && !ready) say(`Halftone ${mine} is the latest version.`); }
  catch (e) { if (asked) say(e.message || String(e), true); }
  busy = false; $('up-go').disabled = false;
}
$('up-go').onclick = async () => {
  if (!ready) return look(true);
  $('up-go').disabled = true;
  say(`Downloading Halftone ${ready}…`);
  try { await invoke('update_now'); say('Installer opened. Follow the Android prompt to finish updating.'); }
  catch (e) { say(e.message || String(e), true); }
  $('up-go').disabled = false;
};
$('up-on').checked = auto(); $('up-on').onchange = e => { localStorage.update = e.target.checked ? '1' : '0'; if (auto()) look(); };
Promise.resolve(invoke('plugin:app|version')).catch(() => '').then(v => { mine = v || ''; paint(); });
setTimeout(() => auto() && look(), 8000); setInterval(() => auto() && look(), 6 * 3600e3);
