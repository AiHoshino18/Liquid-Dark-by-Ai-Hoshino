"""v399 browser check (owner: "a feature: choose an artist, type their name, and it shows which albums and songs don't have that artist: if 3 more songs
belong there it becomes 449 but it shows 446, so show those left-out ones. Keep it near Search, with an enable / disable option."): Search > Artist Check."""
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


OUT = ROOT / 'tests' / 'out' / 'v399'; OUT.mkdir(parents=True, exist_ok=True)
exe = pw_helper.chromium_exe()
def T(n, title, artist, album, aa=''):
    return {'uri': f'content://m/tree/p%3AM/document/p%3AM%2F{n}.flac', 'title': title, 'artist': artist, 'album': album, 'albumArtist': aa, 'dur': 200, 'fmt': 'FLAC', 'track': 1}
RAW = [T('s1', 'Starboy', 'The Weeknd', 'Starboy', 'The Weeknd'), T('s2', 'Party Monster', 'The Weeknd', 'Starboy', 'The Weeknd'),
       T('d1', 'Gasoline', 'The Weeknd', 'Dawn FM', 'The Weeknd'), T('d2', 'Sacrifice', 'The Weeknd', 'Dawn FM', 'The Weeknd'),
       T('g1', 'Lost in the Fire', 'Gesaffelstein', 'Hyperion', 'The Weeknd'),
       T('c1', 'Popular', 'The Weeknd, Playboi Carti & Madonna', 'The Idol', 'Various Artists'),
       # left out: the name is there, but in a form that does not make the song count
       T('m1', 'Lust For Life', 'Lana Del Rey · The Weeknd', 'Lust For Life', 'Lana Del Rey'),
       T('m2', 'Too Late', 'Chromatics | The Weeknd', 'Covers', 'Chromatics'),
       T('m3', 'Intro', 'The Weekend', 'Mixtape', 'DJ Spinz'),
       # never left out: v400 (owner: "it should look only in the artist tag"): the title, the album name and the album artist are not looked at
       T('o1', 'Blinding Lights - The Weeknd Cover', 'Chromatics', 'Covers', 'Chromatics'), T('o2', 'Outro', 'DJ Spinz', 'Mixtape [Hosted by The Weeknd]', 'DJ Spinz'),
       T('n1', 'Back to the Future', 'Huey Lewis', 'Back to the Future', 'Huey Lewis'), T('n2', 'Mask Off', 'Future', 'FUTURE', 'Future'),
       T('n3', 'Weekend', 'Mac Miller', 'GO:OD AM', 'Mac Miller'), T('n4', 'September', 'Earth, Wind & Fire', 'Best Of', 'Earth, Wind & Fire')]
