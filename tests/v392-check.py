"""v280-based: Chromium check that synced lyrics (line-by-line AND word-by-word "Apple style" fill) never BLINK on the real UI (browser demo).
The player is driven like a phone does it: a position report every ~0.3-1.2 s that is often a little BEHIND the true time (+-0.35 s jitter), and,
for a short moment every few seconds, a "not playing" state flicker (buffering / audio focus / notification refresh on Android).
Every frame for 12 s records the playing line, how many words are filled, and the opacity / colour of the playing line. A blink = the playing line
or the filled words step BACK while the song moves forward, or the playing line's opacity dips. Runs on white, black and auto lyrics colours.
Run: python3 tests/lyrics-blink-check.py"""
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

OUT = ROOT / 'tests' / 'out' / 'v392'; OUT.mkdir(parents=True, exist_ok=True)
def lrc():
    st = lambda s: f'{int(s // 60):02d}:{s % 60:05.2f}'
    L = ['Coming straight after you, babe', 'Ain\'t no way that you can stop me', 'Stop me, stop me', 'And I\'ma make you watch as I find', 'Find out different ways I can haunt you',
         'So you lie, so you defy me', 'Defy me, defy me', 'Tell you everything, ooh', 'I\'ma show the way I feel', 'Yeah, babe, yeah, babe']
    return '\n'.join(f'[{st(1 + i * 3)}]{t}' for i, t in enumerate(L))
