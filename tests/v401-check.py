"""v401 browser check (owner picked Shared cover, Fold into cover, Soft blur and Depth zoom; "remove the annoying snapping and opening to the right
side, and the double showing, double animation"): double tap the cover on Now Playing -> the album page with each animation. Every frame is sampled: the album
page never moves sideways, its own slide-in never runs (not during, not after), the player never slides down, the cover lands exactly on the page's cover."""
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


import base64, subprocess, shutil
OUT = ROOT / 'tests' / 'out' / 'v401'; OUT.mkdir(parents=True, exist_ok=True)
exe = pw_helper.chromium_exe()
def mp4(frames, name, crop=None):
    d = OUT / ('f-' + name); shutil.rmtree(d, ignore_errors=True); d.mkdir(); lines = []
    for n, (t, data) in enumerate(frames):
        f = d / f'{n:05d}.jpg'; f.write_bytes(base64.b64decode(data)); dur = (frames[n + 1][0] - t) if n + 1 < len(frames) else .4
        lines.append(f"file '{f}'\nduration {max(.001, dur):.4f}")
    (d / 'l.txt').write_text('\n'.join(lines))
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', str(d / 'l.txt'), '-vf', 'fps=60,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', str(OUT / name)], check=True)
    shutil.rmtree(d, ignore_errors=True)
