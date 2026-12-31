"""v382: Chromium check of the owner's lyrics choice:
- ⋯ > Lyrics: only TWO big choices, "LRC file" and "Embedded lyrics" (no Automatic); nothing marked until you choose; "Choose a specific LRC file…" only after "More options".
- Nothing chosen: the lyrics screen shows whatever the song has. Chosen: that place ALONE, remembered per song; empty or missing = "No lyrics" (never the other one).
- Choosing a specific .lrc (More options, its ONLY item) also chooses LRC file. The choice survives closing and reopening the app. Editing is ⋯ > Edit lyrics… (both places).
- Editor: big "Delete this LRC file" / "Remove lyrics from the music file" buttons (full width, icon, what happens); "Choose a specific LRC file…" behind "More…".
- An EMPTY .lrc file and EMPTY lyrics inside the music file can be saved (✓), and a song chosen to use them says No lyrics.
Screenshots in the test output folder (lyrchoice/).
Run: python3 tests/lyrics-choice-v382-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'lyrchoice'; OUT.mkdir(parents=True, exist_ok=True)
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
A = 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2F'
S1, S2 = A + 'one.flac', A + 'two.flac'
U1, U1b = A + 'one.lrc', A + 'one%20(1).lrc'
PICK = 'content://com.android.externalstorage.documents/document/primary%3ADownload%2Fcustom.lrc'
OLD = "[ti:One]\n[00:01.00]old first line\n[00:05.00]old second line"
EMB = "[00:01.00]two embedded first\n[00:04.00]two embedded second"
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport=PORT, has_touch=True, is_mobile=True, device_scale_factor=2).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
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
    S3 = S2.replace('two', 'three')
    raw = [{'uri': S1, 'title': 'One', 'album': 'Alb', 'artist': 'X', 'dur': 100, 'lrc': U1, 'lyric': OLD},
           {'uri': S2, 'title': 'Two', 'album': 'Alb', 'artist': 'X', 'dur': 100, 'lyric': EMB}]
    def setup():   # the library + a fake phone (.lrc files, lyrics inside the files); used again after the app is reopened
        p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
        p.evaluate("""([U1, OLD, S2, EMB, PICK]) => { window.__fs = { [U1]: OLD }; window.__emb = { [S2]: EMB }; window.__w = []; window.__t = []; const N = __lf.Native;
          const base = u => decodeURIComponent(u).split('/').pop().replace(/\\.[^.]+$/, ''), dir = u => u.slice(0, u.lastIndexOf('%2F') + 3);
          N.getLyrics = (t, only) => { const l = t && t.lrc && __fs[t.lrc] != null ? { text: __fs[t.lrc], from: 'lrc', lrc: t.lrc } : null, e = t && __emb[t.uri] != null ? { text: __emb[t.uri], from: 'embedded' } : null;
            const real = x => x && x.text.trim() ? x : null;
            return Promise.resolve(only === 'lrc' ? (l ? { ...l, from: l.text.trim() ? 'lrc' : '' } : { text: '', from: '' }) : only === 'embedded' ? (e ? { ...e, from: e.text.trim() ? 'embedded' : '' } : { text: '', from: '' }) : real(l) || real(e) || { text: '', from: '' }); };
          N.lrcFiles = o => Promise.resolve({ exists: !!(o.lrc && __fs[o.lrc] != null), song: true, files: Object.keys(__fs).filter(u => u.startsWith(dir(o.uri)) && base(u).toLowerCase().startsWith(base(o.uri).toLowerCase())).map(u => ({ uri: u, name: decodeURIComponent(u).split('/').pop(), size: __fs[u].length, m: 1733300000000, here: true })) });
          N.writeLrc = o => { __w.push(o); const u = o.fresh || !o.lrc ? dir(o.uri) + encodeURIComponent(base(o.uri) + '.lrc') : o.lrc; __fs[u] = o.text; return Promise.resolve({ lrc: u, name: decodeURIComponent(u).split('/').pop() }); };
          N.deleteLrc = o => { delete __fs[o.lrc]; return Promise.resolve({}); };
          N.writeTags = o => { __t.push(o); if ('lyrics' in o) { if (o.lyrics || o.emptyLyrics) __emb[o.uri] = o.lyrics; else delete __emb[o.uri]; } return Promise.resolve({ moved: false, inPlace: true }); };
          N.pickLrc = () => { __fs[PICK] = '[00:01.00]custom words'; return Promise.resolve({ uri: PICK, name: 'custom.lrc', text: '[00:01.00]custom words', write: true }); };
          return 1; }""", [U1, OLD, S2, EMB, PICK])
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(500)
        p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
    setup()
    def popup_off():   # the app's timed welcome / notice popup (OK) can come up at any moment: close it before a tap
        for _ in range(3):
            ok = p.locator('button:visible', has_text='OK')
            if ok.count() and p.evaluate("!!document.querySelector('.pbody') || !!document.querySelector('#sheet .notifcard')"): ok.first.click(); p.wait_for_timeout(400)
            else: break
    def menu(title):
        notices(); popup_off(); p.evaluate("document.querySelector('#sheet [data-act=sheet-close]') && document.querySelector('#sheet [data-act=sheet-close]').click()"); p.wait_for_timeout(200)
        p.evaluate(f"[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes({title!r})).querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector('#sheet [data-act=lysrc]')
    def lysrc(title):
        menu(title); p.tap('#sheet [data-act=lysrc]'); p.wait_for_selector('#sheet .lysrcopt[data-v=embedded]'); p.wait_for_timeout(300)
    def lyrics_of(title):   # play the song, open its lyrics screen, return what it shows
        p.evaluate(f"(async () => {{ const d = await import('/src/data.js'); const i = d.tracks.findIndex(t => t.title === {title!r}); await __lf.Native.play(d.tracks, i); }})()"); p.wait_for_timeout(400)
        p.evaluate("document.querySelector('#lyr.open [data-act=lyr-close], #lyr.open [data-act=lyrics]') && document.querySelector('#lyr.open [data-act=lyr-close], #lyr.open [data-act=lyrics]').click()"); p.wait_for_timeout(200)
        p.evaluate("__lf.openNP()"); p.wait_for_selector('#np [data-act=lyrics]'); p.evaluate("document.querySelector('#np [data-act=lyrics]').click()"); p.wait_for_timeout(900)
        txt = p.evaluate("(document.querySelector('#lyrbody') || {}).innerText || ''")
        p.evaluate("document.querySelector('#np [data-act=lyrics]') && document.querySelector('#np [data-act=lyrics]').click()"); p.wait_for_timeout(300)
        p.evaluate("document.querySelector('#np').classList.remove('open')"); p.wait_for_timeout(300)
        return txt
    # ---------- the Lyrics sheet ----------
    t = lyrics_of('One'); check('old first line' in t, f'nothing chosen: One shows what it has (its .lrc) {t[:40]!r}')
    t = lyrics_of('Two'); check('two embedded first' in t, f'nothing chosen: Two shows what it has (embedded) {t[:40]!r}')
    menu('One'); lab = {k: p.inner_text(f'#sheet [data-act={k}]').strip() for k in ('tm-lytime', 'lysrc')}
    check(lab == {'tm-lytime': 'Edit lyrics…', 'lysrc': 'Choose lyrics from…'}, f'the ⋯ menu has two separate items: Edit lyrics… and Choose lyrics from… {lab}')
    p.evaluate("document.querySelector('#sheet [data-act=lysrc]').scrollIntoView({block:'center'})"); p.wait_for_timeout(200); p.screenshot(path=str(OUT / '0_menu_edit_and_choose.png'))
    lysrc('One'); sh = p.inner_text('#sheet')
    check(p.locator('#sheet .lysrcopt').count() == 2 and 'LRC file' in sh and 'Embedded lyrics' in sh and 'utomatic' not in sh and sh.startswith('Choose lyrics from'), f'only two choices, LRC file and Embedded lyrics, no Automatic: {sh[:160]!r}')
    check(p.locator('#sheet .lysrcopt.on').count() == 0, 'nothing chosen yet: neither is marked')
    check(not p.locator('#sheet [data-act=lysrc-lrc]').is_visible(), '"Choose a specific LRC file…" is hidden until More options')
    h = p.evaluate("Math.round(document.querySelector('#sheet .lysrcopt').getBoundingClientRect().height)"); check(h >= 64, f'the two choices are big buttons ({h} px tall)')
    p.screenshot(path=str(OUT / '1_lyrics_sheet_two_choices.png'))
    p.tap('#sheet [data-act=lysrc-more]'); p.wait_for_timeout(300)
    check(p.locator('#sheet [data-act=lysrc-lrc]').is_visible(), 'More options shows "Choose a specific LRC file…"')
    check(p.evaluate("document.querySelectorAll('#lysrcdeep [data-act]').length") == 1 and 'Edit' not in p.inner_text('#sheet'), 'More options holds only "Choose a specific LRC file…"; no edit button in the form (editing is ⋯ > Edit lyrics…)')
    p.screenshot(path=str(OUT / '2_lyrics_more_options.png'))
    # ---------- choose Embedded for One (it has none): No lyrics, remembered ----------
    p.tap('#sheet .lysrcopt[data-v=embedded]'); p.wait_for_timeout(400)
    check(p.evaluate("JSON.parse(localStorage.getItem('lf.lysrc') || '{}')") and list(p.evaluate("JSON.parse(localStorage.getItem('lf.lysrc') || '{}')").values()) == ['embedded'], 'the choice is remembered for the song')
    t = lyrics_of('One'); check('No lyrics' in t and 'old first line' not in t, f'One chose Embedded (it has none): No lyrics, NOT its .lrc {t[:40]!r}')
    lysrc('One'); check(p.locator('#sheet .lysrcopt.on[data-v=embedded]').count() == 1 and p.inner_text('#sheet .lysrcopt.on .lysrcck') == '✓', 'the sheet marks Embedded lyrics ✓')
    p.screenshot(path=str(OUT / '3_embedded_chosen.png'))
    # v383 (owner: "remember it even after closing the app, until another option is chosen"): reopen the app
    p.reload(); p.wait_for_selector('.tabbar'); p.wait_for_timeout(900)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    setup()
    t = lyrics_of('One'); check('No lyrics' in t and 'old first line' not in t, f'after closing and reopening the app: One still uses Embedded lyrics (No lyrics, not its .lrc) {t[:40]!r}')
    lysrc('One'); check(p.locator('#sheet .lysrcopt.on[data-v=embedded]').count() == 1, 'after reopening: the sheet still marks Embedded lyrics ✓')
    p.screenshot(path=str(OUT / '3b_after_reopening_app.png'))
    p.tap('#sheet .lysrcopt[data-v=lrc]'); p.wait_for_timeout(300)
    t = lyrics_of('One'); check('old first line' in t, f'One chose LRC file: its .lrc {t[:40]!r}')
    # Two chooses LRC file (it has none): No lyrics
    lysrc('Two'); p.tap('#sheet .lysrcopt[data-v=lrc]'); p.wait_for_timeout(300)
    t = lyrics_of('Two'); check('No lyrics' in t and 'two embedded' not in t, f'Two chose LRC file (it has none): No lyrics, NOT its embedded lyrics {t[:40]!r}')
    # ---------- the editor: big Delete, More… hides the specific .lrc, empty saves ----------
    menu('One'); p.tap('#sheet [data-act=tm-lytime]'); p.wait_for_selector('.lyedtop'); p.wait_for_timeout(600); notices()
    pl_ = p.evaluate("[...document.querySelectorAll('.lyedplace')].map(e => e.querySelector('b').textContent)"); check(pl_ == ['LRC file', 'Embedded lyrics'], f'⋯ > Edit lyrics… shows both: {pl_}')
    d = p.locator('.lyedbigdel'); check(d.count() == 1 and 'Delete this LRC file' in d.inner_text(), 'the editor has a big "Delete this LRC file" button')
    bb = p.evaluate("(()=>{const r=document.querySelector('.lyedbigdel').getBoundingClientRect(), f=document.querySelector('.lyedfile').getBoundingClientRect(); return [Math.round(r.height), Math.round(r.width), Math.round(f.width)]})()")
    check(bb[0] >= 56 and bb[1] >= bb[2] - 40, f'the Delete button is big: {bb[0]} px tall, full width ({bb[1]} of {bb[2]} px)')
    check(not p.locator('[data-act=lyt-lrcchoose]').is_visible() and p.locator('[data-act=lyt-more]').count() == 1, '"Choose a specific LRC file…" is behind More…')
    p.evaluate("document.querySelector('.lyedfile').scrollIntoView({block:'center'})"); p.wait_for_timeout(200)
    p.screenshot(path=str(OUT / '4_editor_lrc_delete_button.png'))
    p.tap('[data-act=lyt-more]'); p.wait_for_timeout(300); check(p.locator('[data-act=lyt-lrcchoose]').is_visible(), 'More… shows "Choose a specific LRC file…"')
    p.evaluate("document.querySelector('.lyedfile').scrollIntoView({block:'center'})"); p.wait_for_timeout(200); p.screenshot(path=str(OUT / '5_editor_more.png'))
    # save an EMPTY .lrc
    p.evaluate("(()=>{ const t = document.getElementById('lyedtext'); if (t) { t.value = ''; t.dispatchEvent(new Event('input', {bubbles:true})); } })()")
    p.evaluate("document.querySelector('[data-act=lyt-mode][data-m=simple]') && document.querySelector('[data-act=lyt-mode][data-m=simple]').click()"); p.wait_for_timeout(300)
    p.evaluate("(()=>{ const t = document.getElementById('lyedtext'); if (t) { t.value = ''; t.dispatchEvent(new Event('input', {bubbles:true})); } })()"); p.wait_for_timeout(200)
    popup_off(); p.tap('[data-act=lyt-save]'); p.wait_for_timeout(700)
    w = p.evaluate("window.__w.slice(-1)[0] || null"); fs = p.evaluate(f"window.__fs[{U1!r}]")
    check(w is not None and w.get('text') == '' and fs == '', f'✓ saves an EMPTY .lrc file (written: {w and repr(w.get("text"))}, file now {fs!r})')
    toast_ = p.evaluate("[...document.querySelectorAll('.toast, #toast, [class*=toast]')].map(e => e.innerText).join(' | ')"); check('empty' in toast_.lower(), f'the message says it was saved empty: {toast_[:120]!r}')
    # the Embedded lyrics place: big Remove button, save EMPTY lyrics inside the file
    p.tap('[data-act=lyt-place][data-pl=embed]'); p.wait_for_timeout(500)
    p.evaluate("(()=>{ const t = document.getElementById('lyedtext'); if (t) { t.value = '[00:01.00]words inside'; t.dispatchEvent(new Event('input', {bubbles:true})); } })()"); p.wait_for_timeout(200)
    popup_off(); p.tap('[data-act=lyt-save]'); p.wait_for_timeout(700)
    rm = p.locator('.lyedbigdel'); check(rm.count() == 1 and 'Remove lyrics from the music file' in rm.inner_text(), 'Embedded lyrics: a big "Remove lyrics from the music file" button')
    p.evaluate("document.querySelector('.lyedfile').scrollIntoView({block:'center'})"); p.wait_for_timeout(5600); p.screenshot(path=str(OUT / '6_editor_embedded_remove_button.png'))
    p.evaluate("(()=>{ const t = document.getElementById('lyedtext'); if (t) { t.value = ''; t.dispatchEvent(new Event('input', {bubbles:true})); } })()"); p.wait_for_timeout(200)
    popup_off(); p.tap('[data-act=lyt-save]'); p.wait_for_timeout(700)
    tw = p.evaluate("window.__t.slice(-1)[0] || null")
    check(tw is not None and tw.get('lyrics') == '' and tw.get('emptyLyrics') is True, f'✓ saves EMPTY lyrics inside the music file (an empty lyrics tag, not a removal): {tw}')
    p.tap('[data-act=lyt-close]'); p.wait_for_timeout(400)
    if p.locator('#sheet [data-act=lyt-leave]').count(): p.tap('#sheet [data-act=lyt-leave]'); p.wait_for_timeout(300)
    lysrc('One'); p.tap('#sheet .lysrcopt[data-v=embedded]'); p.wait_for_timeout(300)
    t = lyrics_of('One'); check('No lyrics' in t, f'One chose Embedded lyrics, which are saved empty: No lyrics {t[:40]!r}')
    lysrc('One'); p.tap('#sheet .lysrcopt[data-v=lrc]'); p.wait_for_timeout(300)
    t = lyrics_of('One'); check('No lyrics' in t, f'One chose its LRC file, which is saved empty: No lyrics {t[:40]!r}')
    # ---------- a specific .lrc (More options > Choose a specific LRC file… > Files app) also chooses LRC file ----------
    lysrc('Two'); p.tap('#sheet [data-act=lysrc-more]'); p.wait_for_timeout(200); p.tap('#sheet [data-act=lysrc-lrc]'); p.wait_for_selector('#sheet [data-act=lrcc-pick]'); p.wait_for_timeout(300)
    sh = p.inner_text('#sheet'); check('utomatic' not in sh, 'the LRC file chooser never says Automatic')
    p.tap('#sheet [data-act=lrcc-pick]'); p.wait_for_timeout(500)
    src_ = p.evaluate("JSON.parse(localStorage.getItem('lf.lysrc') || '{}')"); check(sorted(src_.values()) == ['lrc', 'lrc'], f'choosing a specific .lrc also chooses LRC file for that song {src_}')
    t = lyrics_of('Two'); check('custom words' in t, f'Two shows the .lrc chosen in the Files app {t[:40]!r}')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAIL'); sys.exit(1 if fails else 0)
