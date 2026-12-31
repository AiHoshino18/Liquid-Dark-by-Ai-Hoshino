// Online library (Settings > Library > Online library): the page, its sheets and the wording. The work is done on the phone by OnlineHub.java / OnlineCore.java.
// main.js hands over what it owns (makeOnline({ ... })); everything exported on its own is pure and tested in tests/online-library.test.mjs.
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const KINDS = {
  jellyfin: { name: 'Jellyfin', sub: 'Your Jellyfin server, with its covers and lyrics.', hint: 'Address, like 192.168.1.5:8096', user: 'User name', pass: 'Password', needUser: true },
  subsonic: { name: 'Navidrome or Subsonic', sub: 'Navidrome, Airsonic, Gonic, LMS and every other server Subsonic apps can use.', hint: 'Address, like 192.168.1.5:4533', user: 'User name', pass: 'Password', needUser: true },
  webdav: { name: 'WebDAV or Nextcloud', sub: 'A music folder on Nextcloud, ownCloud, a NAS or any WebDAV server.', hint: 'Address of the folder, like https://my.cloud/remote.php/dav/files/me/Music', user: 'User name', pass: 'Password (Nextcloud: an app password)', needUser: false },
  smb: { name: 'Shared folder (PC or NAS)', sub: 'A folder shared in your home network: Windows, Mac, Synology, QNAP, Samba.', hint: 'Address, like 192.168.1.5/Music', user: 'User name (empty = guest)', pass: 'Password', needUser: false },
  gdrivelink: { type: 'gdrive', group: 'g', name: 'Google Drive folder link', sub: 'A whole folder you shared as “Anyone with the link”. New songs show up by themselves.', hint: 'Folder link', pass: 'Google API key', needUser: false,
    steps: [
      'In Google Drive: the folder\'s ⋮ > Share > General access > <b>Anyone with the link</b>, then Copy link.',
      'Open <a href="https://console.cloud.google.com/">console.cloud.google.com</a> and sign in. Pick a project at the top, or make a new one with any name. It is free: ignore “Free trial ended” and “Activate”.',
      '<a href="https://console.cloud.google.com/apis/library/drive.googleapis.com">Google Drive API</a>: tap <b>Enable</b>. By hand: APIs &amp; Services > Library, search “Google Drive API” (it is under Google Workspace).',
      '<a href="https://console.cloud.google.com/apis/credentials">Credentials</a> > Create credentials > <b>API key</b>.',
      'Under “Select API restrictions” tick <b>Google Drive API</b> and tap OK. Leave “Application restrictions” on <b>None</b>. Tap Create.',
      'Copy the key. Paste the link and the key below. Keep the key to yourself.',
    ] },
  gdrive: { type: 'gdrive', group: 'g', name: 'Google Drive sign-in', sub: 'Your own private Drive, or one folder of it, with your Google account. New songs show up by themselves.', hint: 'Folder link (empty = all of your Drive)', user: 'Client ID', pass: 'Client secret', needUser: true, google: true,
    steps: [
      'Open <a href="https://console.cloud.google.com/">console.cloud.google.com</a> and sign in. Pick a project at the top, or make a new one with any name. It is free: ignore “Free trial ended” and “Activate”.',
      '<a href="https://console.cloud.google.com/apis/library/drive.googleapis.com">Google Drive API</a>: tap <b>Enable</b>. By hand: APIs &amp; Services > Library, search “Google Drive API” (it is under Google Workspace).',
      '<a href="https://console.cloud.google.com/auth/overview">OAuth consent screen</a> > Get started: any app name, your email, Audience <b>External</b>, your email again, then Create.',
      '<a href="https://console.cloud.google.com/auth/audience">Audience</a> > Test users > <b>Add users</b>: type the Gmail address of the Drive you want to use, then Save. Without this Google blocks the sign-in.',
      '<a href="https://console.cloud.google.com/auth/clients">Clients</a> > Create client > Application type <b>Desktop app</b> > Create.',
      'Copy the <b>Client ID</b> and the <b>Client secret</b> right away (the secret is shown only once) and paste both below. Keep them to yourself.',
      'Tap Sign in with Google below. At “Google hasn\'t verified this app” tap <b>Continue</b>, not Back to safety: it is your own project. Tap Continue again when it asks for access to your Drive.',
      'Come back to Liquid Dark. If the page in the browser keeps loading, come back anyway.',
      'To stay signed in: while the project is in “Testing”, Google signs you out after 7 days. Fill in what <a href="https://console.cloud.google.com/auth/branding">Branding</a> asks for, then Audience > <b>Publish app</b>, and sign in here once more. The warning then has Advanced > Go to … instead of Continue.',
    ] },
};
/** Which form a connected server uses. */
export const formOf = s => (s.type === 'gdrive' ? (s.user ? 'gdrive' : 'gdrivelink') : s.type);
export const kindName = t => (t === 'files' ? 'Copied into the app' : t === 'gdrive' ? 'Google Drive' : (KINDS[t] || { name: t }).name);

