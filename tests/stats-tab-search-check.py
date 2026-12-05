"""v381: Chromium check of the owner's two requests:
(1) "some songs are not showing in search though I typed the right lyrics": lyrics are found by the .lrc text AND the lyrics inside the file, case / apostrophes /
    curly quotes / punctuation / line breaks do not matter (the owner's search "All i want" finds Drunk In Love, whose .lrc says "All I want to do is go on tour").
(2) "a separate tab for the listening stats, enabled and disabled like Settings; View stats on Home takes you there with its icon lit":
    Stats off: Home > View All Stats -> Listening Stats page, a Stats icon is added and is the only lit icon; its All / detail pages keep it lit; back -> the icon goes.
    Stats on (Customize navigation toggle): the icon opens the page; Home's View All Stats lights it; the other icons still switch pages.
Screenshots in the test output folder (statstab/).
Run: python3 tests/stats-tab-search-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'statstab'; OUT.mkdir(parents=True, exist_ok=True)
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
PORT = {'width': 390, 'height': 844}
exe = pw_helper.chromium_exe()
LIT = """(() => { const tabs = [...document.querySelectorAll('#tabs > .tab')];
  return { lit: tabs.filter(t => t.classList.contains('on')).map(t => t.dataset.tab), cur: tabs.filter(t => t.getAttribute('aria-current') === 'page').map(t => t.dataset.tab), order: tabs.map(t => t.dataset.tab),
    h1: (document.querySelector('#sub h1.large') || {}).textContent || '', sub: !!(document.querySelector('#sub') && document.querySelector('#sub').children.length) }; })()"""
# a week of listening for the screenshots (the browser has no playback service)
SEGS = """(async () => { const d = await import('/src/data.js'); const now = Date.now(), segs = []; let n = 0;
  d.tracks.slice(0, 14).forEach((t, i) => { for (let k = 0; k < 1 + (i % 4); k++) { const s = now - (i % 6) * 864e5 - k * 3.6e6 - 6e5; segs.push({ i: t.id, t: t.title, a: t.trackArtist, al: '', aa: '', s, d: Math.min(t.dur || 200, 240) * 1000, f: 1, q: 1, sid: 's' + (i % 6), pid: 'p' + (n++) }); } });
  __lf.Native.getListens = ({ from = 0, to = 4e15 } = {}) => Promise.resolve({ segs: segs.filter(g => g.s + g.d > from && g.s < to) });
  __lf.Native.getListenDays = () => Promise.resolve({ days: [] }); return segs.length; })()"""
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    def page_with(settings):
        ctx = br.new_context(viewport=PORT, device_scale_factor=2); ctx.add_init_script(f"try{{localStorage.setItem('lf.settings', JSON.stringify({json.dumps(settings)}))}}catch(e){{}}")
        p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e))); p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(600)
        for _ in range(3):
            b = p.locator('button:visible', has_text='OK')
            if b.count(): b.first.click(); p.wait_for_timeout(300)
            else: break
        p.evaluate(SEGS); p.evaluate("__lf.go('home')"); p.wait_for_timeout(500)
        return ctx, p, errs
    # ---------- (1) lyrics search ----------
    ctx, p, errs = page_with({})
    names = p.evaluate("""(async () => { const d = await import('/src/data.js'), T = d.tracks;
      T[0].title = 'Drunk In Love (The Weeknd Remix)'; T[0].lyric = 'We be all night\\nAll I want to do is go on tour\\nWe don&#39;t need nobody';   // .lrc text + inside-file text, as the scan joins them
      T[1].title = 'Kiss Land'; T[1].lyric = 'All I want is the sun';
      T[2].title = 'Curly quotes'; T[2].lyric = 'I can’t feel my face when I’m with you';
      T[3].title = 'Accents'; T[3].lyric = 'Café de Flore, déjà vu';
      for (const t of T.slice(4)) t.lyric = ''; return [T[0].title, T[1].title]; })()""")
    p.evaluate("__lf.go('search')"); p.wait_for_timeout(400)
    def found(q):
        p.evaluate(f"__lf.setQuery({json.dumps(q)})"); p.wait_for_timeout(450)
        return p.evaluate("""(() => { const h = [...document.querySelectorAll('#results .sec')].find(x => /Lyrics/.test(x.textContent)); if (!h) return [];
          return [...document.querySelectorAll('#results .row.song[data-act=play] .meta b')].map(b => b.textContent.trim()); })()""")
    r = found('All i want'); check('Drunk In Love (The Weeknd Remix)' in r and 'Kiss Land' in r, f'"All i want" finds both songs {r}')
    p.screenshot(path=str(OUT / 'search_all_i_want.png'))
    r = found('go on tour'); check(r == ['Drunk In Love (The Weeknd Remix)'], f'"go on tour" (only in the .lrc text) {r}')
    r = found('we dont need'); check('Drunk In Love (The Weeknd Remix)' in r, f'"we dont need" finds "don\'t" {r}')
    r = found("I can't feel"); check('Curly quotes' in r, f'straight apostrophe finds a curly one {r}')
    r = found('cant feel my face'); check('Curly quotes' in r, f'no apostrophe finds a curly one {r}')
    r = found('cafe de flore deja'); check('Accents' in r, f'accents do not matter {r}')
    r = found('tour we don'); check('Drunk In Love (The Weeknd Remix)' in r, f'across a line break {r}')
    r = found('zzz nothing'); check(r == [], f'no wrong match {r}')
    p.evaluate("__lf.setQuery('go on tour')"); p.wait_for_timeout(450)
    snip = p.evaluate("(document.querySelector('#results .row.song[data-act=play] .meta span') || {}).textContent || ''")
    check('tour' in snip.lower(), f'the lyrics line is shown under the song: {snip[:60]!r}')
    check(not errs, f'search: no page errors {errs[:2]}'); ctx.close()
    # ---------- (2) Stats icon OFF: Home > View All Stats ----------
    ctx, p, errs = page_with({})
    s = p.evaluate(LIT); check('stats' not in s['order'], f'Stats icon is off by default {s["order"]}')
    p.screenshot(path=str(OUT / 'home_view_all_stats.png'))
    p.click('#main [data-act="ls-open"].seeall'); p.wait_for_timeout(900); s = p.evaluate(LIT)
    check(s['lit'] == ['stats'] and s['cur'] == ['stats'] and 'Listening Stats' in s['h1'], f'View All Stats -> Listening Stats page, Stats icon added and lit {s}')
    p.screenshot(path=str(OUT / 'stats_page_icon_added.png'))
    p.click('#sub [data-act="ls-period"][data-v="weekly"]'); p.wait_for_timeout(900); s = p.evaluate(LIT); check(s['lit'] == ['stats'], f'Weekly: Stats stays lit {s["lit"]}')
    for act in ('ls-all', 'ls-song'):
        el = p.locator(f'#sub [data-act="{act}"]')
        if not el.count(): check(False, f'{act} found on the stats page'); continue
        el.first.click(); p.wait_for_timeout(700); s = p.evaluate(LIT); check(s['lit'] == ['stats'], f'{act} page keeps Stats lit {s["lit"]}')
        p.click('#sub [data-act=back]'); p.wait_for_timeout(500); s = p.evaluate(LIT); check(s['lit'] == ['stats'] and 'Listening Stats' in s['h1'], f'back from {act}: Listening Stats, Stats lit {s["lit"]}')
    check(not p.locator('#sub .lshd [data-act=back]').count() and p.locator('#sub .lshd [data-act=settings]').count() == 1, 'its own page: no back arrow, the Settings button at the top right (like the other tab pages)')
    p.click('#tabs > .tab[data-tab="home"]'); p.wait_for_timeout(600); s = p.evaluate(LIT)
    check(s['lit'] == ['home'] and 'stats' not in s['order'] and not s['sub'], f'Home icon: Home lit, the added Stats icon is gone {s}')
    p.click('#main [data-act="ls-open"].seeall'); p.wait_for_timeout(700); p.click('#tabs > .tab[data-tab="albums"]'); p.wait_for_timeout(700); s = p.evaluate(LIT)
    check(s['lit'] == ['albums'] and 'stats' not in s['order'] and not s['sub'], f'from Stats, the Albums icon: Albums page, the added icon goes {s}')
    check(not errs, f'stats off: no page errors {errs[:2]}'); ctx.close()
    # ---------- (3) Customize navigation shows / hides Stats; with the icon ON ----------
    ctx, p, errs = page_with({})
    p.click('#main [data-act="settings"]'); p.wait_for_timeout(600); p.evaluate("__lf.push('navcustom')"); p.wait_for_timeout(500)
    row = p.locator('#sub [data-act="tabtg"][data-k="stats"]'); check(row.count() == 1, 'Customize navigation lists Stats with a toggle')
    row.first.click(); p.wait_for_timeout(500); s = p.evaluate(LIT); check('stats' in s['order'], f'toggle on: Stats in the glass bar {s["order"]}')
    p.screenshot(path=str(OUT / 'customize_navigation_stats.png'))
    s = p.evaluate(LIT); check(s['lit'] == ['settings'], f'Customize navigation (inside Settings) lights Settings {s["lit"]}')
    p.click('#tabs > .tab[data-tab="stats"]'); p.wait_for_timeout(900); s = p.evaluate(LIT)
    check(s['lit'] == ['stats'] and 'Listening Stats' in s['h1'], f'the Stats icon opens Listening Stats {s}')
    p.screenshot(path=str(OUT / 'stats_tab_on.png'))
    p.click('#tabs > .tab[data-tab="home"]'); p.wait_for_timeout(700); s = p.evaluate(LIT); check(s['lit'] == ['home'] and not s['sub'] and 'stats' in s['order'], f'Home icon: Home, Stats stays in the bar {s}')
    p.click('#main [data-act="ls-open"].seeall'); p.wait_for_timeout(800); s = p.evaluate(LIT); check(s['lit'] == ['stats'], f'Home > View All Stats lights the Stats icon {s["lit"]}')
    p.click('#tabs > .tab[data-tab="home"]'); p.wait_for_timeout(500)
    p.locator('#main [data-act="ls-open"]:not(.seeall)').first.click(); p.wait_for_timeout(800); s = p.evaluate(LIT); check(s['lit'] == ['stats'], f'tapping the Home stats card lights Stats too {s["lit"]}')
    check(not errs, f'stats on: no page errors {errs[:2]}'); ctx.close()
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAIL'); sys.exit(1 if fails else 0)
