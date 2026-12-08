"""v395 browser check: (1) a Settings switch that shows or hides other rows changes the page AT ONCE (owner video: Apple style header -> Header cover took seconds);
(2) long song / artist / album names are never cut with "…": they wrap, the player keeps its buttons on screen, the mini player slides a long name across."""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent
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


OUT = ROOT / 'tests' / 'out' / 'v395'; OUT.mkdir(parents=True, exist_ok=True)
LONGT = 'Life Of The Party (Original Extended Version From The Trilogy Sessions)'
LONGA = 'The Weeknd, Daft Punk, Kendrick Lamar and The Orchestra Of Starlight'
LONGAL = 'Thursday (The Complete Original Mixtape Collection, Deluxe Edition)'
CUT = """(() => { const W = innerWidth, H = innerHeight, bad = [];
  for (const e of document.querySelectorAll('#main *, #sub *, #np *, #mini *, #lyr *, #sheet *')) {
    if (!e.textContent.trim() || e.children.length) continue;
    const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = e.getBoundingClientRect(); if (!r.width || r.bottom < 0 || r.top > H) continue;
    if (e.closest('.mq, .lyedtxt, .hscroll, .tabbar, #tabs')) continue;
    const t = e.textContent.trim().slice(0, 40);
    if (cs.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) bad.push('… ' + t);
    else if (cs.overflow === 'hidden' && cs.whiteSpace === 'nowrap' && e.scrollWidth > e.clientWidth + 1 && !e.closest('.mqon')) bad.push('cut ' + t);
    else if (r.right > W + 2 && !e.closest('.mqon')) bad.push('off screen ' + t + ' ' + Math.round(r.right));
  } return [...new Set(bad)].slice(0, 6); })()"""