/** "auth: The server refused" -> { code, text } */
export const splitErr = e => { const m = String((e && e.message) || e || '').replace(/^Error:\s*/, ''), x = m.match(/^(auth|forbidden|unreachable|cert|notfound|server|input|proxy|busy|tokenauth):\s*([\s\S]*)$/); return x ? { code: x[1], text: x[2] } : { code: '', text: m }; };
/** One sentence a person can act on. */
export function errText(code, text, name = 'The server') {
  const t = String(text || '').trim();
  switch (code) {
    case 'auth': return 'Wrong user name or password, or this account may not open it.';
    case 'forbidden': return 'This account may not open it.';
    case 'unreachable': return `${name} can not be reached. Is it switched on, and are you on the right Wi-Fi or VPN?`;
    case 'cert': return `${name} now shows a different security certificate. Sign in again to check it.`;
    case 'notfound': return t || 'That is not on the server.';
    case 'proxy': return 'The proxy did not work. Check Online library > Proxy.';
    case 'busy': return 'It is being read already.';
    default: return t || 'Something went wrong.';
  }
}
const n = (x, one, many = one + 's') => `${(+x || 0).toLocaleString('en-US')} ${+x === 1 ? one : many}`;
export function ago(at, now = Date.now()) {
  if (!at) return 'not read yet'; const m = Math.floor((now - at) / 60000);
  return m < 1 ? 'checked just now' : m < 60 ? `checked ${n(m, 'minute')} ago` : m < 1440 ? `checked ${n(Math.floor(m / 60), 'hour')} ago` : `checked ${n(Math.floor(m / 1440), 'day')} ago`;
}
export function progressText(p) {
  if (!p) return ''; const of = p.total ? ` ${(+p.done || 0).toLocaleString('en-US')} of ${(+p.total).toLocaleString('en-US')}` : p.done ? ` ${(+p.done).toLocaleString('en-US')}` : '';
  return p.phase === 'copy' ? `Copying songs…${of}` : p.phase === 'covers' ? `Getting covers…${of}` : p.phase === 'songs' ? `Reading songs…${of}` : `Asking for the list…${of}`;
}
/** The grey line under a server's name. */
export function statusText(s, prog, now = Date.now()) {
  if (prog || s.syncing) return progressText(prog || { phase: 'list' });
  const out = [s.type === 'files' ? kindName('files') : kindName(s.type)];
  if (!s.on) return out.concat('off').join(' · ');
  out.push(n(s.count, 'song')); if (s.type !== 'files') out.push(ago(s.at, now));
  return out.join(' · ');
}
export function doneText(r, name) {
  const a = []; if (r.added) a.push(n(r.added, 'new song')); if (r.removed) a.push(`${n(r.removed, 'song')} gone`); if (!a.length) a.push(r.count ? 'no new songs' : 'no songs found');
  if (r.skipped) a.push(`${n(r.skipped, 'song')} in a format the app can not play`); if (r.failed) a.push(`${n(r.failed, 'song')} could not be read`);
  return `${name}: ${a.join(', ')}`;
}
/** Which servers the quiet check reads: on, not busy, not refused, last read over `every` ago. */
export const dueForCheck = (list, now, tried = {}, every = 30 * 60000) => (list || []).filter(s => s.type !== 'files' && s.on && !s.syncing && !/^(auth|cert):/.test(s.error || '') && now - (s.at || 0) > every && now - (tried[s.id] || 0) > 10 * 60000).map(s => s.id);
export const proxyText = p => (p && p.on ? `${p.type === 'socks5' ? 'SOCKS5' : 'HTTP'} · ${p.host}:${p.port}` : 'Off - using a direct connection');

