"""v393: the two README sheets "Lyrics from an .lrc file / inside the music file, every format", taken again from the current app: for each format the
lyrics editor (it says which file it edits) and the "Choose lyrics from…" list (the .lrc file or the lyrics inside the music file). The old "Save in app
only" list is gone: ✓ saves straight into the file. Run: python3 tests/lyrics_formats_shots_v393.py"""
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

from PIL import Image, ImageDraw, ImageFont
OUT = pw_helper.out_dir() / 'fmtshots-v393'; OUT.mkdir(parents=True, exist_ok=True)
DOCS = ROOT / 'docs' / 'screenshots'
exe = pw_helper.chromium_exe()
FORMATS = [('FLAC', 'flac', 'FLAC'), ('MP3', 'mp3', 'MP3'), ('AAC (.m4a)', 'm4a', 'AAC'), ('ALAC (.m4a)', 'm4a', 'ALAC'), ('AAC (.aac)', 'aac', 'AAC'), ('Opus', 'opus', 'Opus'), ('Ogg Vorbis', 'ogg', 'Vorbis'), ('WAV', 'wav', 'WAV')]
LY = "[00:01.00]I'm tryna put you in the worst mood, ah\n[00:04.20]P1 cleaner than your church shoes, ah"
rows = {'lrc': [], 'embedded': []}; table = {}
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1).new_page()
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    raw = []
    for i, (label, ext, fmt) in enumerate(FORMATS):
        for src in ('lrc', 'embedded'):
            base = f'Starboy {i}{src[0]}'
            t = {'uri': f'content://m/tree/p%3AM/document/p%3AM%2FStarboy%2F{base.replace(" ", "%20")}.{ext}', 'title': f'Starboy · {label} · {"LRC" if src == "lrc" else "embedded"}', 'album': 'Starboy', 'artist': 'The Weeknd', 'dur': 230, 'fmt': fmt, 'lyric': LY}
            if src == 'lrc': t['lrc'] = t['uri'].rsplit('.', 1)[0] + '.lrc'
            raw.append(t)
    p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
    p.evaluate("ly => { __lf.Native.getLyrics = t => Promise.resolve(t.lrc ? { text: ly, from: 'lrc', lrc: t.lrc } : { text: ly, from: 'embedded' }); __lf.Native.writeLrc = () => new Promise(() => {}); __lf.Native.writeTags = () => new Promise(() => {}); return 1; }", LY)
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
    p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
    for i, (label, ext, fmt) in enumerate(FORMATS):
        for src in ('lrc', 'embedded'):
            title = f'Starboy · {label} · {"LRC" if src == "lrc" else "embedded"}'
            p.evaluate(f"[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes({title!r})).querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('[data-act=tm-lytime]')
            p.evaluate("document.querySelector('[data-act=tm-lytime]').click()"); p.wait_for_selector('.lyedtop'); p.wait_for_timeout(450)
            p.evaluate("(document.activeElement || document.body).blur()")
            bottom = p.evaluate("(() => { const f = document.querySelector('.lyedwhat') || document.querySelector('.lyedplaces') || document.querySelector('.lyedfile') || document.querySelector('.lyedsong'); return Math.ceil(f.getBoundingClientRect().bottom) + 10; })()")
            ed = OUT / f'{i}-{src}-editor.png'; p.screenshot(path=str(ed), clip={'x': 0, 'y': 0, 'width': 390, 'height': bottom})
            banner = p.evaluate("(() => { const f = document.querySelector('.lyedplaces') || document.querySelector('.lyedfile'); return f ? f.innerText.replace(/\\n/g, ' | ') : ''; })()")
            p.evaluate("document.querySelector('[data-act=lyt-close]').click()"); p.wait_for_timeout(450)
            p.evaluate(f"[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes({title!r})).querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('#sheet [data-act=lysrc]')
            p.evaluate("document.querySelector('#sheet [data-act=lysrc]').click()"); p.wait_for_selector('#sheet [data-act=lysrc-set]'); p.wait_for_timeout(450)
            sv = OUT / f'{i}-{src}-from.png'; p.locator('#sheet .sheetbox').screenshot(path=str(sv))
            opts = p.evaluate("[...document.querySelectorAll('#sheet [data-act=lysrc-set]')].map(r => (r.querySelector('b, .lbl') || r).textContent.trim())")
            table[(label, src)] = (banner, opts)
            rows[src].append((label, ed, sv))
            p.evaluate("document.querySelector('#sheet [data-act=sheet-close]') && document.querySelector('#sheet [data-act=sheet-close]').click()"); p.wait_for_timeout(300)
            continue
    br.close()
for (label, src), (banner, opts) in table.items(): print(f'{label:12} {src:9} banner: {banner or "-":70} options: {opts}')
# every format offers the same two places: the .lrc file and the lyrics inside the music file (nothing is kept in the app)
check(all(len(v[1]) == 2 for v in table.values()), 'every format, .lrc or inside the file: "Choose lyrics from…" lists the two places ' + str(next(iter(table.values()))[1]))
check(len({tuple(v[1]) for v in table.values()}) == 1, 'the same two choices for every format (WAV included)')
def sheet(src, name, title):
    font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 22) if pathlib.Path('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf').exists() else ImageFont.load_default()
    small = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 17) if pathlib.Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf').exists() else ImageFont.load_default()
    ims = [(l, Image.open(e).convert('RGB'), Image.open(s).convert('RGB')) for l, e, s in rows[src]]
    W = 170 + 390 + 20 + max(s.width for _, _, s in ims) + 20; H = 70 + sum(max(e.height, s.height) + 24 for _, e, s in ims)
    out = Image.new('RGB', (W, H), (12, 12, 14)); d = ImageDraw.Draw(out); d.text((20, 22), title, fill=(255, 255, 255), font=font); y = 70
    for l, e, s in ims:
        d.text((20, y + 12), l, fill=(255, 64, 90), font=font); d.text((20, y + 44), 'editor', fill=(150, 150, 160), font=small); d.text((20, y + 66), 'and lyrics', fill=(150, 150, 160), font=small); d.text((20, y + 88), 'from: right', fill=(150, 150, 160), font=small)
        out.paste(e, (170, y)); out.paste(s, (170 + 390 + 20, y)); y += max(e.height, s.height) + 24
        d.line([(20, y - 12), (W - 20, y - 12)], fill=(40, 40, 46), width=1)
    out = out.quantize(256); out.save(DOCS / name, optimize=True); print('saved', DOCS / name, out.size)
sheet('lrc', 'lyrics-formats-lrc.png', 'Lyrics from an .lrc file: the same in every format')
sheet('embedded', 'lyrics-formats-embedded.png', 'Lyrics inside the music file: the same in every format, WAV included')
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
