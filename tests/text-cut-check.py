"""v340 (owner: "make the explanations visible, they are cut off, especially in places like the Save lyrics screen"): opens the sheets with explanations
(Save lyrics for an .lrc song, an embedded song and a song with no lyrics, the lyrics editor, one line, tags, the song menu, Add to playlist, speakers,
sleep timer, queue, speed, lyrics style, time style, glass bar split, playlist menu, export formats, new playlist) and the whole Settings page, in
portrait and landscape, and FAILS when any explanation text is cut off with "…". Song / artist / album names in lists may stay one tidy line.
Run: python3 tests/text-cut-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'crawl'; OUT.mkdir(parents=True, exist_ok=True)
MAP = {'/@capacitor/core': 'tests/stubs/capacitor-core.js', '/@capacitor/app': 'tests/stubs/capacitor-app.js'}
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        path = self.path.split('?')[0]; dest = self.headers.get('Sec-Fetch-Dest', '')
        if path == '/':
            html = (ROOT / 'index.html').read_text().replace('<script type="module"', '<script type="importmap">{"imports":{"@capacitor/core":"/@capacitor/core","@capacitor/app":"/@capacitor/app"}}</script><link rel="stylesheet" href="/src/styles/tokens.css"><link rel="stylesheet" href="/src/styles/app.css">\n<script type="module"')
            return self._send(200, 'text/html', html.encode())
        if path in MAP: return self._send(200, 'text/javascript', (ROOT / MAP[path]).read_bytes())
        f = ROOT / path.lstrip('/')
        if not f.is_file(): return self._send(404, 'text/plain', b'nf')
        if f.suffix == '.css': return self._send(200, 'text/css', f.read_bytes()) if dest == 'style' else self._send(200, 'text/javascript', b'export default 1;')
        if f.suffix == '.json': return self._send(200, 'text/javascript', b'export default ' + f.read_bytes())
        return self._send(200, 'text/javascript' if f.suffix == '.js' else 'application/octet-stream', f.read_bytes())
    def _send(self, code, ctype, body):
        self.send_response(code); self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H); URL = f'http://127.0.0.1:{srv.server_address[1]}/'
threading.Thread(target=srv.serve_forever, daemon=True).start()
fails = []
def check(c, m):
    print(('PASS ' if c else 'FAIL ') + m)
    if not c: fails.append(m)

OUT = pw_helper.out_dir() / 'textcut'; OUT.mkdir(parents=True, exist_ok=True)
PORT, LAND = {'width': 390, 'height': 844}, {'width': 844, 'height': 390}
exe = pw_helper.chromium_exe()
# an element is "cut": text-overflow ellipsis (or nowrap + hidden) and its text is wider than its box. Names in song rows / cards / the mini player are allowed.
DET = """() => { const out = []; const NAME = 'button.row.song, .card, .mini, .mini-open, .np .titles, .lyr-t, .lyh-t, .qnowcard, .npuiprev .pv-n, .scanv-file, .resume .rt, .songwrap';
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el); if (cs.textOverflow !== 'ellipsis' && !(cs.overflow === 'hidden' && cs.whiteSpace.startsWith('nowrap'))) continue;
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || cs.visibility === 'hidden' || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    if (!el.textContent.trim() || el.scrollWidth <= el.clientWidth + 1) continue;
    if (el.closest(NAME) && !el.closest('#sheet .row:not(.song)')) continue;
    out.push((el.parentElement ? el.parentElement.className + ' > ' : '') + el.tagName.toLowerCase() + '.' + el.className + ' :: ' + el.textContent.trim().slice(0, 60)); }
  return [...new Set(out)]; }"""
def act(p, a, extra=''):
    p.evaluate(f"(() => {{ const b = document.createElement('button'); b.dataset.act = {a!r}; {extra} document.body.appendChild(b); b.click(); b.remove(); }})()"); p.wait_for_timeout(450)
def close(p): p.evaluate("(() => { const b = document.querySelector('#sheet [data-act=sheet-close]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
total = 0
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    for vp, vn in ((PORT, 'portrait'), (LAND, 'landscape')):
        ctx = br.new_context(viewport=vp, has_touch=True, is_mobile=vp is PORT); p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
        p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
        for _ in range(3):
            b = p.locator('button:visible', has_text='OK')
            if b.count(): b.first.click(); p.wait_for_timeout(300)
            else: break
        raw = [{'uri': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fa%20song%20with%20a%20very%20long%20file%20name%20for%20testing.flac', 'title': 'A song with a long name', 'album': 'Alb', 'artist': 'X', 'dur': 200, 'lrc': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fa%20song%20with%20a%20very%20long%20file%20name%20for%20testing.lrc', 'lyric': '[00:01.00]one'},
               {'uri': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fembedded%20lyrics%20song%20with%20a%20long%20name.opus', 'title': 'Embedded', 'album': 'Alb', 'artist': 'X', 'dur': 200, 'lyric': '[00:01.00]two'},
               {'uri': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fnone.m4a', 'title': 'No lyrics', 'album': 'Alb', 'artist': 'X', 'dur': 200}]
        p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
        p.evaluate("() => { __lf.Native.getLyrics = t => Promise.resolve(/\\.flac/.test(t.uri) ? { text: '[00:01.00]one', from: 'lrc', lrc: t.lrc } : /opus/.test(t.uri) ? { text: '[00:01.00]two', from: 'embedded' } : { text: '', from: '' }); __lf.Native.writeLrc = () => new Promise(() => {}); __lf.Native.writeTags = () => new Promise(() => {}); return 1; }")
        def look(where):
            global total; total += 1; c = p.evaluate(DET); check(not c, f'{vn} {where}: no explanation cut off {c[:4]}')
        def menu(title):
            p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
            p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
            p.evaluate(f"[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes({title!r})).querySelector('[data-act=trackmenu]').click()"); p.wait_for_timeout(450)
        for title, kind in (('A song with a long name', 'lrc'), ('Embedded', 'embedded'), ('No lyrics', 'none')):
            menu(title); look(f'song menu ({kind})')
            p.evaluate("document.querySelector('[data-act=tm-lytime]').click()"); p.wait_for_selector('.lyedtop'); p.wait_for_timeout(400); look(f'lyrics editor ({kind})')
            if p.locator('#lyedtext').count(): p.fill('#lyedtext', 'words'); p.wait_for_timeout(100)
            p.evaluate("document.querySelector('[data-act=lyt-save]').click()"); p.wait_for_timeout(450)
            if not p.evaluate("!!document.querySelector('#sheet .sheetbox')"): p.evaluate("document.querySelector('[data-act=lyt-save-ask]') && document.querySelector('[data-act=lyt-save-ask]').click()"); p.wait_for_timeout(400)
            look(f'Save lyrics ({kind})'); p.screenshot(path=str(OUT / f'{vn}-save-{kind}.png')); close(p)
            if p.locator('.lyedrow .lyedtxt').count():
                p.evaluate("document.querySelector('.lyedrow .lyedtxt').click()"); p.wait_for_timeout(400); look(f'one line sheet ({kind})'); close(p)
            p.evaluate("document.querySelector('[data-act=lyt-close]').click()"); p.wait_for_timeout(400)
            p.evaluate("(() => { const s = document.querySelector('#sheet .sheetbox'); if (s) { const b = s.querySelector('[data-act=sheet-close], [data-act=lyt-discard-ok], [data-act=lyt-exit]'); if (b) b.click(); } })()"); p.wait_for_timeout(300)
        menu('A song with a long name'); p.evaluate("document.querySelector('[data-act=tm-tags]') && document.querySelector('[data-act=tm-tags]').click()"); p.wait_for_timeout(450); look('Edit tags'); close(p)
        menu('A song with a long name'); p.evaluate("document.querySelector('[data-act=tm-addpl]') && document.querySelector('[data-act=tm-addpl]').click()"); p.wait_for_timeout(450); look('Add to playlist'); close(p)
        p.evaluate("__lf.demoPlay && __lf.demoPlay()"); p.wait_for_timeout(400)
        act(p, 'open-np'); p.wait_for_timeout(300)
        for a in ['queue', 'sleep', 'np-speaker', 'speed', 'trackmenu']:
            p.evaluate(f"(() => {{ const b = document.querySelector('#np [data-act={a}]'); if (b) b.click(); }})()"); p.wait_for_timeout(450); look('Now Playing ' + a); close(p)
        act(p, 'close-np') ; p.evaluate("(() => { const b = document.querySelector('#np [data-act=np-close], #np [data-act=close-np]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
        for a in ['lyricstyle', 'timestyle', 'bsplit', 'newpl', 'plexport', 'pick-open']:
            act(p, a); look('sheet ' + a); close(p)
        p.evaluate("__lf.push('playlists')"); p.wait_for_timeout(400); act(p, 'plmenu'); look('playlist menu'); close(p)
        p.evaluate("__lf.push('settings')"); p.wait_for_timeout(500)
        for y in range(0, 30000, 500):
            p.evaluate(f"(() => {{ for (const s of [document.querySelector('#sub'), document.scrollingElement, ...document.querySelectorAll('#sub *')]) if (s && s.scrollHeight > s.clientHeight + 20 && getComputedStyle(s).overflowY !== 'visible') s.scrollTop = {y}; }})()"); p.wait_for_timeout(30)
            c = p.evaluate(DET)
            if c: check(False, f'{vn} Settings (scrolled {y}): explanation cut off {c[:3]}'); break
        else: check(True, f'{vn} Settings, whole page: no explanation cut off')
        check(not errs, f'{vn}: no page errors {errs[:2]}')
        ctx.close()
    br.close()
print(f'{total} screens / sheets looked at'); print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
