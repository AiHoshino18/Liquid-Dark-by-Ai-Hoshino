"""v398 browser check (owner: "three songs that include The Weeknd are not listed under The Weeknd; when we change the artist tag in the app, does it
not change until 24 hours?"): a library with The Weeknd's albums and collabs credited every common way; then the artist tag of a song is changed in the app."""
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


OUT = ROOT / 'tests' / 'out' / 'v398'; OUT.mkdir(parents=True, exist_ok=True)
exe = pw_helper.chromium_exe()
def T(n, title, artist, album, aa=''):
    return {'uri': f'content://m/tree/p%3AM/document/p%3AM%2F{n}.flac', 'title': title, 'artist': artist, 'album': album, 'albumArtist': aa, 'dur': 200, 'fmt': 'FLAC', 'track': 1}
RAW = [T('s1', 'Starboy', 'The Weeknd', 'Starboy', 'The Weeknd'), T('s2', 'Party Monster', 'The Weeknd', 'Starboy', 'The Weeknd'),
       T('d1', 'Gasoline', 'The Weeknd', 'Dawn FM', 'The Weeknd'), T('d2', 'Sacrifice', 'The Weeknd', 'Dawn FM', 'The Weeknd'),
       T('c1', 'Moth To A Flame (with The Weeknd)', 'Swedish House Mafia', 'Paradise Again', 'Swedish House Mafia'),
       T('c2', "Creepin' (with The Weeknd & 21 Savage)", 'Metro Boomin', 'Heroes & Villains', 'Metro Boomin'),
       T('c3', 'Popular', 'The Weeknd, Playboi Carti & Madonna', 'The Idol', 'Various Artists'),
       T('c4', 'Over Now [w/ The Weeknd]', 'Calvin Harris', 'Over Now', 'Calvin Harris'),
       T('c5', 'I Feel It Coming', 'The Weeknd/Daft Punk', 'Starboy', 'The Weeknd'),
       T('c6', 'Low Life (feat. The Weeknd)', 'Future', 'EVOL', 'Future'),
       T('c7', 'Love Me Harder', 'Ariana Grande & The Weeknd', 'My Everything', 'Ariana Grande'),
       T('x1', 'Eleanor Rigby (with Strings)', 'The Beatles', 'Revolver', 'The Beatles'), T('x2', 'September', 'Earth, Wind & Fire', 'Best Of', 'Earth, Wind & Fire')]
WEEKND = ['Starboy', 'Party Monster', 'Gasoline', 'Sacrifice', 'Moth To A Flame', "Creepin'", 'Popular', 'Over Now', 'I Feel It Coming', 'Low Life', 'Love Me Harder']
songs_of = "(n => [...document.querySelectorAll('#sub .songwrap .meta b, #sub .row.song .meta b')].map(b => b.textContent.trim()))()"
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport={'width': 390, 'height': 844}).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.add_init_script("setInterval(() => { const b = [...document.querySelectorAll('#sheet .pbody button, #sheet .popcard button')].find(x => /^OK$/.test(x.textContent.trim())); if (b) b.click(); }, 250)")
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(800)
    p.evaluate("r => __lf.libRaw(r)", RAW); p.wait_for_timeout(500)
    p.evaluate("__lf.Native.writeTags = () => Promise.resolve({ ok: true }); __lf.Native.readTags = () => Promise.resolve(null)")
    def artist_page(n):
        p.evaluate("__lf.go('albums')"); p.wait_for_timeout(200); p.evaluate(f"__lf.push('artist', {n!r})"); p.wait_for_timeout(600)
        return p.evaluate(songs_of)
    got = artist_page('The Weeknd'); miss = [w for w in WEEKND if not any(g.startswith(w) for g in got)]
    check(not miss, f'The Weeknd: every song he is on is listed (own albums, "(with ...)", "[w/ ...]", "A, B & C", "A/B", "feat.", "A & B"): missing {miss}; {len(got)} songs')
    p.screenshot(path=str(OUT / '1_weeknd.png'))
    for a, want in [('21 Savage', "Creepin'"), ('Madonna', 'Popular'), ('Daft Punk', 'I Feel It Coming'), ('Metro Boomin', "Creepin'")]:
        g = artist_page(a); check(any(x.startswith(want) for x in g), f'{a}: "{want}" listed {g}')
    names = p.evaluate("__lf.go('albums'), __lf.push('artists'), new Promise(r => setTimeout(() => r([...document.querySelectorAll('#sub .row .lbl, #sub .row .meta b')].map(e => e.textContent.trim())), 600))")
    check('Strings' not in names and 'Earth' not in names and 'Wind' not in names and any(n.startswith('Earth, Wind') for n in names), f'no made-up artists: "(with Strings)" is not one, Earth, Wind & Fire stays one act {[n for n in names if n][:20]}')
    check(not any(',' in n and 'Weeknd' in n for n in names), f'no "Metro Boomin, The Weeknd & 21 Savage"-style combined artist left {names[:20]}')
    # change the artist tag of a song in the app: it changes AT ONCE everywhere (no 24 h wait)
    p.evaluate("__lf.go('albums')"); p.wait_for_timeout(200); p.evaluate("__lf.push('artist', 'Future')"); p.wait_for_timeout(500)
    p.evaluate("[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes('Low Life')).querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('#sheet [data-act=tm-tags]')
    p.click('#sheet [data-act=tm-tags]'); p.wait_for_selector('#sheet input[data-tag=artist]'); p.wait_for_timeout(300)
    p.fill('#sheet input[data-tag=artist]', 'Future & The Weeknd'); p.evaluate("document.querySelector('#sheet input[data-tag=artist]').dispatchEvent(new Event('input', { bubbles: true }))")
    p.click('#sheet [data-act=tag-write]'); p.wait_for_selector('#sheet [data-act=tag-write-ok]'); p.click('#sheet [data-act=tag-write-ok]'); p.wait_for_timeout(500)
    g = artist_page('The Weeknd'); check(sum(1 for x in g if x.startswith('Low Life')) == 1, f'artist tag changed in the app: the song is on the right pages AT ONCE (no 24 h wait) {g}')
    p.evaluate("__lf.go('albums'); __lf.push('artists')"); p.wait_for_timeout(500)
    nm = p.evaluate("[...document.querySelectorAll('#sub .row .lbl, #sub .row .meta b')].map(e => e.textContent.trim())")
    check('Future & The Weeknd' not in nm, f'the new tag is split like every other tag (no "Future & The Weeknd" artist) {nm[:14]}')
    # the next rescan reads the file (now with the new tag): still the same
    RAW2 = [dict(r, artist='Future & The Weeknd') if r['title'].startswith('Low Life') else r for r in RAW]
    p.evaluate("r => __lf.libRaw(r)", RAW2); p.wait_for_timeout(500)
    g = artist_page('The Weeknd'); check(sum(1 for x in g if x.startswith('Low Life')) == 1, 'after the app reads the changed file again: unchanged, nothing waits for a day')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
