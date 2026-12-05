"""v378 / v379 (owner): lyrics live ONLY in real files on the phone: the song's .lrc file and the lyrics inside the music file (nothing is kept in the app). The editor reads both fresh; each can be loaded, overwritten, made new (an .lrc named exactly like the song) and deleted; several .lrc files: choose one; choose an .lrc in the Files app; an .lrc deleted in the Files app gets a new one; a failed write keeps the text in the editor and nothing in the app; ⋯ > Lyrics from… switches the lyrics screen between the .lrc and the music file. Run: python3 tests/lrc-files-v378-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'lrcfiles378'; OUT.mkdir(parents=True, exist_ok=True)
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
PORT = {'width': 390, 'height': 844}
exe = pw_helper.chromium_exe()
A = 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2F'
S1, S2 = A + 'one.flac', A + 'two.flac'
U1, U1b = A + 'one.lrc', A + 'one%20(1).lrc'
PICK = 'content://com.android.externalstorage.documents/document/primary%3ADownload%2Fcustom.lrc'
OLD = "[ti:One]\n[00:01.00]old first line\n[00:05.00]old second line"
EMB = "[00:01.00]two embedded first\n[00:04.00]two embedded second"
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport=PORT, has_touch=True, is_mobile=True).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
    def notices():
        for _ in range(3):
            b = p.locator('button:visible', has_text='OK')
            if b.count() and p.evaluate("!!document.querySelector('#sheet .notifcard')"): b.first.click(); p.wait_for_timeout(300)
            else: break
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    raw = [{'uri': S1, 'title': 'One', 'album': 'Alb', 'artist': 'X', 'dur': 100, 'lrc': U1, 'lyric': OLD},
           {'uri': S2, 'title': 'Two', 'album': 'Alb', 'artist': 'X', 'dur': 100, 'lyric': EMB}]
    p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
    # a fake phone: __fs = .lrc files, __emb = lyrics inside the music files. writeLrc refuses a file that is gone ("lrc-missing"); fresh = a file named EXACTLY like the song
    p.evaluate("""([U1, OLD, S2, EMB, PICK]) => { window.__fs = { [U1]: OLD }; window.__emb = { [S2]: EMB }; window.__w = []; window.__t = []; window.__d = []; window.__q = []; const N = __lf.Native;
      const base = u => decodeURIComponent(u).split('/').pop().replace(/\\.[^.]+$/, ''), dir = u => u.slice(0, u.lastIndexOf('%2F') + 3);
      N.getLyrics = (t, only) => { __q.push(only || 'auto'); const l = t && t.lrc && __fs[t.lrc] != null ? { text: __fs[t.lrc], from: 'lrc', lrc: t.lrc } : null, e = t && __emb[t.uri] ? { text: __emb[t.uri], from: 'embedded' } : null;
        return Promise.resolve(only === 'lrc' ? l || { text: '', from: '' } : only === 'embedded' ? e || { text: '', from: '' } : l || e || { text: '', from: '' }); };
      N.lrcFiles = o => Promise.resolve({ exists: !!(o.lrc && __fs[o.lrc] != null), song: true, files: Object.keys(__fs).filter(u => u.startsWith(dir(o.uri)) && new RegExp('^' + base(o.uri) + '( \\\\(\\\\d+\\\\))?$', 'i').test(base(u))).sort((a, b) => (a === o.lrc ? -1 : b === o.lrc ? 1 : 0)).map(u => ({ uri: u, name: decodeURIComponent(u).split('/').pop(), size: __fs[u].length, m: 1733300000000, here: true })) });
      N.writeLrc = o => { __w.push(o); if (window.__fail) return Promise.reject(new Error(window.__fail)); if (!o.fresh && o.lrc && __fs[o.lrc] == null) return Promise.reject(new Error('lrc-missing'));
        const u = o.fresh || !o.lrc ? dir(o.uri) + encodeURIComponent(base(o.uri) + '.lrc') : o.lrc; __fs[u] = o.text; return Promise.resolve({ lrc: u, name: decodeURIComponent(u).split('/').pop() }); };
      N.deleteLrc = o => { __d.push(o.lrc); const g = __fs[o.lrc] == null; delete __fs[o.lrc]; return Promise.resolve(g ? { gone: true } : {}); };
      N.writeTags = o => { __t.push(o); if ('lyrics' in o) { if (o.lyrics) __emb[o.uri] = o.lyrics; else delete __emb[o.uri]; } return Promise.resolve({ moved: false, inPlace: true }); };
      N.pickLrc = () => { __fs[PICK] = '[00:01.00]custom words'; return Promise.resolve({ uri: PICK, name: 'custom.lrc', text: '[00:01.00]custom words', write: true }); };
      return 1; }""", [U1, OLD, S2, EMB, PICK])
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(500)
    p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
    def choose_lrc():   # v382: "Choose a specific LRC file…" sits behind More…
        if not p.locator('[data-act=lyt-lrcchoose]').is_visible(): p.tap('[data-act=lyt-more]'); p.wait_for_timeout(300)
        p.tap('[data-act=lyt-lrcchoose]')
    def editor(title):
        notices(); p.evaluate(f"[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes({title!r})).querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('[data-act=tm-lytime]'); p.tap('[data-act=tm-lytime]'); p.wait_for_selector('.lyedtop'); p.wait_for_timeout(500); notices()
    def popup_off():   # the app's timed welcome / notice popup (OK) can come up over the editor: close it first
        for _ in range(3):
            ok = p.locator('button:visible', has_text='OK')
            if ok.count() and p.evaluate("(()=>{const b=document.querySelector('[data-act=lyt-save]'); if(!b) return false; const r=b.getBoundingClientRect(), e=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2); return !(e && e.closest('[data-act=lyt-save]'))})()"): ok.first.click(); p.wait_for_timeout(400)
            else: break
    def change(words):
        popup_off()
        if p.locator('.lyedrow').count(): p.tap('.lyedrow[data-i="0"] .lyedtxt'); p.wait_for_selector('#lytshtext'); p.fill('#lytshtext', words); p.tap('[data-act=lyt-sh-ok]')
        else: p.fill('#lyedtext', words)
        p.wait_for_timeout(200)
    def back():
        p.evaluate("document.querySelector('#sheet [data-act=sheet-close]') && document.querySelector('#sheet [data-act=sheet-close]').click()"); p.wait_for_timeout(200)
        p.tap('[data-act=lyt-close]'); p.wait_for_timeout(300)
        if p.locator('#sheet [data-act=lyt-leave]').count(): p.tap('#sheet [data-act=lyt-leave]'); p.wait_for_timeout(300)
    rows = lambda: p.evaluate("[...document.querySelectorAll('#sheet .row')].map(r => r.dataset.act + '|' + r.querySelector('b').textContent)")
    save_list = lambda: (p.tap('[data-act=lyt-save]'), p.wait_for_selector('#sheet .row'), p.wait_for_timeout(300))
    nothing_in_app = lambda: not p.evaluate("localStorage.getItem('lf.mylyrics') || localStorage.getItem('lf.tagedits')")

    ed_text = lambda: p.evaluate("document.querySelector('.lyedrow') ? [...document.querySelectorAll('.lyedrow')].map(e => e.innerText).join(' ') : document.querySelector('#lyedtext').value")
    def save():
        popup_off()
        n = len(p.evaluate("__w")) + len(p.evaluate("__t")); p.tap('[data-act=lyt-save]'); p.wait_for_timeout(800)
        return not p.evaluate("!!document.querySelector('#sheet .sheetbox')")   # v379: ✓ never opens a list
    undo = lambda: (p.evaluate("document.querySelector('#toast .toastundo') && document.querySelector('#toast .toastundo').click()"), p.wait_for_timeout(800))

    # 1) the editor shows BOTH places, read fresh; ✓ overwrites the .lrc in use; "Choose LRC file…" picks one of several
    p.evaluate(f"(() => {{ __fs[{U1b!r}] = '[00:01.00]copy one'; return 1; }})()")
    editor('One')
    pl = p.evaluate("[...document.querySelectorAll('.lyedplace')].map(b => b.innerText.replace(/\\n/g, ' | '))")
    check(len(pl) == 2 and pl[0].startswith('LRC file | one.lrc') and pl[1].startswith('Embedded lyrics | No lyrics embedded in one.flac'), f'the editor shows both places and what each holds now ({pl})')
    check(set(p.evaluate("__q")) >= {'lrc', 'embedded'}, 'both were read from the phone when the editor opened')
    ban = p.inner_text('.lyedfile'); check('✓ overwrites one.lrc' in ban and '2 LRC files belong to this song' in ban and 'Save options' not in ban, f'the banner says ✓ overwrites one.lrc (one way to save, no list) ({ban[-120:]!r})')
    p.screenshot(path=str(OUT / '1-lrc-editor.png'))
    change('EDIT A'); check(save() and 'EDIT A' in p.evaluate(f"__fs[{U1!r}]") and not p.evaluate("__w")[-1].get('fresh'), '✓ writes straight into one.lrc (no list)')
    undo(); check(p.evaluate(f"__fs[{U1!r}]") == OLD, 'Undo puts the old text back into one.lrc')
    choose_lrc(); p.wait_for_selector('#sheet [data-act=lrcc-use]'); p.wait_for_timeout(400)
    r = rows(); check(r[:2] == ['lrcc-use|✓ one.lrc', 'lrcc-use|one (1).lrc'] and 'lrcc-pick|Choose from the Files app…' in r and not any(x.startswith('lrcc-new') for x in r), f'Choose LRC file…: the files that belong to the song (the one in use ticked), the Files app; no "make new" while one.lrc exists ({r})')
    p.screenshot(path=str(OUT / '2-choose-lrc.png'))
    p.tap('#sheet [data-act=lrcc-use][data-i="1"]'); p.wait_for_timeout(700)
    check('copy one' in ed_text() and '✓ overwrites one (1).lrc' in p.inner_text('.lyedfile') and any(x['uri'] == U1b for x in p.evaluate("Object.values(JSON.parse(localStorage.getItem('lf.lrcpin') || '{}'))")), 'tapping one (1).lrc loads it, ✓ now overwrites it, and the app remembers the choice')
    change('EDIT B'); save(); check('EDIT B' in p.evaluate(f"__fs[{U1b!r}]") and p.evaluate(f"__fs[{U1!r}]") == OLD, '✓ writes one (1).lrc; one.lrc is untouched')
    choose_lrc(); p.wait_for_selector('#sheet [data-act=lrcc-auto]'); p.tap('#sheet [data-act=lrcc-auto]'); p.wait_for_timeout(900)
    check(p.evaluate("Object.keys(JSON.parse(localStorage.getItem('lf.lrcpin') || '{}')).length") == 0 and '✓ overwrites one.lrc' in p.inner_text('.lyedfile'), 'Let the app choose: back to one.lrc')
    back(); p.evaluate(f"(() => {{ delete __fs[{U1b!r}]; return 1; }})()")

    # 2) the owner's case: one.lrc deleted in the Files app while the library still remembers it: ✓ makes a new one named exactly like the song
    p.evaluate(f"(() => {{ delete __fs[{U1!r}]; return 1; }})()"); p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(400)
    editor('One')
    ban = p.inner_text('.lyedfile'); check('one.lrc is no longer on your phone' in ban and '✓ makes a new LRC file: one.lrc' in ban, f'the editor says the .lrc is gone and that ✓ makes a new one.lrc ({ban[-150:]!r})')
    p.screenshot(path=str(OUT / '3-lrc-deleted.png'))
    change('NEW after delete'); save()
    w = p.evaluate("__w")[-1]; check(w.get('fresh') and 'NEW after delete' in (p.evaluate(f"__fs[{U1!r}]") or '') and 'A new LRC file was made next to the song: one.lrc' in p.inner_text('#toast'), 'a new one.lrc was made (same name as the song)')
    undo(); check(p.evaluate(f"__fs[{U1!r}] == null") and U1 in p.evaluate("__d"), 'Undo of a brand-new file deletes it again')
    back()

    # 3) deleted between opening and saving: a new one instead of an error; a failed write keeps the text, nothing in the app
    p.evaluate(f"(() => {{ __fs[{U1!r}] = {OLD!r}; return 1; }})()"); p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(400)
    editor('One'); change('RACE'); p.evaluate(f"(() => {{ delete __fs[{U1!r}]; return 1; }})()"); n0 = len(p.evaluate("__w")); save()
    w = p.evaluate("__w"); check(len(w) == n0 + 2 and not w[-2].get('fresh') and w[-1].get('fresh') and 'RACE' in p.evaluate(f"__fs[{U1!r}]") and 'was gone, so a new LRC file was made' in p.inner_text('#toast'), 'overwrite refused (file gone): a new file was made, and the message says why')
    change('WILL FAIL'); p.evaluate("window.__fail = 'boom'"); save(); p.evaluate("window.__fail = ''")
    check('Not saved: boom' in p.inner_text('#toast') and nothing_in_app() and 'WILL FAIL' in ed_text(), 'a failed write: "Not saved", the text is still in the editor, nothing in the app')
    back()

    # 4) the lyrics INSIDE the music file: ✓ overwrites them; Remove; none: type and ✓ writes them in
    editor('Two')
    check(p.evaluate("document.querySelector('.lyedplace.sel').dataset.pl") == 'embed' and '✓ overwrites the lyrics inside two.flac' in p.inner_text('.lyedfile'), 'a song with embedded lyrics opens them; ✓ overwrites them')
    p.screenshot(path=str(OUT / '4-embedded-editor.png'))
    change('TWO NEW'); save(); t = p.evaluate("__t")[-1]
    check(t['uri'] == S2 and 'TWO NEW' in t['lyrics'] and nothing_in_app() and 'were overwritten' in p.inner_text('#toast'), '✓ writes INTO two.flac, nothing in the app')
    p.tap('[data-act=lyt-fdel]'); p.wait_for_selector('#sheet [data-act=lyt-fdel-ok]'); p.wait_for_timeout(500); p.screenshot(path=str(OUT / '5-remove-embedded.png'))
    p.tap('#sheet [data-act=lyt-fdel-ok]'); p.wait_for_timeout(1000)
    t = p.evaluate("__t")[-1]; ban = p.inner_text('.lyedfile')
    check(t['lyrics'] == '' and p.evaluate(f"__emb[{S2!r}] == null") and 'No lyrics embedded in this file yet' in ban and '✓ writes the lyrics inside two.flac' in ban, f'Remove: the file has no lyrics; the editor says so and that ✓ writes them in ({ban[-110:]!r})')
    p.screenshot(path=str(OUT / '6-no-embedded.png'))
    change('TYPED IN'); save(); t = p.evaluate("__t")[-1]
    check('TYPED IN' in t['lyrics'] and 'were written inside two.flac' in p.inner_text('#toast'), 'typed into an empty song: ✓ writes them inside the music file')
    change('TYPED AGAIN'); save(); check('TYPED AGAIN' in p.evaluate(f"__emb[{S2!r}]") and 'were overwritten' in p.inner_text('#toast'), 'the next ✓ overwrites them')
    # the .lrc place of the same song: none yet, ✓ makes two.lrc
    p.tap('[data-act=lyt-place][data-pl=lrc]'); p.wait_for_timeout(400)
    check('✓ makes a new LRC file: two.lrc' in p.inner_text('.lyedfile'), 'tap "LRC file": no .lrc yet, ✓ makes two.lrc')
    change('TWO LRC'); save(); check('TWO LRC' in (p.evaluate(f"__fs[{A + 'two.lrc'!r}]") or ''), 'two.lrc was made, named exactly like the song')
    back()

    # 5) delete the .lrc file itself
    editor('One')
    p.tap('[data-act=lyt-fdel]'); p.wait_for_selector('#sheet [data-act=lyt-fdel-ok]'); p.tap('#sheet [data-act=lyt-fdel-ok]'); p.wait_for_timeout(900)
    check(p.evaluate(f"__fs[{U1!r}] == null") and 'No .lrc file' in p.inner_text('.lyedplace[data-pl=lrc]'), 'Delete this .lrc file: deleted on the phone, the editor shows no .lrc')
    # choose any .lrc from the Files app (remembered), ✓ saves into it
    choose_lrc(); p.wait_for_selector('#sheet [data-act=lrcc-pick]')
    check(p.locator('#sheet [data-act=lrcc-new]').count() == 1, 'no one.lrc any more: the chooser offers "Make a new LRC file"')
    p.tap('#sheet [data-act=lrcc-pick]'); p.wait_for_timeout(800)
    check('custom words' in ed_text() and '✓ overwrites custom.lrc' in p.inner_text('.lyedfile'), 'the file chosen in the Files app is loaded; ✓ overwrites it')
    change('custom edited'); save(); check('custom edited' in p.evaluate(f"__fs[{PICK!r}]"), 'saved into the chosen file')
    back()

    # 6) ⋯ > Lyrics: only LRC file and Embedded lyrics (v382: no Automatic); "Choose a specific LRC file…" behind More options
    p.evaluate(f"(() => {{ __fs[{U1!r}] = '[00:01.00]from the lrc'; __emb[{S1!r}] = '[00:01.00]from inside the flac'; const m = JSON.parse(localStorage.getItem('lf.lrcpin') || '{{}}'); localStorage.setItem('lf.lrcpin', '{{}}'); return 1; }})()")
    p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(400)
    def lysrc():
        notices(); p.evaluate("[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes('One')).querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('#sheet [data-act=lysrc]')
        p.tap('#sheet [data-act=lysrc]'); p.wait_for_selector('#sheet [data-act=lysrc-set][data-v=embedded]'); p.wait_for_timeout(500)
    lysrc(); sh = p.inner_text('#sheet')
    check('utomatic' not in sh and 'one.lrc' in sh and 'one.flac' in sh and not p.locator('#sheet [data-act=lysrc-lrc]').is_visible(), f'Lyrics: LRC file and Embedded lyrics only; "Choose a specific LRC file…" hidden until More options ({sh[:80]!r})')
    p.tap('#sheet [data-act=lysrc-set][data-v=lrc]'); p.wait_for_timeout(300); lysrc()
    p.tap('#sheet [data-act=lysrc-more]'); p.wait_for_timeout(300); check(p.locator('#sheet [data-act=lysrc-lrc]').is_visible(), 'More options shows "Choose a specific LRC file…"')
    p.screenshot(path=str(OUT / '7-lyrics-from.png'))
    p.tap('#sheet [data-act=lysrc-lrc]'); p.wait_for_selector('#sheet [data-act=lrcc-pick]'); p.wait_for_timeout(500)
    check(p.locator('#sheet [data-act=lrcc-use]').count() == 1 and not p.locator('#sheet [data-act=lrcc-new]').count(), 'it lists the .lrc files of this song (making a new one is in the editor)')
    p.evaluate("document.querySelector('#sheet [data-act=sheet-close]').click()"); p.wait_for_timeout(300)
    lysrc(); p.tap('#sheet [data-act=lysrc-set][data-v=embedded]'); p.wait_for_timeout(300)
    check(list(p.evaluate("JSON.parse(localStorage.getItem('lf.lysrc') || '{}')").values()) == ['embedded'], 'the choice is kept for this song')
    p.evaluate("[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes('One')).querySelector('[data-act=play]').click()"); p.wait_for_timeout(700)
    p.evaluate("(() => { const b = document.createElement('button'); b.dataset.act = 'open-np'; document.body.appendChild(b); b.click(); b.remove(); })()"); p.wait_for_timeout(700)
    notices(); p.evaluate("document.querySelector('#np [data-act=trackmenu]').click()"); p.wait_for_selector('#sheet [data-act=lysrc]'); p.wait_for_timeout(300)
    check(p.locator('#sheet [data-act=lysrc]').count() == 1, 'the player\'s ⋯ menu has "Choose lyrics from…" too')
    p.evaluate("document.querySelector('#sheet [data-act=sheet-close]') ? document.querySelector('#sheet [data-act=sheet-close]').click() : document.querySelector('#sheet').click()"); p.wait_for_timeout(300)
    p.evaluate("(() => { const s = document.querySelector('#sheet'); if (s && s.firstElementChild) s.innerHTML = ''; })()")
    notices(); p.evaluate("document.querySelector('#np [data-act=lyrics]').click()"); p.wait_for_timeout(1300)
    body = p.evaluate("document.querySelector('#lyrbody') && document.querySelector('#lyrbody').innerText") or ''
    check('from inside the flac' in body, f'the lyrics screen shows the lyrics inside the music file ({body[:40]!r})')
    check(nothing_in_app(), 'nothing was ever saved in the app (no lf.mylyrics, no lf.tagedits)')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
