"""v335 (owner): overwrite the .lrc file you are editing: the editor names the file and has an Overwrite button; the Save list puts "Overwrite <name>.lrc" first; Settings > Always overwrite makes ✓ save straight into the .lrc file (v378: the Save list has no "Always save this way" any more); a song without an .lrc still gets the list; the old file text goes to Previous versions. Native.writeLrc is recorded (no real files in the browser). Run: python3 tests/lrc-overwrite-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'lrcover'; OUT.mkdir(parents=True, exist_ok=True)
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
PORT, LAND = {'width': 390, 'height': 844}, {'width': 844, 'height': 390}
STRONG = {'pillWobbleV': 600, 'pillWobbleH': 600, 'pillStretch': 600, 'pillSize': 450, 'magnify': 600, 'bounce': 600, 'speed': 100}
exe = pw_helper.chromium_exe()
OLD = "[ti:One]\n[00:01.00]old first line\n[00:05.00]old second line"
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport=PORT, has_touch=True, is_mobile=True).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    raw = [{'uri': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fone.flac', 'title': 'One', 'album': 'Alb', 'artist': 'X', 'dur': 100, 'lrc': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fone.lrc', 'lyric': OLD},
           {'uri': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Ftwo.flac', 'title': 'Two', 'album': 'Alb', 'artist': 'X', 'dur': 100, 'lyric': '[00:01.00]two line'},
           {'uri': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fthree.m4a', 'title': 'Three', 'album': 'Alb', 'artist': 'X', 'dur': 100, 'fmt': 'ALAC'}]
    p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
    p.evaluate("txt => { window.__w = []; __lf.Native.writeLrc = o => { __w.push(o); return Promise.resolve(); }; __lf.Native.getLyrics = t => Promise.resolve(t && /one/.test(t.uri) ? { text: txt, from: 'lrc', lrc: t.lrc } : t && /two/.test(t.uri) ? { text: '[00:01.00]two line', from: 'embedded' } : { text: '', from: '' }); window.__t = []; __lf.Native.writeTags = o => { __t.push(o); return Promise.resolve({ moved: false, inPlace: true }); }; return 1; }", OLD)
    def open_song(i):
        p.evaluate(f"__lf.Native.play(__lf.Native.lib ? [] : [], 0)") if False else None
        p.evaluate(f"(() => {{ const ids = __lf.trackIds(); __lf.push('album', document.querySelector('[data-act=album][data-id]') ? document.querySelector('[data-act=album][data-id]').dataset.id : ''); }})()")
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(500)
    p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
    def editor(title):
        p.evaluate(f"[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes({title!r})).querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('[data-act=tm-lytime]'); p.tap('[data-act=tm-lytime]'); p.wait_for_selector('.lyedtop'); p.wait_for_timeout(300)
    editor('One')
    check(p.locator('.lyedfile').count() == 1 and 'one.lrc' in p.inner_text('.lyedfile'), f"the editor names the .lrc file being edited ({p.inner_text('.lyedfile') if p.locator('.lyedfile').count() else ''!r})")
    p.screenshot(path=str(OUT / 'editor.png'))
    p.tap('.lyedrow[data-i="0"] .lyedtxt'); p.wait_for_selector('#lytshtext'); p.fill('#lytshtext', 'NEW first line'); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(200)
    # v379 (owner: "only one option: Always overwrite, ✓ saves into the file right away"): the banner says what ✓ does; ✓ writes at once, no list
    check('✓ overwrites one.lrc' in p.inner_text('.lyedfile') and not p.locator('.lyedfile [data-act=lyt-overwrite], .lyedfile [data-act=lyt-save-ask]').count(), 'the banner only tells what ✓ does: it overwrites one.lrc')
    p.tap('[data-act=lyt-save]'); p.wait_for_timeout(600)
    w = p.evaluate("__w"); check(len(w) == 1 and w[0]['lrc'].endswith('one.lrc') and 'NEW first line' in w[0]['text'] and 'old second line' in w[0]['text'] and not p.evaluate("!!document.querySelector('#sheet .sheetbox')"), f'✓ writes the edited text into THAT .lrc file at once ({[x["lrc"] for x in w]})')
    check(p.locator('[data-act=lyt-ver]').count() >= 1, 'the old file text is kept under Previous versions')
    check(not p.evaluate("localStorage.getItem('lf.mylyrics')"), 'NO copy is kept in the app: the .lrc file on the phone is the lyrics')
    p.tap('.lyedrow[data-i="1"] .lyedtxt'); p.wait_for_selector('#lytshtext'); p.fill('#lytshtext', 'THIRD edit'); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(200)
    p.tap('[data-act=lyt-save]'); p.wait_for_timeout(500)
    w = p.evaluate("__w"); check(len(w) == 2 and 'THIRD edit' in w[1]['text'] and w[1]['lrc'].endswith('one.lrc'), 'the next ✓ overwrites the same file again')
    p.tap('[data-act=lyt-close]'); p.wait_for_timeout(500)
    # v339 / v379: lyrics INSIDE the music file are edited the same way: the same banner, ✓ writes them into the song
    editor('Two')
    ban = p.inner_text('.lyedfile') if p.locator('.lyedfile').count() else ''
    check('Editing the lyrics inside two.flac on your phone' in ban and '✓ overwrites the lyrics inside two.flac' in ban, f'embedded lyrics: the same banner as an .lrc, naming the song file ({ban[-120:]!r})')
    p.screenshot(path=str(OUT / 'editor-embedded.png'))
    p.tap('.lyedrow[data-i="0"] .lyedtxt'); p.wait_for_selector('#lytshtext'); p.fill('#lytshtext', 'TWO new words'); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(200)
    p.tap('[data-act=lyt-save]'); p.wait_for_timeout(500)
    t = p.evaluate("__t"); check(len(t) == 1 and 'TWO new words' in t[0]['lyrics'] and t[0]['uri'].endswith('two.flac') and t[0]['id'] and not p.evaluate("!!document.querySelector('#sheet .sheetbox')"), f'✓ overwrites the embedded lyrics at once ({[o["uri"][-8:] for o in t]})')
    check(not p.evaluate("localStorage.getItem('lf.mylyrics')") and len(p.evaluate("__w")) == 2, 'embedded: nothing in the app, and no .lrc was written')
    p.tap('[data-act=lyt-close]'); p.wait_for_timeout(500)
    # a song with NO lyrics yet (an ALAC .m4a): the .lrc place, ✓ makes a new .lrc named exactly like the song; the next ✓ overwrites that same file
    editor('Three')
    check(not p.locator('.lyedfile[data-src=lrc], .lyedfile[data-src=embed]').count() and '✓ makes a new LRC file: three.lrc' in p.inner_text('.lyedfile'), 'a song with no lyrics: nothing to overwrite, ✓ makes three.lrc')
    if p.locator('#lyedtext').count(): p.fill('#lyedtext', 'three words'); p.wait_for_timeout(200)   # a song with no lyrics opens in Simple
    else:
        p.tap('.lyedaddend'); p.wait_for_selector('#lytshtext'); p.fill('#lytshtext', 'three words'); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(200)
    p.evaluate("() => { __lf.Native.writeLrc = o => { __w.push(o); return Promise.resolve({ lrc: o.lrc || 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fthree.lrc', name: 'three.lrc' }); }; return 1; }")
    p.tap('[data-act=lyt-save]'); p.wait_for_timeout(600)
    check(p.locator('.lyedfile').count() == 1 and '✓ overwrites three.lrc' in p.inner_text('.lyedfile'), 'after the first ✓ the editor edits that new file')
    p.fill('#lyedtext', 'three words, changed') if p.locator('#lyedtext').count() else None
    p.wait_for_timeout(200); p.tap('[data-act=lyt-save]'); p.wait_for_timeout(500)
    w = p.evaluate("__w"); check(w[-1]['lrc'].endswith('three.lrc') and w[-2]['lrc'] == '' and w[-2].get('fresh'), f'the second save overwrites the new file (no "three (1).lrc") ({[x["lrc"][-10:] for x in w[-2:]]})')
    p.tap('[data-act=lyt-close]'); p.wait_for_timeout(400)
    # the owner's case: Starboy is PLAYING and has its .lrc; lyrics screen > ✎ > change "Starboy" to "Stargirl" > Save > Overwrite the existing LRC file:
    # the FILE changes (a fake phone file system here) and the lyrics screen then shows the file's new text
    p.evaluate("() => { window.__fs = { 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fone.lrc': '[00:00.50]Look what you\\'ve done\\n[00:02.00]I\\'m a motherfuckin\\' Starboy' };"
               " __lf.Native.getLyrics = t => Promise.resolve(t && t.lrc && __fs[t.lrc] != null ? { text: __fs[t.lrc], from: 'lrc', lrc: t.lrc } : { text: '', from: '' });"
               " __lf.Native.writeLrc = o => { __fs[o.lrc] = o.text; __w.push(o); return Promise.resolve({ lrc: o.lrc }); }; return 1; }")
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
    p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
    p.evaluate("[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes('One')).querySelector('[data-act=play]').click()"); p.wait_for_timeout(700)
    p.evaluate("(() => { const b = document.createElement('button'); b.dataset.act = 'open-np'; document.body.appendChild(b); b.click(); b.remove(); })()"); p.wait_for_timeout(700)
    p.evaluate("document.querySelector('#np [data-act=lyrics]').click()"); p.wait_for_selector('#lyr [data-act=lyh-more]'); p.wait_for_timeout(700)
    # v341 (owner): no ✎ on the lyrics screen, Apple style header or the plain one; Edit lyrics is in ⋮
    check(p.locator('#lyr .lyr-top').count() and not p.locator('#lyr [data-act=lyr-edit]').count() and not p.evaluate("!!document.querySelector('#lyr .lyr-top svg') && [...document.querySelectorAll('#lyr .lyr-top button')].some(b => /edit/i.test(b.getAttribute('aria-label') || ''))") and p.locator('#lyr [data-act=lyh-more]').count() == 1, 'Apple style header: heart and ⋮ only, no pencil')
    p.screenshot(path=str(OUT / 'lyrics-header-apple.png'), clip={'x': 0, 'y': 0, 'width': 390, 'height': 160})
    p.evaluate("__lf.setLyHead && __lf.setLyHead(false)")
    if p.evaluate("!!window.__lf.setLyHead"):
        p.wait_for_timeout(500)
        check(not p.locator('#lyr .lyr-top.lyh').count() and not p.locator('#lyr [data-act=lyr-edit]').count() and p.locator('#lyr [data-act=lyh-more]').count() == 1, 'plain header (Apple style off): back, title and ⋮, no pencil')
        p.screenshot(path=str(OUT / 'lyrics-header-plain.png'), clip={'x': 0, 'y': 0, 'width': 390, 'height': 160})
        p.evaluate("__lf.setLyHead(true)"); p.wait_for_timeout(500)
    p.tap('#lyr [data-act=lyh-more]'); p.wait_for_selector('#sheet [data-act=tm-lytime]')
    check(p.inner_text('#sheet [data-act=tm-lytime]').strip() == 'Edit lyrics…', 'the ⋮ song menu has "Edit lyrics…"')
    p.tap('#sheet [data-act=tm-lytime]'); p.wait_for_timeout(900)
    for _ in range(3):   # the app's own timed notice ("Liquid Dark … OK") can pop up this late in a long check: close it like a user would
        if p.evaluate("!!document.querySelector('#sheet .notifcard')"): p.locator('#sheet .notifcard button', has_text='OK').first.click(); p.wait_for_timeout(300)
    p.wait_for_selector('.lyedrow'); p.wait_for_timeout(300)
    p.tap('.lyedrow[data-i="1"] .lyedtxt'); p.wait_for_selector('#lytshtext'); p.fill('#lytshtext', "I'm a motherfuckin' Stargirl"); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(200)
    check('✓ overwrites one.lrc' in p.inner_text('.lyedfile'), 'a playing song with an .lrc: ✓ overwrites it')
    p.screenshot(path=str(OUT / 'starboy-save.png'))
    p.tap('[data-act=lyt-save]'); p.wait_for_timeout(500)
    f = p.evaluate("__fs['content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fone.lrc']")
    check('Stargirl' in f and 'Starboy' not in f and 'Look what' in f, f'the .lrc FILE itself now says Stargirl ({f[-40:]!r})')
    check(p.evaluate("Object.keys(__fs).join('|')") == 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fone.lrc' and p.evaluate("__w[__w.length - 1].lrc") == 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fone.lrc', 'the SAME file (one.lrc) was written: same name, no second file')
    p.tap('[data-act=lyt-close]'); p.wait_for_timeout(1200)
    body = p.evaluate("document.querySelector('#lyr.open #lyrbody') && document.querySelector('#lyr.open #lyrbody').innerText")
    check(body and 'Stargirl' in body, f'back on the lyrics screen: the new text, read from the file ({(body or "")[-40:]!r})')
    p.evaluate("() => { __fs['content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fone.lrc'] = '[00:01.00]changed in the Files app'; return 1; }")
    p.evaluate("document.querySelector('#lyr [data-act=lyr-close]').click()"); p.wait_for_timeout(300); p.evaluate("document.querySelector('#np [data-act=lyrics]').click()"); p.wait_for_timeout(1200)
    body = p.evaluate("document.querySelector('#lyr.open #lyrbody') && document.querySelector('#lyr.open #lyrbody').innerText")
    check(body and 'changed in the Files app' in body, f'a later change to the file outside the app shows too (no stale copy in the app) ({(body or "")[:40]!r})')
    p.evaluate("document.querySelector('#lyr [data-act=lyr-close]').click()"); p.wait_for_timeout(300)
    # Settings: one way to save, explained
    for _ in range(3):
        if p.evaluate("!!document.querySelector('#sheet .notifcard')"): p.locator('#sheet .notifcard button', has_text='OK').first.click(); p.wait_for_timeout(300)
    p.evaluate("document.querySelector('#toast').classList.remove('show', 'act')")
    p.evaluate("__lf.push('settings')"); p.wait_for_timeout(600)
    row = p.evaluate("(() => { const r = [...document.querySelectorAll('.setrow')].find(r => r.innerText.includes('Saving edited lyrics')); return r ? r.innerText : ''; })()")
    check('saves straight into the file you are editing' in row and not p.locator('[data-act=lyquick]').count(), f'Settings > Lyrics > Saving edited lyrics: one way, explained, no choice to make ({row[:80]!r})')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