SAMPLER = """(() => { window.__smp = []; const t0 = performance.now(); const tick = () => {
  const s = document.querySelector('#sub .screen'), np = document.getElementById('np'), fly = document.querySelector('.npgo-fly'), tg = s && s.querySelector('.detail-art .cover');
  const r = s ? s.getBoundingClientRect() : null, m = s ? new DOMMatrix(getComputedStyle(s).transform) : null, f = fly ? fly.getBoundingClientRect() : null, g = tg ? tg.getBoundingClientRect() : null;
  const css = document.getAnimations().filter(a => a.animationName && a.effect && a.effect.target && (a.effect.target.matches('.screen.sub') || a.effect.target.matches('#sub .row'))).map(a => a.animationName);
  window.__smp.push({ t: Math.round(performance.now() - t0), x: r ? Math.round((r.left + r.width / 2 - innerWidth / 2) * 10) / 10 : null, m41: m ? Math.round(m.m41 * 10) / 10 : null, still: s ? s.classList.contains('still') : null,
    open: np.classList.contains('open'), ty: Math.round(new DOMMatrix(getComputedStyle(np).transform).m42), sc: +new DOMMatrix(getComputedStyle(np).transform).a.toFixed(3), npop: +(+getComputedStyle(np).opacity).toFixed(2),
    op: s ? +(+getComputedStyle(s).opacity).toFixed(2) : null, mask: /gradient/.test(getComputedStyle(np).webkitMaskImage || getComputedStyle(np).maskImage || ''), fly: f ? [f.left, f.top, f.width] : null, tg: g ? [g.left, g.top, g.width] : null, css });
  if (performance.now() - t0 < 1400) requestAnimationFrame(tick); }; requestAnimationFrame(tick); })()"""
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2); p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.add_init_script("setInterval(() => { const b = [...document.querySelectorAll('#sheet .pbody button, #sheet .popcard button')].find(x => /^OK$/.test(x.textContent.trim())); if (b) b.click(); }, 250)")
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(900)
    cdp = ctx.new_cdp_session(p)
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(500)
    chips = p.evaluate("[...document.querySelectorAll('#sub [data-act=npgo]')].map(b => [b.dataset.v, b.textContent.trim(), b.classList.contains('sel')])")
    check([c[1] for c in chips] == ['Shared cover', 'Fold into cover', 'Soft blur', 'Depth zoom', 'Spring cover', 'Cascade', 'Liquid ripple', 'Through the cover'] and chips[0][2], f'Settings > Going to the album: round 1 (Shared cover, default; Fold into cover; Soft blur; Depth zoom) and round 2 (Spring cover, Cascade, Liquid ripple, Through the cover); the old three are gone {chips}')
    txt = p.inner_text('#sub'); check('Fade & zoom' not in txt and 'Cover glide' not in txt and 'Slide down' not in txt, 'no Fade & zoom / Cover glide / Slide down left in Settings')
    p.evaluate("__lf.go('home')"); p.wait_for_timeout(400)
    for mode in ['cover', 'fold', 'blur', 'depth', 'spring', 'cascade', 'ripple', 'through']:
        p.evaluate("__lf.push('settings')"); p.wait_for_timeout(400)
        b = p.locator(f'#sub [data-act=npgo][data-v={mode}]').first; b.scroll_into_view_if_needed(); b.click(); p.wait_for_timeout(250)
        check(p.locator(f'#sub [data-act=npgo][data-v={mode}].sel').count() == 1, f'{mode}: chosen at once')
        p.evaluate("__lf.go('home')"); p.wait_for_timeout(300)
        p.evaluate("__lf.go('albums'); __lf.push('album','a2')"); p.wait_for_timeout(600); p.click('#sub [data-act="playall"]'); p.wait_for_timeout(500)
        p.evaluate("__lf.go('home')"); p.wait_for_timeout(400); p.evaluate("__lf.openNP()"); p.wait_for_timeout(1000)
        frames = []
        def on(ev):
            frames.append((ev['metadata']['timestamp'], ev['data']))
            try: cdp.send('Page.screencastFrameAck', {'sessionId': ev['sessionId']})
            except Exception: pass
        cdp.on('Page.screencastFrame', on); cdp.send('Page.startScreencast', {'format': 'jpeg', 'quality': 80, 'maxWidth': 780, 'maxHeight': 1688, 'everyNthFrame': 1})
        p.wait_for_timeout(600)
        bb = p.locator('#np .art .cover').bounding_box(); x, y = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
        p.mouse.click(x, y); p.wait_for_timeout(70); p.evaluate(SAMPLER); p.mouse.click(x, y)
        p.wait_for_timeout(1600)
        cdp.send('Page.stopScreencast'); cdp.remove_listener('Page.screencastFrame', on)
        S = [s for s in p.evaluate("window.__smp") if s['x'] is not None and s['still'] is not None]
        page = [s for s in S if s['still']]
        check(len(page) > 10, f'{mode}: the album page was sampled frame by frame ({len(page)} frames)')
        side = [(s['t'], s['x'], s['m41']) for s in page if abs(s['x']) > 0.6 or abs(s['m41']) > 0.6]
        check(not side, f'{mode}: the album page’s centre never moves sideways: nothing opens to the right (during or after) {side[:4]}')
        slide = sorted({n for s in S for n in s['css']})
        check(not slide, f'{mode}: the page’s own slide-in never runs, so there is no second animation and no double showing {slide}')
        dn = [s['ty'] for s in S if s['open'] and s['ty'] > 4 and s['sc'] > .97]   # Fold moves it down WHILE shrinking it into the cover: that is not a slide
        check(not dn, f'{mode}: the player never slides down {dn[:5]}')
        changed = next((s['t'] for s in S if s['npop'] < 1 or s['mask'] or (s['op'] is not None and s['op'] < 1)), None)
        check(changed is not None and changed < 120, f'{mode}: the animation starts at once ({changed} ms)')
        endt = next((s['t'] for s in S if not s['open']), None)
        check(endt is not None and endt < 1000, f'{mode}: done quickly ({endt} ms)')
        after = [s for s in S if not s['open']]
        check(all(s['op'] == 1 and abs(s['x']) < .6 for s in after), f'{mode}: after it ends the page simply stays: fully shown, in place, nothing replays {[(s["t"], s["op"], s["x"]) for s in after if s["op"] != 1 or abs(s["x"]) >= .6][:4]}')
        if mode in ('cover', 'spring'):
            fl = [s for s in S if s['fly'] and s['tg']]
            check(len(fl) > 3, f'{mode}: the cover flies from the player to the album page ({len(fl)} frames)')
            if fl:
                last = fl[-1]; d = max(abs(a - b) for a, b in zip(last['fly'], last['tg']))
                check(d < 1.5, f'{mode}: it lands exactly on the album cover, so nothing snaps when it is put away (off by {d:.2f}px)')
        if mode == 'ripple': check(any(s['mask'] for s in S) and not any(s['mask'] for s in after), 'ripple: the player opens from the cover with a soft-edged hole, gone at the end')
        st = p.evaluate("""() => ({ open: document.getElementById('np').classList.contains('open'), title: (document.querySelector('#sub .detail-t b') || {}).textContent || '', left: document.querySelectorAll('.npgo-fly').length, htmlCls: document.documentElement.classList.contains('npgo'), artOp: getComputedStyle(document.querySelector('#sub .detail-art .cover') || document.body).opacity, npStyle: document.getElementById('np').getAttribute('style') || '', anims: document.getElementById('np').getAnimations().length, mini: !!document.querySelector('.mini') })""")
        check(not st['open'] and st['title'] and st['mini'], f'{mode}: double tap the cover -> the album page "{st["title"][:30]}", the player closed, the mini player back')
        check(not st['left'] and not st['htmlCls'] and st['artOp'] == '1' and not st['anims'] and 'transform-origin' not in st['npStyle'] and 'mask' not in st['npStyle'], f'{mode}: cleaned up ({st})')
        mp4(frames, f'going-to-album-{mode}.mp4')
        p.evaluate("__lf.openNP()"); p.wait_for_timeout(900)
        ok = p.evaluate("document.getElementById('np').classList.contains('open') && Math.abs(new DOMMatrix(getComputedStyle(document.getElementById('np')).transform).m42) < 2 && +getComputedStyle(document.getElementById('np')).opacity === 1")
        p.evaluate("document.querySelector('#np [data-act=close-np]').click()"); p.wait_for_timeout(120)
        sliding = p.evaluate("new DOMMatrix(getComputedStyle(document.getElementById('np')).transform).m42")
        p.wait_for_timeout(800)
        check(ok and sliding > 0, f'{mode}: afterwards Now Playing opens fully and closes with its usual slide ({ok}, {round(sliding)})')
        p.evaluate("__lf.go('home')"); p.wait_for_timeout(300)
    # Going back from the album page still works the normal way
    p.evaluate("__lf.go('albums'); __lf.push('album','a2')"); p.wait_for_timeout(700)
    check(p.evaluate("!!document.querySelector('#sub .screen:not(.still)')"), 'opening an album the normal way (not from Now Playing) still has its usual entrance')
    # Reduce Motion: a short plain fade, never sideways either
    p.evaluate("__lf.go('home')"); p.evaluate("document.documentElement.dataset.motion = 'reduce'"); p.evaluate("__lf.openNP()"); p.wait_for_timeout(800)
    bb = p.locator('#np .art .cover').bounding_box(); x, y = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
    p.mouse.click(x, y); p.wait_for_timeout(70); p.evaluate(SAMPLER); p.mouse.click(x, y); p.wait_for_timeout(700)
    S = [s for s in p.evaluate("window.__smp") if s['x'] is not None]
    endt = next((s['t'] for s in S if not s['open']), 999)
    check(endt < 300 and not [s for s in S if s['still'] and abs(s['x']) > .6], f'Reduce Motion: a short plain fade ({endt} ms), nothing sideways')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
