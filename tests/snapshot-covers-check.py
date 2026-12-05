"""v380 (owner: "in the snapshot give the option: our custom GIFs or pictures, or the original song / album covers"): the snapshot sheet has Original covers / Your pictures & GIFs; with your own picture set, it is drawn on the shared image. Run: python3 tests/snapshot-covers-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'snapcov'; OUT.mkdir(parents=True, exist_ok=True)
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
SEED_JS = r"""async () => {
  const d = await import('/src/data.js'); const { Native } = await import('/src/native.js');
  let x = 7; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647;
  const al = Object.fromEntries(d.albums.map(a => [a.id, a])); const segs = []; const DAY = 864e5, now = Date.now(); let n = 0;
  const day0 = new Date(); day0.setHours(0, 0, 0, 0);
  for (let k = 0; k < 400; k++) {
    const plays = k < 30 ? 2 + Math.floor(rnd() * 8) : (rnd() < .5 ? Math.floor(rnd() * 5) : 0);
    for (let j = 0; j < plays; j++) {
      const t = d.tracks[Math.floor(Math.pow(rnd(), 1.6) * d.tracks.length)], a = al[t.albumId] || {};
      const s = day0.getTime() - k * DAY + (8 + Math.floor(rnd() * 15)) * 36e5 + Math.floor(rnd() * 36e5);
      if (s > now - 6e4) continue;
      segs.push({ i: t.id, t: t.title, a: a.artist || 'Ai Hoshino', al: a.title || 'Album', s, d: (120 + Math.floor(rnd() * 150)) * 1000, f: 1, q: 1, sid: 'x' + (n++), pid: 'p' + n });
    }
  }
  Native.getListens = async ({ from = 0, to = 4e15 } = {}) => ({ segs: segs.filter(g => g.s + g.d >= from && g.s < to) });
  const { dayNum } = await import('/src/listenstats.js');
  Native.getListenDays = async () => ({ days: [...new Set(segs.map(g => dayNum(g.s)))] });
  Native.getListenSeen = async () => ({ seen: [] });
  return segs.length;
}"""
PORT = {'width': 390, 'height': 844}
exe = pw_helper.chromium_exe()
RED = 'data:image/svg+xml;base64,' + __import__('base64').b64encode(b'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#ff0000"/></svg>').decode()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport=PORT, has_touch=True, is_mobile=True).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    n = p.evaluate(SEED_JS); check(n > 50, f'a listening history to share ({n} listens)')
    p.evaluate("u => { const d = window.__lf; const ids = new Set(); document; return 1; }", RED)
    # every album gets your own (red) picture: "Your pictures & GIFs" must draw it, "Original covers" must not
    p.evaluate("""async u => { const d = await import('/src/data.js'); for (const a of d.albums) __lf.lyTest.albumPic(a.id, u); return d.albums.length; }""", RED)
    p.evaluate("__lf.push('lstats')"); p.wait_for_timeout(1200)
    p.evaluate("document.querySelector('[data-act=ls-period][data-v=overall]') && document.querySelector('[data-act=ls-period][data-v=overall]').click()"); p.wait_for_timeout(900)
    p.evaluate("document.querySelector('[data-act=ls-snap]').click()"); p.wait_for_selector('#snapbox .snapimg', timeout=20000); p.wait_for_timeout(500)
    chips = p.evaluate("[...document.querySelectorAll('#snapbox [data-act=ls-snap-cov]')].map(b => b.textContent + (b.classList.contains('sel') ? '*' : ''))")
    check(chips == ['Original covers*', 'Your pictures & GIFs'], f'the snapshot offers Original covers (chosen) or Your pictures & GIFs ({chips})')
    red = "(async () => { const im = document.querySelector('#snapbox .snapimg'); await im.decode(); const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext('2d'); x.drawImage(im, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 16) if (d[i] > 240 && d[i + 1] < 15 && d[i + 2] < 15) n++; return n; })()"
    r0 = p.evaluate(red); p.screenshot(path=str(OUT / 'snapshot-original.png'))
    p.evaluate("document.querySelector('#snapbox [data-act=ls-snap-cov][data-v=own]').click()"); p.wait_for_timeout(600); p.wait_for_selector('#snapbox .snapimg', timeout=20000); p.wait_for_timeout(600)
    r1 = p.evaluate(red); p.screenshot(path=str(OUT / 'snapshot-own.png'))
    check(r1 > r0 + 500 and p.evaluate("localStorage.getItem('lf.snapown')") == '1', f'"Your pictures & GIFs": your own pictures are drawn (red pixels {r0} -> {r1}) and the choice is kept')
    p.evaluate("document.querySelector('#snapbox [data-act=ls-snap-cov][data-v=orig]').click()"); p.wait_for_timeout(600); p.wait_for_selector('#snapbox .snapimg', timeout=20000); p.wait_for_timeout(600)
    r2 = p.evaluate(red); check(r2 < r1 and p.evaluate("localStorage.getItem('lf.snapown')") == '0', f'"Original covers": back to the covers from the music files ({r2})')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