LEFT = ['Lust For Life', 'Too Late', 'Intro']
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport={'width': 390, 'height': 844}).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.add_init_script("setInterval(() => { const b = [...document.querySelectorAll('#sheet .pbody button, #sheet .popcard button')].find(x => /^OK$/.test(x.textContent.trim())); if (b) b.click(); }, 250)")
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(800)
    p.evaluate("r => __lf.libRaw(r)", RAW); p.wait_for_timeout(500)
    p.evaluate("__lf.Native.writeTags = () => Promise.resolve({ ok: true }); __lf.Native.readTags = () => Promise.resolve(null)")
    on_page = lambda: p.evaluate("__lf.go('albums'), __lf.push('artist', 'The Weeknd'), new Promise(r => setTimeout(() => r(document.querySelectorAll('#sub .songwrap').length), 500))")
    n0 = on_page(); check(n0 == 6, f"The Weeknd's page counts 6 songs (own albums, album artist, Popular) {n0}")
    # the button sits on the Search page, under the box
    p.evaluate("__lf.go('search')"); p.wait_for_timeout(500)
    b = p.locator('#main .accheck'); check(b.count() == 1 and b.is_visible(), 'Search page: an Artist Check button under the search box')
    check(p.evaluate("(() => { const q = document.querySelector('#main .searchpill').getBoundingClientRect(), c = document.querySelector('#main .accheck').getBoundingClientRect(); return c.top >= q.bottom - 1 && c.top - q.bottom < 30; })()"), 'it is right under the search box')
    p.screenshot(path=str(OUT / '1_search.png'))
    b.click(); p.wait_for_selector('#sub #acq'); p.wait_for_timeout(400)
    p.fill('#acq', 'weeknd'); p.wait_for_timeout(300)
    sug = p.evaluate("[...document.querySelectorAll('#acsug .chip')].map(c => c.textContent.trim())")
    check(sug[:1] == ['The Weeknd'], f'typing "weeknd" suggests The Weeknd {sug}')
    p.click('#acsug .chip >> nth=0'); p.wait_for_timeout(400)
    summ = p.inner_text('#acres .acsum')
    check('6 songs on their page' in summ and '3 left out' in summ and 'would be 9 songs' in summ, f'summary: 6 on the page, 3 left out, 9 with them {summ!r}')
    got = p.evaluate("[...document.querySelectorAll('#acres .acitem .meta b')].map(b => b.textContent.trim())")
    check(sorted(got) == sorted(LEFT), f'exactly the 3 left-out songs are listed (artist tags "A · B", "A | B", and the misspelt "The Weekend"); nothing found only in a title, album name or album artist {got}')
    why = p.evaluate("[...document.querySelectorAll('#acres .acwhy')].map(b => b.textContent.trim())")
    check(len(why) == 3 and sum(w.startswith('Named in the artist tag') for w in why) == 2 and 'Spelled differently in the artist tag “The Weekend”' in why, f'each one shows its artist tag {why}')
    alb = p.evaluate("[...document.querySelectorAll('#acres .alist .meta b')].map(b => b.textContent.trim())")
    check(sorted(alb) == sorted(['Lust For Life', 'Covers', 'Mixtape']), f'their albums are listed too {alb}')
    check(p.evaluate("[...document.querySelectorAll('#acres .alist .meta span')].every(s => /1 left out/.test(s.textContent))"), 'each album says how many of its songs are left out')
    p.screenshot(path=str(OUT / '2_artist_check.png'), full_page=True)
    p.evaluate("[...document.querySelectorAll('#acres h2.sec')].pop().scrollIntoView({ block: 'start' })"); p.wait_for_timeout(300); p.screenshot(path=str(OUT / '2b_left_out_songs.png'))
    # tapping a left-out song plays it
    p.evaluate("document.querySelectorAll('#acres .acitem .row.song')[0].click()"); p.wait_for_timeout(500)
    cur = p.evaluate("(__lf.Native.current() || {}).title || ''"); check(cur in LEFT, f'tapping a left-out song plays it {cur!r}')
    # no false hits: other artists
    for name, want in [('Future', ['Mask Off']), ('Drake', [])]:
        p.fill('#acq', name); p.press('#acq', 'Enter'); p.wait_for_timeout(300)
        g = p.evaluate("[...document.querySelectorAll('#acres .acitem .meta b')].map(b => b.textContent.trim())")
        check(g == [], f'{name}: nothing wrongly left out ("Back to the Future" is not by Future) {g}')
    # fix one with the tag editor: the list updates at once
    p.fill('#acq', 'The Weeknd'); p.press('#acq', 'Enter'); p.wait_for_timeout(300)
    p.evaluate("[...document.querySelectorAll('#acres .acitem')].find(w => w.textContent.includes('Lust For Life')).querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('#sheet [data-act=tm-tags]')
    p.click('#sheet [data-act=tm-tags]'); p.wait_for_selector('#sheet input[data-tag=artist]'); p.wait_for_timeout(300)
    p.fill('#sheet input[data-tag=artist]', 'Lana Del Rey; The Weeknd'); p.evaluate("document.querySelector('#sheet input[data-tag=artist]').dispatchEvent(new Event('input', { bubbles: true }))")
    p.click('#sheet [data-act=tag-write]'); p.wait_for_selector('#sheet [data-act=tag-write-ok]'); p.click('#sheet [data-act=tag-write-ok]'); p.wait_for_timeout(600)
    summ = p.inner_text('#acres .acsum'); got = p.evaluate("[...document.querySelectorAll('#acres .acitem .meta b')].map(b => b.textContent.trim())")
    check('7 songs on their page' in summ and '2 left out' in summ and 'Lust For Life' not in got, f'after fixing the tag: 7 on the page, 2 left out, at once {summ!r} {got}')
    # Settings > Artist Check button: off hides the button, on shows it again
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(400); tg = p.locator('.toggle[data-k="artCheck"]'); tg.first.scroll_into_view_if_needed()
    check(tg.count() >= 1 and 'on' in (tg.first.get_attribute('class') or ''), 'Settings: an Artist Check button switch, on by default')
    tg.first.click(); p.wait_for_timeout(300)
    p.evaluate("__lf.go('search')"); p.wait_for_timeout(400)
    check(not p.locator('#main .accheck').is_visible(), 'switched off: no Artist Check button on Search')
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(400); tg = p.locator('.toggle[data-k="artCheck"]'); tg.first.scroll_into_view_if_needed(); tg.first.click(); p.wait_for_timeout(300)
    p.evaluate("__lf.go('search')"); p.wait_for_timeout(400)
    check(p.locator('#main .accheck').is_visible(), 'switched on again: the button is back')
    # landscape: the page still fits
    p.set_viewport_size({'width': 844, 'height': 390}); p.locator('#main .accheck').click(); p.wait_for_timeout(400)
    p.fill('#acq', 'The Weeknd'); p.press('#acq', 'Enter'); p.wait_for_timeout(400)
    over = p.evaluate("[...document.querySelectorAll('#sub .acsum, #sub .acitem, #sub .acintro')].filter(e => e.scrollWidth > e.clientWidth + 2 || e.getBoundingClientRect().right > innerWidth + 1).length")
    check(over == 0, f'landscape: nothing runs off the screen ({over})')
    p.screenshot(path=str(OUT / '3_landscape.png'))
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
srv.shutdown()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
