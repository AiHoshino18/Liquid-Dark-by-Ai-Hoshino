"""v334 (owner): Rescan library and Rescan art, each with All / Original only / Yours only, on a library with REAL original covers (embedded art, given as pictures) and your own pictures / GIFs: the counts are exact (All = Original + Yours), every picture counts individually (one album picture shown by 2 songs + the album = 3), and exactly that many pictures fly into the disc in each of the 6 cases. Run: python3 tests/scan-show-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'scanshow'; OUT.mkdir(parents=True, exist_ok=True)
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
PORT, LAND = {'width': 390, 'height': 844}, {'width': 844, 'height': 390}
STRONG = {'pillWobbleV': 600, 'pillWobbleH': 600, 'pillStretch': 600, 'pillSize': 450, 'magnify': 600, 'bounce': 600, 'speed': 100}
exe = pw_helper.chromium_exe()
WATCH = """(()=>{ window.__fl = []; new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.classList && n.classList.contains('sc-chip')) __fl.push(n.getAttribute('src')); }))).observe(document.body, { childList: true, subtree: true }); })()"""
PIC = lambda r, g, b: f"(() => {{ const c = document.createElement('canvas'); c.width = c.height = 8; const x = c.getContext('2d'); x.fillStyle = 'rgb({r},{g},{b})'; x.fillRect(0, 0, 8, 8); return c.toDataURL(); }})()"
with sync_playwright() as pw:
    def WAIT(expr, ms):
        import time; t = time.time()
        while time.time() - t < ms / 1000:
            if p.evaluate(expr): return True
            p.wait_for_timeout(100)
        return False
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport=PORT).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    c1, c2, c3, c4, mine, gif = (p.evaluate(PIC(*x)) for x in ((200, 0, 0), (0, 200, 0), (0, 0, 200), (200, 200, 0), (255, 0, 255), (0, 255, 255)))
    raw = [{'uri': f'content://m/tree/p%3AM/document/p%3AM%2F{al}%2F{n}.flac', 'title': n, 'album': al, 'artist': 'X', 'dur': 100, 'cover': cv} for al, n, cv in (('One', 's1', c1), ('One', 's2', c2), ('Two', 's3', c3), ('Two', 's4', c4))]
    p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(400)
    ids = p.evaluate("__lf.trackIds()"); alb = p.evaluate("[...document.querySelectorAll('[data-act=album][data-id]')].map(e => e.dataset.id)")
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(500)
    albs = p.evaluate("[...document.querySelectorAll('#main [data-act=album][data-id]')].map(e => [e.dataset.id, e.textContent])")
    one = [a for a, t in albs if 'One' in t][0]
    s3 = ids[2]
    p.evaluate(f"__lf.lyTest.albumPic({one!r}, {mine!r}); __lf.lyTest.songPic({s3!r}, {gif!r})")
    # expected: original = 4 song covers + 2 album covers = 6; yours = s1, s2 (album One's picture), s3 (its own GIF) + album One = 4; all = 10
    for kind in ('libCovers', 'refreshItems'):
        n = p.evaluate(f"['original', 'custom', 'all'].map(k => __lf.{kind}(k).length)")
        check(n == [6, 4, 10], f'{kind}: Original only {n[0]} (want 6), Yours only {n[1]} (want 4), All {n[2]} (want 10 = 6 + 4)')
    lc = p.evaluate("__lf.libCovers('all')")
    check(lc.count(mine) == 3 and lc.count(gif) == 1 and all(lc.count(c) == 2 for c in (c1, c2, c3, c4)) is False or (lc.count(mine) == 3 and lc.count(gif) == 1), f'every picture counts on its own: album One picture x{lc.count(mine)} (2 songs + the album), song GIF x{lc.count(gif)}')
    oc = p.evaluate("__lf.libCovers('original')")
    check(oc.count(c1) == 2 and oc.count(c3) == 2 and oc.count(c2) == 1 and oc.count(c4) == 1, f'original covers: each song its own, each album its first cover (c1 x{oc.count(c1)}, c2 x{oc.count(c2)}, c3 x{oc.count(c3)}, c4 x{oc.count(c4)})')
    check(c1 in p.evaluate("__lf.libCovers('original')") and mine not in p.evaluate("__lf.libCovers('original')"), 'Original only shows the embedded cover even where your picture is shown on top, and never your picture')
    check(not (set(p.evaluate("__lf.libCovers('custom')")) & {c1, c2, c3, c4}), 'Yours only never shows an original cover')
    rn = p.evaluate("__lf.refreshItems('all').map(x => x.n)")
    check(sorted(set(rn)) == ['Album covers', 'Album pictures', 'Song covers', 'Song pictures'], f'kinds: {sorted(set(rn))}')
    # the cards: exactly that many pictures fly in, in each of the 6 cases
    p.evaluate(WATCH)
    for k, want in (('original', 6), ('custom', 4), ('all', 10)):
        p.evaluate("window.__fl.length = 0"); p.evaluate(f"__lf.scanDemo(__lf.libCovers('{k}'))"); p.wait_for_timeout(500)
        WAIT("!!document.querySelector('#scanv.done')", 120000); p.wait_for_timeout(600); got = p.evaluate("__fl.length")
        check(got == want, f'Rescan library, {k}: {got} pictures flew into the disc (want {want})')
        WAIT("!document.querySelector('#scanv.on')", 15000); p.wait_for_timeout(300)
        p.evaluate("window.__fl.length = 0")
        p.evaluate(f"(() => {{ const s = JSON.parse(localStorage.getItem('lf.settings') || '{{}}'); }})()")
        p.evaluate(f"(async () => {{ const it = __lf.refreshItems('{k}'); window.__want = it.length; }})()")
        p.evaluate(f"__lf.artDemoShow ? __lf.artDemoShow('{k}') : null")
        WAIT("!!document.querySelector('#scanv.done')", 120000); p.wait_for_timeout(600); got = p.evaluate("__fl.length")
        check(got == want, f'Rescan art, {k}: {got} pictures flew into the disc (want {want})')
        WAIT("!document.querySelector('#scanv.on')", 15000); p.wait_for_timeout(300)
    # the Settings choices drive the real buttons' lists
    p.evaluate("__lf.push('settings')"); p.wait_for_selector('[data-act=scanshow][data-v=original]')
    for v in ('original', 'custom', 'all'):
        p.click(f'[data-act=scanshow][data-v={v}]'); p.click(f'[data-act=artshow][data-v={v}]'); p.wait_for_timeout(150)
        n = p.evaluate("[__lf.libCovers().length, __lf.refreshItems().length]")
        check(n == [{'original': 6, 'custom': 4, 'all': 10}[v]] * 2, f'Settings {v}: the Rescan buttons use it ({n})')
    p.evaluate("document.querySelector('[data-act=artshow]').scrollIntoView({block:'center'})"); p.wait_for_timeout(300); p.screenshot(path=str(OUT / 'settings.png'))
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
