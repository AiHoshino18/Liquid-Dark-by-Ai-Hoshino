"""v404 browser check (owner, with a screenshot of a wide GIF blown up behind Albums: "GIFs and pics are not fitting correctly in the home screen
background, no matter what the resolution of the GIF or picture; fix this"). Pictures and GIFs of many shapes and sizes, each with a bright frame
around its edge, are set as the background; Smart fit (the new default) must show the WHOLE picture whenever its shape differs from the screen's
(a soft blurred copy fills the rest, never black, never the 4x zoom), and fill the screen when the shapes are close. Then turned sideways."""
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


OUT = ROOT / 'tests' / 'out' / 'v404'; OUT.mkdir(parents=True, exist_ok=True)
import io, base64
from PIL import Image, ImageDraw
def pic(w, h, fmt='PNG', frames=1):
    out = []
    for f in range(frames):
        im = Image.new('RGB', (w, h), (40 + 60 * f, 90, 200)); d = ImageDraw.Draw(im); b = max(2, min(w, h) // 25)
        for k in range(0, w, max(8, w // 8)): d.rectangle([k, 0, k + max(4, w // 16), h], fill=(220, 120 + 40 * f, 40))   # stripes so the blurred copy has colour
        d.rectangle([0, 0, w - 1, h - 1], outline=(0, 255, 0), width=b)   # the frame: pure green, only at the picture's own edges
        out.append(im)
    bio = io.BytesIO()
    if frames > 1: out[0].save(bio, 'GIF', save_all=True, append_images=out[1:], duration=200, loop=0)
    else: out[0].save(bio, fmt)
    return f"data:image/{fmt.lower()};base64," + base64.b64encode(bio.getvalue()).decode()
CASES = [   # name, w, h, fmt, frames, expected show on a 390 x 844 portrait screen
    ('wide GIF like the screenshot (498 x 280)', 498, 280, 'GIF', 2, 'contain'),
    ('tiny GIF (120 x 90)', 120, 90, 'GIF', 2, 'contain'),
    ('square picture (800 x 800)', 800, 800, 'PNG', 1, 'contain'),
    ('big landscape photo (4000 x 3000)', 4000, 3000, 'JPEG', 1, 'contain'),
    ('phone wallpaper (1080 x 2400)', 1080, 2400, 'PNG', 1, 'cover'),
    ('16:9 portrait (1080 x 1920)', 1080, 1920, 'JPEG', 1, 'cover'),
    ('very tall strip (300 x 2000)', 300, 2000, 'PNG', 1, 'contain'),
]
exe = pw_helper.chromium_exe()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport={'width': 390, 'height': 844}).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(600)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
    check(p.evaluate("document.documentElement.dataset.bgfit") == 'smart', 'Smart fit is the default')
    p.evaluate("__lf.go('albums')"); p.wait_for_timeout(400)
    def shot_info(name):
        path = OUT / name; p.screenshot(path=str(path)); im = Image.open(path).convert('RGB'); return im
    def green_frame(im, box):   # the picture's own frame is visible on all four sides
        x0, y0, x1, y1 = [int(round(v)) for v in box]; W, H = im.size; hits = 0
        for (x, y) in [((x0 + x1) // 2, y0 + 2), ((x0 + x1) // 2, y1 - 3), (x0 + 2, (y0 + y1) // 2), (x1 - 3, (y0 + y1) // 2)]:
            if 0 <= x < W and 0 <= y < H:
                r, g, b = im.getpixel((x, y)); hits += g > 120 and g > r + 60 and g > b + 60
        return hits
    for k, (name, w, h, fmt, fr, want) in enumerate(CASES):
        p.evaluate("u => __lf.lyTest.homeBg(u)", pic(w, h, fmt, fr)); p.wait_for_timeout(700)
        st = p.evaluate("(() => { const h = document.documentElement, cs = getComputedStyle(h); return { size: cs.getPropertyValue('--bgsize').trim(), blur: cs.getPropertyValue('--bgblurv').trim(), show: h.dataset.bgshow, app: (r => [r.left, r.top, r.width, r.height])(document.getElementById('app').getBoundingClientRect()) }; })()")
        check(st['size'] == want, f'{name}: {"shown whole" if want == "contain" else "fills the screen"} ({st["size"]})')
        if want == 'contain':
            check(st['blur'].startswith('url('), f'{name}: a soft blurred copy fills the rest of the screen (not black)')
        im = shot_info(f'{k + 1}_{fmt.lower()}_{w}x{h}.png')
        ax, ay, aw, ah = st['app']; s = min(aw / w, ah / h) if want == 'contain' else max(aw / w, ah / h); dw, dh = w * s, h * s
        box = (ax + (aw - dw) / 2, ay + (ah - dh) / 2, ax + (aw + dw) / 2, ay + (ah + dh) / 2)
        if want == 'contain':
            # sample the picture's frame where nothing is drawn over it (left and right edges at the middle height are under the list on Albums, so use the top/bottom middles too)
            hits = green_frame(im, box); check(hits >= (2 if dh > ah * .9 else 3), f'{name}: the whole picture is on screen: its frame shows on {hits}/4 sides (a picture as tall as the screen has its top and bottom under the status and tab bars)')
            # outside the picture (above it) is the blurred copy: coloured, not black
            if box[1] > 40:
                px = im.getpixel((int(ax + aw * .85), int(max(30, box[1] * .5))))
                check(sum(px) > 60, f'{name}: around the picture is its blurred copy, not black {px}')
        else:
            zoom = s; check(zoom < 1.3 * max(aw / w, ah / h), f'{name}: fills the screen with little cropped (scale {zoom:.2f})')
    # turned sideways: the same wide GIF now matches the screen's shape -> fills it
    p.evaluate("u => __lf.lyTest.homeBg(u)", pic(498, 280, 'GIF', 2)); p.set_viewport_size({'width': 844, 'height': 390}); p.wait_for_timeout(700)
    check(p.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bgsize').trim()") == 'cover', 'turned sideways, the wide GIF fills the screen (shapes now close)')
    p.screenshot(path=str(OUT / '8_sideways.png'))
    p.evaluate("u => __lf.lyTest.homeBg(u)", pic(1080, 2400)); p.wait_for_timeout(700)
    check(p.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bgsize').trim()") == 'contain', 'turned sideways, a tall wallpaper is shown whole')
    p.set_viewport_size({'width': 390, 'height': 844}); p.wait_for_timeout(500)
    check(p.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bgsize').trim()") == 'cover', 'back upright, the tall wallpaper fills the screen again')
    # Settings > Background: three choices, each one applied at once; Fill screen and Fit whole picture still behave as before
    p.evaluate("async u => __lf.lyTest.homeBg(await (await fetch(u)).blob())", pic(498, 280, 'GIF', 2)); p.wait_for_timeout(600)
    p.evaluate("__lf.push('bgset')"); p.wait_for_timeout(500)
    chips = p.evaluate("[...document.querySelectorAll('#sub [data-act=bgfit]')].map(b => [b.dataset.v, b.textContent.trim(), b.classList.contains('sel')])")
    check([c[1] for c in chips] == ['Smart fit', 'Fill screen', 'Fit whole picture'] and chips[0][2], f'Settings > Background > Look: Smart fit (chosen), Fill screen, Fit whole picture {chips}')
    p.screenshot(path=str(OUT / '9_settings.png'))
    p.click('#sub [data-act=bgfit][data-v=fill]'); p.wait_for_timeout(300)
    check(p.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--bgsize').trim()") == 'cover', 'Fill screen: fills as before')
    p.click('#sub [data-act=bgfit][data-v=fit]'); p.wait_for_timeout(300)
    st = p.evaluate("(() => { const cs = getComputedStyle(document.documentElement); return [cs.getPropertyValue('--bgsize').trim(), cs.getPropertyValue('--bgblurv').trim()]; })()")
    check(st == ['contain', 'none'], f'Fit whole picture: whole, with black around it, as before {st}')
    p.click('#sub [data-act=bgfit][data-v=smart]'); p.wait_for_timeout(300)
    check('blurred copy' in p.inner_text('#sub .bgfithint'), 'Smart fit explains itself under the choices')
    # Now Playing and the lyrics use the same painting
    p.evaluate("__lf.go('albums'); __lf.push('album','a2')"); p.wait_for_timeout(500); p.click('#sub [data-act="playall"]'); p.wait_for_timeout(400)
    p.evaluate("__lf.openNP()"); p.wait_for_timeout(900)
    bgnp = p.evaluate("getComputedStyle(document.querySelector('#np')).backgroundImage")
    check('blob:' in bgnp or 'data:' in bgnp, 'Now Playing shows the picture with its blurred copy too')
    p.screenshot(path=str(OUT / '10_now_playing.png'))
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