exe = pw_helper.chromium_exe()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1); p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.add_init_script("setInterval(() => { const b = [...document.querySelectorAll('#sheet .pbody button, #sheet .popcard button')].find(x => /^OK$/.test(x.textContent.trim())); if (b) b.click(); }, 250)")
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(900)
    # ---- 1. every switch on every Settings page: the page right after the tap = the page opened fresh
    rows = "[...document.querySelectorAll('#sub .setrow, #sub .row')].map(r => (r.querySelector('b') || r).textContent.trim().slice(0, 40)).filter(Boolean).join(' | ')"
    pages = ['settings', 'npui', 'homeset', 'animation', 'lyranim']
    tested = 0; slow = []
    for pg in pages:
        p.evaluate(f"__lf.push('{pg}')"); p.wait_for_timeout(600)
        keys = p.evaluate("[...document.querySelectorAll('#sub .toggle[data-act]')].map(t => [t.dataset.act, t.dataset.k || ''])")
        for act, k in keys:
            sel = f'#sub .toggle[data-act="{act}"]' + (f'[data-k="{k}"]' if k else '')
            if act == 'tabtg' or k in ('motion', 'contrast'): continue
            el = p.locator(sel).first
            if not el.count(): continue
            el.scroll_into_view_if_needed(); el.click(); p.wait_for_timeout(120)
            now = p.evaluate(rows)
            p.evaluate("__lf.go('home')"); p.wait_for_timeout(150); p.evaluate(f"__lf.push('{pg}')"); p.wait_for_timeout(300)
            fresh = p.evaluate(rows)
            if now != fresh: slow.append(f'{pg}:{k or act}')
            el = p.locator(sel).first; el.scroll_into_view_if_needed(); el.click(); p.wait_for_timeout(150)   # back as it was
            tested += 1
        p.evaluate("__lf.go('home')"); p.wait_for_timeout(300)
    check(tested >= 20, f'{tested} switches tapped on {len(pages)} Settings pages')
    check(not slow, f'every switch: the rows it shows or hides are there AT ONCE (0.12 s after the tap), the same as when the page is opened fresh {slow[:6]}')
    # the owner's case: Apple style header on / off -> Header cover row
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(500)
    has = lambda: p.evaluate("[...document.querySelectorAll('#sub .setrow b')].some(b => b.textContent.trim() === 'Header cover')")
    t = p.locator('#sub .toggle[data-k="lyHead"]').first; t.scroll_into_view_if_needed(); h0 = has()
    t.click(); p.wait_for_timeout(60); h1 = has(); t = p.locator('#sub .toggle[data-k="lyHead"]').first; t.click(); p.wait_for_timeout(60); h2 = has()
    check(h0 and not h1 and h2, f'Apple style header off: "Header cover" goes at once; on: it is back at once ({h0} -> {h1} -> {h2})')
    t = p.locator('#sub .toggle[data-k="lyHead"]').first; t.scroll_into_view_if_needed(); t.screenshot(path=str(OUT / '0_switch.png'))
    p.evaluate("__lf.go('home')"); p.wait_for_timeout(400)
    # ---- 2. long names
    p.evaluate("""([T, A, AL]) => import('/src/data.js').then(d => { const a = d.albums[0]; a.title = AL; a.artist = A; d.tracks.filter(t => t.albumId === a.id).forEach((t, i) => { t.title = i ? T + ' ' + i : T; }); return a.id; })""", [LONGT, LONGA, LONGAL])
    aid = p.evaluate("import('/src/data.js').then(d => d.albums[0].id)")
    for W, H, tag in [(390, 844, 'phone'), (360, 740, 'small'), (844, 390, 'sideways')]:
        p.set_viewport_size({'width': W, 'height': H}); p.wait_for_timeout(400)
        p.evaluate("__lf.go('home')"); p.wait_for_timeout(700); check(not p.evaluate(CUT), f'{tag}: Home, nothing cut {p.evaluate(CUT)}')
        p.evaluate(f"__lf.go('albums')"); p.wait_for_timeout(600); check(not p.evaluate(CUT), f'{tag}: Albums list, nothing cut {p.evaluate(CUT)}')
        p.evaluate(f"__lf.push('album', '{aid}')"); p.wait_for_timeout(700); check(not p.evaluate(CUT), f'{tag}: album page, nothing cut {p.evaluate(CUT)}')
        p.screenshot(path=str(OUT / f'1_album_{tag}.png'))
        p.click('#sub [data-act="playall"]'); p.wait_for_timeout(800)
        mq = p.evaluate("[...document.querySelectorAll('#mini .mqon')].length")
        st = p.evaluate("""(() => { const b = document.querySelector('#mini .meta b'), a = document.querySelector('#mini .meta > span'), out = { lines: 0, dots: [], colour: '' };
          for (const e of [b, a]) { if (!e) continue; const r = e.getBoundingClientRect(); if (r.height > 6) out.lines++; }
          for (const x of document.querySelectorAll('#mini .mq, #mini .mq > span')) { const cs = getComputedStyle(x); if (cs.textOverflow === 'ellipsis' || (cs.overflow === 'hidden' && x.scrollWidth > x.clientWidth + 1)) out.dots.push(x.textContent.slice(0, 20)); }
          const m = b && b.querySelector('.mq'); out.colour = m ? [getComputedStyle(m).color, getComputedStyle(b).color] : null; out.copies = m ? m.children.length : 0;
          out.dist = m ? Math.abs(parseFloat(getComputedStyle(m).getPropertyValue('--mq'))) : 0; out.one = m ? Math.round(m.children[0].getBoundingClientRect().width + parseFloat(getComputedStyle(m).columnGap || getComputedStyle(m).gap)) : 0; return out; })()""")
        check(st['lines'] == 2 and not st['dots'], f'{tag}: mini player, the title and the artist / album lines are both there and the scrolling text is never cut with "…" {st}')
        check(st['copies'] == 2 and abs(st['dist'] - st['one']) <= 2, f'{tag}: mini player, the text runs twice with a gap and moves by exactly one text + gap: the endless loop never jumps ({st["dist"]} vs {st["one"]})')
        check(st['colour'] and st['colour'][0] == st['colour'][1], f'{tag}: mini player, the scrolling title keeps the title colour (not the grey artist line) {st["colour"]}')
        check(mq >= 1 or tag == 'sideways', f'{tag}: the mini player slides the long name across ({mq} sliding), never "…"')
        p.screenshot(path=str(OUT / f'2_mini_{tag}.png'))
        p.evaluate("__lf.openNP()"); p.wait_for_timeout(1200)
        cut = p.evaluate(CUT); check(not cut, f'{tag}: Now Playing, the whole title / artist / album shown {cut}')
        btn = p.evaluate("(() => { const H = innerHeight; return [...document.querySelectorAll('#np [data-act=pp], #np [data-act=next], #np [data-act=prev], #np .scrub, #np .bottom button')].filter(b => b.getBoundingClientRect().height).every(b => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= H + 1; }); })()")
        check(btn, f'{tag}: Now Playing, the play buttons, the playing line and the bottom row stay on the screen with the long title')
        p.screenshot(path=str(OUT / f'3_np_{tag}.png'))
        p.evaluate("document.querySelector('#np [data-act=lyrics]') && document.querySelector('#np [data-act=lyrics]').click()"); p.wait_for_timeout(1000)
        cut = p.evaluate(CUT); check(not cut, f'{tag}: lyrics header, nothing cut {cut}'); p.screenshot(path=str(OUT / f'4_lyrics_{tag}.png'))
        p.evaluate("document.querySelector('#lyr.open [data-act=lyr-close]') && document.querySelector('#lyr.open [data-act=lyr-close]').click()"); p.wait_for_timeout(400)
        p.evaluate("document.querySelector('#np.open [data-act=close-np]') && document.querySelector('#np.open [data-act=close-np]').click()"); p.wait_for_timeout(500)
        p.evaluate("__lf.go('search')"); p.wait_for_timeout(400); p.evaluate("__lf.setQuery('Life Of')"); p.wait_for_timeout(800); cut = p.evaluate(CUT); check(not cut, f'{tag}: search results, nothing cut {cut}')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
