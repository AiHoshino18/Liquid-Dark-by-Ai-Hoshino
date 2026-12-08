"""v402 browser check (owner: "for the Apple-style fade-in, apart from the custom speed, an option that is perfectly in sync: when 'let's go' comes out of
the speakers, the word fades in exactly on 'let's go'; choosing a custom speed turns Perfect sync off"). The song's listen result is handed in
(window.__lfVoice: in the browser there is no audio to listen to; on the phone it comes from VocalOnsets.java) with the voice starting each word at
known times, different from the estimate. Checks: the words light up at the voice's times, the line being sung never un-fades when the result
arrives, the song is listened to once, Settings: Perfect sync on by default, the slider dimmed under it, moving the slider turns it off."""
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
OUT = ROOT / 'tests' / 'out' / 'v402'; OUT.mkdir(parents=True, exist_ok=True)

# line-timed lyrics; the voice sings the words of line 1 at 4.00, 4.30, 5.60, 6.40 (the estimate would say about 4.00, 4.42, 4.83, 5.57)
LRC = '[00:01.00]let us go tonight\n[00:04.00]hold me closer tonight\n[00:08.00]every heartbeat feels alive\n[00:12.00]turn it up\n[00:16.00]end'
VOICE = {'0': [1.0, 1.35, 1.8, 2.3], '1': [4.0, 4.3, 5.6, 6.4], '2': [8.0, 8.9, 9.8, 10.9], '3': [12.0, 12.4, 12.9]}
MAKE = """(spec) => { const n = 2000, on = new Uint8Array(n), lv = new Uint8Array(n).fill(30);
  for (const ws of Object.values(spec.v)) for (const w of ws) { const i = Math.round(w / .01); for (let m = 0; m < 30; m++) lv[i + m] = Math.max(lv[i + m], Math.round(40 + 160 * Math.min(1, (m + 1) / 5))); on[i + 2] = 120; on[i + 3] = 230; on[i + 4] = 100; }
  let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(on[i]); for (let i = 0; i < n; i++) s += String.fromCharCode(lv[i]);
  window.__voiceCalls = 0; const data = btoa(s); window.__lfVoice = () => { window.__voiceCalls++; return new Promise(r => setTimeout(() => r({ hop: 10, n, data }), spec.delay)); }; }"""