export function makeOnline({ Native, pc = false, $, sheetHtml, closeSheet, toast, I, redraw, isOpen, reload, autoOn, log }) {
  let st = null, form = null, asked = false; const prog = {}, tried = {};
  const src = id => ((st && st.sources) || []).find(s => s.id === id);
  const take = r => { if (r && r.sources) st = r; return r; };
  const load = () => Native.online('State').then(r => { take(r); draw(); }).catch(e => { log('online: ' + splitErr(e).text); st = st || { sources: [], proxy: {}, supported: true }; draw(); });
  const draw = () => { if (isOpen()) redraw(); };
  const btn = (act, title, sub, data = '', chev = true) => `<button class="setrow" data-act="${act}" ${data} style="width:100%;text-align:left"><span class="tx"><b>${title}</b><span>${sub}</span></span>${chev ? I.chev : ''}</button>`;

  const adds = g => Object.entries(KINDS).filter(([, v]) => !!v.group === g).map(([k, v]) => btn('onl-add', v.name, v.sub, `data-kind="${k}"`)).join('');
  function page() {
    if (!st) { if (!asked) { asked = true; load(); } }
    const l = (st && st.sources) || [], ok = !st || st.supported !== false;
    const row = s => { const e = splitErr(s.error); return btn('onl-open', esc(s.name), `<span id="onl-${esc(s.id)}">${esc(statusText(s, prog[s.id]))}</span>${s.on && s.error && !prog[s.id] ? `<span class="onlbad">${esc(errText(e.code, e.text, s.name))}</span>` : ''}`, `data-id="${esc(s.id)}"`); };
    return `<div class="top"><button class="gbtn" data-act="back">${I.back}</button><b style="font-size:1.25rem">Online library</b><span style="width:44px"></span></div>
    ${l.length ? `<div class="sethead">Connected</div><div class="setcard">${l.map(row).join('')}</div>` : '<div class="setrow"><div class="tx"><span>Songs on your own server or cloud show up in your library next to the ones on this ' + (pc ? 'PC' : 'phone') + ': albums, artists, search, playlists, lyrics and widgets all work the same.</span></div></div>'}
    ${ok ? `<div class="sethead">Connect a server</div><div class="setcard">${adds(false)}</div>` : '<div class="setrow"><div class="tx"><span>Servers need Android 8 or newer. Adding songs from Google Drive works on this phone.</span></div></div>'}
    <div class="sethead">Google Drive and other apps</div><div class="setcard">${ok ? adds(true) : ''}${btn('onl-files', 'Pick songs', pc ? 'Pick songs from the Google Drive, OneDrive or Dropbox folder on this PC, or any other place. They are copied into the app. Tip: a whole Drive folder that Google Drive for desktop keeps on this PC can simply be a music folder.' : 'No set-up. Pick songs from Google Drive, OneDrive, Dropbox or any app in Android\'s file picker, one by one or many at once. They are copied to this phone, so they also play without internet.')}</div>
    ${ok ? `<div class="sethead">Network</div><div class="setcard">${btn('onl-proxy', 'Proxy', esc(proxyText(st && st.proxy)))}</div>` : ''}
    <div class="setrow"><div class="tx"><span>Songs on a server are played from there, so they need a connection. Passwords are stored encrypted on this ${pc ? 'PC' : 'phone'} and are never part of an export. Tags, covers and lyrics of these songs can not be changed from here.</span></div></div>`;
  }

  /* ---------- sheets ---------- */
  const field = (id, label, value, o = {}) => `<label class="onlf"><span>${label}</span><input id="${id}" type="${o.type || 'text'}" value="${esc(value)}" placeholder="${esc(o.hint || '')}" ${o.mode ? `inputmode="${o.mode}"` : ''} autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"></label>`;
  const val = id => { const e = $('#' + id); return e ? e.value : ''; };
  const msg = (t, bad) => { const e = $('#onlmsg'); if (e) { e.textContent = t; e.className = bad ? 'onlbad' : ''; } };
  function connectSheet(kind, s, keep) {
    const k = KINDS[kind], f = keep || { kind, type: k.type || kind, id: s ? s.id : '', url: s ? s.url : '', user: s ? s.user : '', pass: '', name: s ? s.name : '', pin: '' }; form = f;
    $('#sheet').innerHTML = sheetHtml(`<b>${s ? 'Sign in again' : k.name}</b>
      ${k.steps ? `<details class="onlsteps"${s ? '' : ' open'}><summary>How to set it up, step by step</summary><ol>${k.steps.map(x => `<li>${x}</li>`).join('')}</ol></details>` : ''}${field('onl-url', k.group ? 'Folder link' : 'Address', f.url, { hint: k.hint, mode: 'url' })}${k.user ? field('onl-user', k.user, f.user) : ''}${field('onl-pass', k.pass, f.pass, { type: 'password' })}${field('onl-name', 'Name in the app (optional)', f.name)}
      <p id="onlmsg" role="status" aria-live="polite"></p><div class="actions"><button data-act="sheet-close">Cancel</button><button data-act="onl-connect">${k.google ? 'Sign in with Google' : 'Connect'}</button></div>`);
  }
  let going = null;   // the form that is being sent: another one may be opened meanwhile (a Google sign-in can wait for minutes)
  async function connect(pin) {
    if (!form || going === form) return; const k = KINDS[form.kind];
    if ($('#onl-url')) Object.assign(form, { url: val('onl-url').trim(), user: val('onl-user').trim(), pass: val('onl-pass'), name: val('onl-name').trim() });
    if (pin !== undefined) form.pin = pin;
    if (!form.url && !k.google) return msg(k.group ? 'Paste the folder link.' : 'Type the address.', true); if (k.needUser && !form.user) return msg(k.google ? 'Paste the client ID.' : 'Type the user name.', true); if (k.group && !form.pass) return msg(k.google ? 'Paste the client secret.' : 'Paste the API key.', true);
    going = form; msg(k.google ? 'Finish the sign-in in the browser, then come back…' : 'Connecting…'); const mine = form;
    try {
      const r = take(await Native.online(k.google ? 'Google' : 'Connect', { ...form })); if (form === mine && ($('#onlmsg') || pin !== undefined)) closeSheet(); if (form === mine) form = null; draw(); sync(r.id, true);
    } catch (e) {
      const x = splitErr(e); if (form !== mine) return;
      if (x.code === 'cert') $('#sheet').innerHTML = sheetHtml(`<b>Trust this server?</b><p>It is not possible to check who made this server's security certificate. That is normal for a server at home that made its own. On the internet it can mean someone is in between.</p><p class="onlfp">${esc((x.text.match(/.{1,4}/g) || []).join(' '))}</p><div class="actions"><button data-act="sheet-close">Cancel</button><button data-act="onl-trust" data-pin="${esc(x.text)}">Trust it</button></div>`);
      else { if (!$('#onlmsg')) connectSheet(form.kind, form.id ? src(form.id) : null, form); msg(x.code === 'unreachable' ? errText(x.code, x.text) + ' ' + x.text + '.' : errText(x.code, x.text), true); }
    } finally { if (going === mine) going = null; }
  }
  function openSheet(s) {
    const it = (act, label, d = '') => `<button class="row" data-act="${act}" data-id="${esc(s.id)}" ${d}><span class="lbl" style="font-size:1.0625rem">${label}</span></button>`, e = splitErr(s.error), f = s.type === 'files';
    const note = [f ? 'Songs you picked. They are copies inside the app.' : `${s.type === 'gdrive' ? (s.user ? 'Signed in with Google' : 'Shared folder link') + (s.url ? ' · ' + esc(s.url) : '') : esc(s.url) + (s.user ? ' · ' + esc(s.user) : '')}`];
    if (s.error) note.push(`<span class="onlbad">${esc(errText(e.code, e.text, s.name))}</span>`);
    if (s.skipped) note.push(`${n(s.skipped, 'song is', 'songs are')} in a format the app can not play (WMA, APE and similar) and left out.`);
    if (s.failed) note.push(`${n(s.failed, 'song')} could not be read; the next check tries again.`);
    if (s.plainHttp) note.push('This address starts with http, so your password and music travel unprotected over the internet. Use an https address if the server has one.');
    $('#sheet').innerHTML = sheetHtml(`<b>${esc(s.name)}</b>${note.map(x => `<p>${x}</p>`).join('')}
      ${f ? it('onl-files', 'Add more songs') : it('onl-sync', 'Check for new songs')}${it('onl-toggle', s.on ? 'Hide its songs' : 'Show its songs')}${f ? '' : it('onl-edit', 'Change address or sign in again')}${it('onl-rm', f ? 'Remove these songs' : 'Remove this server')}<div class="actions"><button data-act="sheet-close">Close</button></div>`);
  }
  function proxySheet() {
    const p = (st && st.proxy) || {}, ty = p.type === 'socks5' ? 'socks5' : 'http';
    $('#sheet').innerHTML = sheetHtml(`<b>Proxy</b><p>For Jellyfin, Navidrome, WebDAV and connected Google Drive folders. Shared folders at home always connect directly.</p>
      <div class="setrow onlsw"><div class="tx"><b>Use a proxy</b></div><button class="toggle ${p.on ? 'on' : ''}" id="onl-pon" data-act="onl-pon" aria-label="Use a proxy"></button></div>
      <div class="hsseg gearseg" id="onl-pty">${[['http', 'HTTP'], ['socks5', 'SOCKS5']].map(([v, l]) => `<button class="chip ${ty === v ? 'sel' : ''}" data-act="onl-pty" data-v="${v}">${l}</button>`).join('')}</div>
      ${field('onl-ph', 'Host', p.host || '', { hint: 'Like 10.0.0.2' })}${field('onl-pp', 'Port', p.port || '', { mode: 'numeric', hint: 'Like 8080' })}${field('onl-pu', 'User name (optional)', p.user || '')}${field('onl-pw', 'Password (optional)', '', { type: 'password', hint: p.hasPass ? 'Saved. Type to change it' : '' })}
      <p id="onlmsg" role="status" aria-live="polite">The password is stored encrypted on this ${pc ? 'PC' : 'phone'}.</p>
      <div class="actions"><button data-act="onl-ptest">Test</button><button data-act="onl-preset">Reset</button><button data-act="onl-psave">Save</button></div>`);
  }
  const proxyVals = () => { const w = val('onl-pw'), u = val('onl-pu').trim(), o = { on: $('#onl-pon').classList.contains('on'), type: ($('#onl-pty .sel') || { dataset: {} }).dataset.v || 'http', host: val('onl-ph').trim(), port: Math.floor(+val('onl-pp')) || 0, user: u }; if (w) o.pass = w; else if (!u) o.pass = ''; return o; };
  async function proxySave(test) {
    const v = proxyVals(), before = (st && st.proxy) || {};
    if (test) v.on = true;
    if (v.on && (!v.host || v.port < 1 || v.port > 65535)) return msg('Type the host and the port.', true);
    msg(test ? 'Testing…' : 'Saving…');
    try {
      take(await Native.online('Proxy', v));
      if (test) {
        try { const r = await Native.online('ProxyTest'); msg(`It works: ${r.host} answered through the proxy. ${before.on ? '' : 'The proxy is on now.'}`); $('#onl-pon') && $('#onl-pon').classList.add('on'); }
        catch (e) { const x = splitErr(e); if (!before.on) take(await Native.online('Proxy', { ...v, on: false })); msg(`No connection through this proxy. ${x.text}${before.on ? '' : ' It stays off.'}`, true); }
      } else { closeSheet(); toast(v.on ? 'Proxy on' : 'Proxy off'); }
      draw();
    } catch (e) { const x = splitErr(e); msg(errText(x.code === 'proxy' ? '' : x.code, x.text), true); }
  }

  /* ---------- reading ---------- */
  async function sync(id, tell) {
    const s = src(id); if (!s || prog[id]) return; const name = s.name; prog[id] = { phase: 'list' }; tried[id] = Date.now(); draw();
    try { const r = await Native.online('Sync', { id }); delete prog[id]; take(r); draw(); const x = r.result || {}; if (tell || x.added || x.removed) toast(doneText(x, name), 3500); if (tell || x.added || x.removed) await reload(); }
    catch (e) { delete prog[id]; const x = splitErr(e); log(`online: ${name}: ${x.code} ${x.text}`); await load(); if (tell) toast(errText(x.code, x.text, name), 4500); }
  }
  async function addFiles() {
    closeSheet();
    try {
      const r = take(await Native.online('AddFiles')); delete prog.files; draw(); const x = r.result || {}, a = [];
      if (x.added) a.push(`${n(x.added, 'song')} added`); if (x.had) a.push(`${n(x.had, 'song was', 'songs were')} there already`); if (x.failed) a.push(`${n(x.failed, 'file')} could not be added`);
      toast(a.join(', ') || 'Nothing was picked', x.failed ? 5000 : 3000); (x.errors || []).forEach(e => log('online: ' + e)); if (x.added) await reload();
    } catch (e) { delete prog.files; draw(); const x = splitErr(e); if (!/cancel/i.test(x.text)) toast(errText(x.code, x.text), 4500); }
  }
  const change = async (m, a, done) => { closeSheet(); try { take(await Native.online(m, a)); draw(); if (done) toast(done); await reload(); } catch (e) { const x = splitErr(e); toast(errText(x.code, x.text)); } };

  function action(act, d) {
    const s = d.id ? src(d.id) : null;
    switch (act) {
      case 'onl-add': connectSheet(d.kind); break;
      case 'onl-connect': connect(); break;
      case 'onl-trust': connect(d.pin); break;
      case 'onl-open': if (s) openSheet(s); break;
      case 'onl-edit': if (s) connectSheet(formOf(s), s); break;
      case 'onl-sync': closeSheet(); sync(d.id, true); break;
      case 'onl-toggle': if (s) change('Change', { id: s.id, on: !s.on }); break;
      case 'onl-rm': if (s) $('#sheet').innerHTML = sheetHtml(`<b>Remove ${esc(s.name)}?</b><p>${s.type === 'files' ? 'The copies in the app are deleted. The songs in Google Drive or the other app stay.' : 'Its songs leave this library. Nothing on the server is deleted. Favorites and playlists come back when you connect it again.'}</p><div class="actions"><button data-act="sheet-close">Cancel</button><button data-act="onl-rm-ok" data-id="${esc(s.id)}">Remove</button></div>`); break;
      case 'onl-rm-ok': change('Remove', { id: d.id }, 'Removed'); break;
      case 'onl-rmsong': change('RemoveSong', { uri: d.uri }, 'Song removed'); break;
      case 'onl-files': addFiles(); break;
      case 'onl-proxy': proxySheet(); break;
      case 'onl-pon': $('#onl-pon').classList.toggle('on'); break;
      case 'onl-pty': document.querySelectorAll('#onl-pty .chip').forEach(c => c.classList.toggle('sel', c.dataset.v === d.v)); break;
      case 'onl-ptest': proxySave(true); break;
      case 'onl-psave': proxySave(false); break;
      case 'onl-preset': change('Proxy', { on: false, type: 'http', host: '', port: 0, user: '', pass: '' }, 'Proxy off'); break;
      default: return false;
    }
    return true;
  }
  let readyBusy = false;
  function event(e) {
    if (e.phase === 'ready') { if (!readyBusy) { readyBusy = true; Promise.resolve(reload()).catch(() => {}).finally(() => { readyBusy = false; }); } return; }
    const fresh = !prog[e.id]; if (e.id === 'files' || !fresh) prog[e.id] = e; const el = document.getElementById('onl-' + e.id); if (el) el.textContent = progressText(e); else if (fresh && e.id === 'files') toast(progressText(e), 2500);
  }
  /** Quiet check for new songs: at start and when the app is opened again. */
  async function auto() { try { take(await Native.online('State')); } catch { return; } if (autoOn()) for (const id of dueForCheck(st.sources, Date.now(), tried)) await sync(id, false); }
  /** Rescan library also reads the servers. */
  const syncAll = async () => { if (!st) await load(); const l = ((st && st.sources) || []).filter(s => s.on && s.type !== 'files'); for (const s of l) await sync(s.id, true); return l.length; };
  return { page, action, event, auto, syncAll, playError: e => toast(errText(e.code, e.message, e.source || 'The server'), 4500) };
}