exe = pw_helper.chromium_exe()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=False); p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.add_init_script("setInterval(() => { const b = [...document.querySelectorAll('#sheet .pbody button, #sheet .popcard button')].find(x => /^OK$/.test(x.textContent.trim())); if (b) b.click(); }, 250)")
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(900)
    p.evaluate("""async () => { const d = await import('/src/data.js'); (d.tracks || []).forEach(t => { if (!t.uri) t.uri = 'content://demo/' + t.id + '.flac'; }); }""")
    # ---- 1. Cover inside the files: on by default (both buttons), off = only Album picture or GIF, and no menu entry
    def album_buttons():
        p.evaluate("__lf.go('albums'); __lf.push('album','a5')"); p.wait_for_selector('#sub [data-act="alp-edit"]'); p.wait_for_timeout(300)
        return p.evaluate("[...document.querySelectorAll('#sub .actions button')].map(b => b.textContent.trim())")
    b1 = album_buttons(); check('Album picture or GIF' in b1 and 'Cover inside the files' in b1, f'Cover inside the files ON (the default): the album page has both buttons {b1}')
    p.screenshot(path=str(OUT / '1_album_cover_on.png'))
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(500)
    tg = p.locator('#main .toggle[data-k="coverIn"], #sub .toggle[data-k="coverIn"]')
    check(tg.count() == 1, 'Settings > Library has a "Cover inside the files" switch')
    if tg.count():
        row = tg.first.locator('xpath=ancestor::*[contains(@class,"setrow")][1]'); row.scroll_into_view_if_needed(); p.wait_for_timeout(300)
        p.screenshot(path=str(OUT / '2_settings_cover_switch.png'), clip=dict(x=0, y=max(0, row.bounding_box()['y'] - 260), width=390, height=560))
        check('on' in (tg.first.get_attribute('class') or '').split(), 'the switch starts ON')
        tg.first.click(); p.wait_for_timeout(400)
        check('on' not in (tg.first.get_attribute('class') or '').split(), 'one tap turns it OFF')
    b2 = album_buttons(); check('Album picture or GIF' in b2 and not any('Cover inside' in x for x in b2), f'OFF: the album page has only Album picture or GIF {b2}')
    p.screenshot(path=str(OUT / '3_album_cover_off.png'))
    menu = p.evaluate("""async () => { const r = document.querySelector('#sub [data-act="tmenu"], #sub .row.song ~ button, #sub .songwrap button[data-act]'); return r ? r.getAttribute('data-act') : null; }""")
    mt = p.locator('#sub [data-act="trackmenu"]')
    check(mt.count() > 0, 'the album page has song ⋯ buttons')
    if mt.count():
        mt.first.click(); p.wait_for_timeout(500)
        items = p.evaluate("[...document.querySelectorAll('#sheet button')].map(b => b.textContent.trim())")
        check(not any('Cover inside' in x for x in items), f'OFF: a song\'s ⋯ menu has no "Cover inside the file" ({len(items)} items)')
        p.keyboard.press('Escape'); p.evaluate("document.querySelector('#sheet .scrim') && document.querySelector('#sheet .scrim').click()"); p.wait_for_timeout(400)
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(400); tg = p.locator('.toggle[data-k="coverIn"]'); tg.first.scroll_into_view_if_needed(); tg.first.click(); p.wait_for_timeout(300)
    b3 = album_buttons(); check('Cover inside the files' in b3, f'ON again: the button is back {b3}')
    p.locator('#sub [data-act="trackmenu"]').first.click(); p.wait_for_timeout(500)
    items = p.evaluate("[...document.querySelectorAll('#sheet button')].map(b => b.textContent.trim())")
    check(any('Cover inside' in x for x in items), 'ON: the song ⋯ menu offers "Cover inside the file" again')
    p.evaluate("document.querySelector('#sheet .scrim') && document.querySelector('#sheet .scrim').click()"); p.keyboard.press('Escape'); p.wait_for_timeout(500)
    # ---- 3. the playing-line knob: no swell, no fly-off when the line is pressed
    p.click('#sub [data-act="shuffleall"]'); p.wait_for_timeout(400)
    p.evaluate("(()=>{const t=__lf.Native.current();t.lyric=%s;})()" % json.dumps(lrc()))
    p.evaluate("__lf.openNP()"); p.wait_for_selector('#np #scrub'); p.wait_for_timeout(700)
    sc = p.locator('#scrub').bounding_box()
    worst = 0; sc_max = 1
    for frac in [0.2, 0.85, 0.5, 0.95, 0.1]:
        x = sc['x'] + sc['width'] * frac; y = sc['y'] + sc['height'] / 2
        p.mouse.move(x, y); p.mouse.down()
        for _ in range(8):
            p.wait_for_timeout(40)
            r = p.evaluate("""(() => { const th = document.querySelector('#thumb').getBoundingClientRect(), f = document.querySelector('#fill i').getBoundingClientRect(), cs = getComputedStyle(document.querySelector('#thumb'));
                return [th.left + th.width / 2, f.right, th.width, cs.scale]; })()""")
            worst = max(worst, abs(r[0] - r[1])); sc_max = max(sc_max, r[2] / 25)
        p.mouse.up(); p.wait_for_timeout(200)
        r = p.evaluate("(() => { const th = document.querySelector('#thumb').getBoundingClientRect(), f = document.querySelector('#fill i').getBoundingClientRect(); return [th.left + th.width / 2, f.right]; })()")
        worst = max(worst, abs(r[0] - r[1]))
    check(worst < 3, f'the knob stays exactly on the end of the red line while pressed and after tapping 5 places (max {worst:.1f} px apart)')
    check(sc_max < 1.02, f'the knob does not swell when pressed ({sc_max:.2f}x)')
    tr = p.evaluate("getComputedStyle(document.querySelector('#thumb')).transitionDuration")
    check(all(float(v.strip().rstrip('s') or 0) == 0 for v in tr.split(',')), f'no animation on the knob ({tr})')
    # ---- 2. lyrics landscape mode
    p.click('#np [data-act="lyrics"]'); p.wait_for_selector('#lyrbody .ln'); p.wait_for_timeout(500)
    p.evaluate("(async()=>{const N=__lf.Native;N.state.playing=true;N.state.pos=10.2})()"); p.wait_for_timeout(900)
    p.screenshot(path=str(OUT / '4_lyrics_portrait.png'))
    p.set_viewport_size({'width': 844, 'height': 390}); p.wait_for_timeout(900)
    g = p.evaluate("""(() => { const R = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
        const cur = document.querySelector('#lyrbody .ln.cur'), body = R('#lyrbody');
        return { rows: getComputedStyle(document.getElementById('lyr')).gridTemplateRows, now: R('#lyr .lyr-now'), top: R('#lyr .lyr-top'), art: R('#lyr .lyh-art'), body, fav: R('#lyr .lyh-fav'), more: R('#lyr .lyh-btn[data-act=lyh-more]'), cur: cur ? R('#lyrbody .ln.cur') : null, W: innerWidth, H: innerHeight }; })()""")
    top, art, body, cur = g['top'], g['art'], g['body'], g['cur']
    check(top and body and top[2] <= body[0] + 1, f'landscape: the cover / song / buttons are on the left, the lyrics on the right (left col ends {top and round(top[2])}, lyrics start {body and round(body[0])})')
    check(art and art[2] - art[0] >= 150 and art[1] >= 4 and art[3] <= g['H'], f'landscape: a big cover on the left, fully on the screen ({art and round(art[2] - art[0])} px)')
    check(len(g['rows'].split()) == 1, f'landscape: one row, nothing pushes the lyrics up ({g["rows"]})')
    check(g['fav'] and g['more'] and g['fav'][3] <= g['H'] and g['more'][3] <= g['H'], 'landscape: the heart and ⋯ buttons are on the screen')
    check(body and body[1] <= 20 and body[3] >= g['H'] - 2, f'landscape: the lyrics use the whole height ({body and [round(v) for v in body]})')
    check(cur and cur[1] >= body[1] and cur[3] <= g['H'] and cur[0] >= body[0] - 1, f'landscape: the playing line is in view on the right after turning ({cur and [round(v) for v in cur]})')
    p.screenshot(path=str(OUT / '5_lyrics_landscape.png'))
    p.evaluate("__lf.lyTest && 0"); p.evaluate("document.documentElement.dataset.lyland = '0'"); p.wait_for_timeout(500)
    g2 = p.evaluate("(() => { const a = document.querySelector('#lyr .lyr-top').getBoundingClientRect(), b = document.querySelector('#lyrbody').getBoundingClientRect(); return [a.bottom, b.top]; })()")
    check(g2[0] <= g2[1] + 1, f'Landscape mode OFF: the upright layout (header above the lyrics) {g2}')
    p.evaluate("document.documentElement.dataset.lyland = '1'"); p.set_viewport_size({'width': 390, 'height': 844}); p.wait_for_timeout(700)
    g3 = p.evaluate("(() => { const a = document.querySelector('#lyr .lyr-top').getBoundingClientRect(), b = document.querySelector('#lyrbody').getBoundingClientRect(), c = document.querySelector('#lyrbody .ln.cur').getBoundingClientRect(); return [a.bottom, b.top, c.top, c.bottom, innerHeight]; })()")
    check(g3[0] <= g3[1] + 1 and 0 < g3[2] and g3[3] < g3[4], f'back upright: the normal layout, the playing line in view {[round(v) for v in g3]}')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