WP = "(()=>{const c=document.querySelector('#lyrbody .ln.cur');return c?{li:+c.dataset.li,wp:[...c.querySelectorAll('.w')].map(n=>+(n.style.getPropertyValue('--wp')||0))}:null})()"
exe = pw_helper.chromium_exe()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport={'width': 390, 'height': 844}).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(500)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
    # Settings: Perfect sync on by default, the slider dimmed and labelled
    p.evaluate("__lf.push('lyranim')"); p.wait_for_timeout(500)
    tg = p.locator('#sub .toggle[data-k="lyPerfect"]')
    check(tg.count() == 1 and 'on' in tg.get_attribute('class'), 'Settings > Lyrics animation: a Perfect sync switch, on by default')
    row = p.locator('#sub [data-lwrow]'); check('lwoff' in row.get_attribute('class') and 'Perfect sync' in p.inner_text('#sub [data-lwsv]'), 'with Perfect sync on, the Fade-in speed slider is dimmed and says Perfect sync')
    tg.scroll_into_view_if_needed(); p.screenshot(path=str(OUT / '1_settings_perfect_sync.png'))
    p.evaluate("(()=>{const r=document.querySelector('#sub [data-lwspeed]');r.value=150;r.dispatchEvent(new Event('input',{bubbles:true}));})()"); p.wait_for_timeout(300)
    check('on' not in tg.get_attribute('class') and 'lwoff' not in row.get_attribute('class') and p.inner_text('#sub [data-lwsv]') == '150%', 'moving the slider (a custom speed) turns Perfect sync off at once: switch off, slider bright, 150%')
    check('Your own speed' in p.inner_text('#sub [data-lwnote]'), 'its note now explains the custom speed')
    p.screenshot(path=str(OUT / '2_settings_custom_speed.png'))
    tg.click(); p.wait_for_timeout(300)
    check('on' in p.locator('#sub .toggle[data-k="lyPerfect"]').get_attribute('class') and 'lwoff' in p.locator('#sub [data-lwrow]').get_attribute('class'), 'switching Perfect sync back on dims the slider again')
    p.evaluate("__lf.go('home')"); p.wait_for_timeout(300)
    # the lyrics, with the voice result arriving 1.2 s after they open, while line 0 is being sung
    p.evaluate(MAKE, {'v': VOICE, 'delay': 1200})
    p.evaluate("__lf.go('albums'); __lf.push('album','a5')"); p.wait_for_selector('#sub [data-act="shuffleall"]'); p.click('#sub [data-act="shuffleall"]'); p.wait_for_timeout(300)
    p.evaluate(f"(()=>{{const t=__lf.Native.current();t.lyric={json.dumps(LRC)};}})()")
    p.evaluate("(async()=>{const N=__lf.Native;await N.pause();N.state.pos=1.5;N.state.playing=true;})()")
    p.evaluate("__lf.openNP()"); p.wait_for_selector('#np [data-act="lyrics"]'); p.click('#np [data-act="lyrics"]'); p.wait_for_selector('#lyrbody .ln .w')
    rec = p.evaluate("""async () => { const N = __lf.Native, s = N.state, t0 = performance.now(), out = []; s.pos = 1.5; s.playing = true;
      while (performance.now() - t0 < 2200) { await new Promise(r => requestAnimationFrame(r)); const el = (performance.now() - t0) / 1000; s.pos = Math.min(3.6, 1.5 + el * .9);
        const c = document.querySelector('#lyrbody .ln.cur'); out.push([el, c ? +c.dataset.li : -1, c ? [...c.querySelectorAll('.w')].map(n => +(n.style.getPropertyValue('--wp') || 0)) : []]); }
      return out; }""")
    back = sum(1 for a, b in zip(rec, rec[1:]) if a[1] == b[1] and any(y < x - 1e-6 for x, y in zip(a[2], b[2])))
    check(back == 0 and max(r[0] for r in rec) > 1.5, f'while the listen result arrives mid-line, no word of the line being sung ever un-fades ({back})')
    p.wait_for_timeout(300)
    check(p.evaluate("window.__voiceCalls") == 1, 'the song is listened to once')
    def at(pos):
        p.evaluate(f"(async()=>{{const N=__lf.Native;await N.pause();N.state.pos={pos};}})()"); p.wait_for_timeout(450); return p.evaluate(WP)
    x = at(5.7)
    check(x and x['li'] == 1 and x['wp'][0] == 1 and x['wp'][1] == 1 and 0 < x['wp'][2] < 1 and x['wp'][3] == 0,
          f'at 5.70 s the voice is singing "closer" (from 5.60): hold, me lit, closer lighting up, tonight (6.40) still dim {x}')
    x = at(6.45); check(x and x['wp'][3] > 0, f'at 6.45 s "tonight" (sung from 6.40) is lighting up {x}')
    x = at(4.2); check(x and x['wp'][0] > 0 and x['wp'][1] == 0, f'at 4.20 s only "hold" is lit; "me" waits for the voice at 4.30 {x}')
    p.locator('#lyr').screenshot(path=str(OUT / '3_lyrics_perfect_sync.png'))
    # Perfect sync off = the estimate: "tonight" already lit at 5.70
    p.evaluate("document.querySelector('#lyr [data-act=lyr-close]') && document.querySelector('#lyr [data-act=lyr-close]').click()"); p.wait_for_timeout(300)
    p.evaluate("document.querySelector('#np.open [data-act=close-np]') && document.querySelector('#np.open [data-act=close-np]').click()"); p.wait_for_timeout(700); p.evaluate("__lf.push('lyranim')"); p.wait_for_timeout(400)
    p.locator('#sub .toggle[data-k="lyPerfect"]').click(); p.wait_for_timeout(300); p.evaluate("__lf.go('home')"); p.wait_for_timeout(200)
    p.evaluate("__lf.openNP()"); p.wait_for_selector('#np [data-act="lyrics"]'); p.click('#np [data-act="lyrics"]'); p.wait_for_selector('#lyrbody .ln .w'); p.wait_for_timeout(1600)
    x = at(5.7); check(x and x['li'] == 1 and x['wp'][3] > 0, f'Perfect sync off: the usual estimate (all four words already started by 5.70 s) {x}')
    check(p.evaluate("window.__voiceCalls") == 1, 'with Perfect sync off the song is not listened to')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