/* ---------- browser preview (no phone): a small pretend phone, so the page can be tried and tested on a computer ---------- */
export function demoOnline() {
  const o = { sources: [], proxy: { on: false }, supported: true }, copy = x => JSON.parse(JSON.stringify({ ...o, ...x }));
  return async (m, a = {}) => {
    await new Promise(r => setTimeout(r, 30)); const s = o.sources.find(x => x.id === a.id);
    if (m === 'Connect' || m === 'Google') {
      if (a.pass === 'wrong') throw new Error('auth: The server refused the sign-in (401)'); if (/nowhere/.test(a.url)) throw new Error('unreachable: nowhere did not answer (timeout)'); if (/self/.test(a.url) && !a.pin) throw new Error('cert: 0123456789abcdef0123456789abcdef');
      const id = a.id || 's' + (o.sources.length + 1), x = { id, type: a.type || s.type, name: a.name || kindName(a.type), url: a.url, user: a.user, on: true, count: 0, at: 0, skipped: 0, failed: 0, syncing: false, error: '', plainHttp: /^http:\/\/music\./.test(a.url) };
      if (s) Object.assign(s, x); else o.sources.push(x); return copy({ id });
    }
    if (m === 'Sync') { const add = s.count ? 0 : 1234; Object.assign(s, { count: 1234, at: Date.now(), skipped: 2, error: '' }); return copy({ result: { count: 1234, added: add, removed: 0, skipped: 2, failed: 0 } }); }
    if (m === 'Change') s.on = a.on; if (m === 'Remove') o.sources = o.sources.filter(x => x !== s);
    if (m === 'Proxy') o.proxy = { on: a.on, type: a.type, host: a.host, port: a.port, user: a.user, hasPass: !!a.pass };
    if (m === 'ProxyTest') { if (/bad/.test(o.proxy.host)) throw new Error('proxy: The proxy did not work: refused'); return copy({ host: 'api.github.com' }); }
    if (m === 'AddFiles') { let f = o.sources.find(x => x.id === 'files'); if (!f) o.sources.push(f = { id: 'files', type: 'files', name: 'Google Drive & files', on: true, count: 0, at: 0, error: '' }); f.count += 3; return copy({ result: { added: 3, had: 0, failed: 0, errors: [], count: f.count } }); }
    return copy({});
  };
}
