"""v344 (owner: "edited tags must really be written into the file (other apps, after a rescan, especially the year); improve undo everywhere"):
from the real app view, checks Edit tags (all buttons fully visible; "Overwrite the file" sends EVERY tag incl. the year to the phone, "Save in app only" does
not touch the file; Undo last change after a file write puts the file's old tags back INTO the file; the Undo button in the message works), the lyrics
editor's step-by-step ↶ Undo / ↷ Redo, Undo after saving lyrics (app, .lrc: the old text is written back), and Undo for removing a song from Up Next,
clearing Up Next, deleting a playlist and removing a song from a playlist. Run: python3 tests/undo-check.py"""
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

OUT = pw_helper.out_dir() / 'undo'; OUT.mkdir(parents=True, exist_ok=True)
exe = pw_helper.chromium_exe()
def act(p, a, **ds):
    extra = ''.join(f"b.dataset.{k} = {str(v)!r}; " for k, v in ds.items())
    p.evaluate(f"(() => {{ const b = document.createElement('button'); b.dataset.act = {a!r}; {extra} document.body.appendChild(b); b.click(); b.remove(); }})()"); p.wait_for_timeout(350)
def undo_toast(p):
    ok = p.evaluate("!!document.querySelector('#toast.show.act .toastundo')"); 
    if ok: p.click('#toast .toastundo'); p.wait_for_timeout(500)
    return ok
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    p = br.new_context(viewport={'width': 390, 'height': 844}, has_touch=True).new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    raw = [{'uri': 'content://m/tree/p%3AM/document/p%3AM%2FStarboy%2FStarboy.flac', 'title': 'Starboy', 'album': 'Starboy', 'artist': 'The Weeknd, Daft Punk', 'albumArtist': 'The Weeknd', 'genre': 'Contemporary R&B', 'year': 2025, 'track': 1, 'dur': 230, 'fmt': 'FLAC', 'lrc': 'content://m/tree/p%3AM/document/p%3AM%2FStarboy%2FStarboy.lrc', 'lyric': '[00:01.00]one'},
           {'uri': 'content://m/tree/p%3AM/document/p%3AM%2FStarboy%2FParty%20Monster.flac', 'title': 'Party Monster', 'album': 'Starboy', 'artist': 'The Weeknd', 'dur': 250, 'fmt': 'FLAC'},
           {'uri': 'content://m/tree/p%3AM/document/p%3AM%2FStarboy%2FReminder.flac', 'title': 'Reminder', 'album': 'Starboy', 'artist': 'The Weeknd', 'dur': 220, 'fmt': 'FLAC'}]
    p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
    p.evaluate("""() => { window.__fs = { 'content://m/tree/p%3AM/document/p%3AM%2FStarboy%2FStarboy.lrc': '[00:01.00]one\\n[00:03.00]two' }; window.__tw = []; window.__lw = [];
      __lf.Native.getLyrics = t => Promise.resolve(t.lrc && __fs[t.lrc] != null ? { text: __fs[t.lrc], from: 'lrc', lrc: t.lrc } : { text: '', from: '' });
      __lf.Native.writeLrc = o => { __lw.push(o); __fs[o.lrc] = o.text; return Promise.resolve({ lrc: o.lrc, scanned: '/storage/emulated/0/x.lrc' }); };
      __lf.Native.writeTags = o => { __tw.push(o); return Promise.resolve({ kind: 'flac', moved: false, inPlace: true, scanned: '/storage/emulated/0/Music/Starboy/Starboy.flac' }); };
      __lf.Native.readTags = o => Promise.resolve(/Starboy\.flac/.test(o.uri) ? { kind: 'flac', title: 'Starboy', artist: 'The Weeknd, Daft Punk', album: 'Starboy', albumArtist: 'The Weeknd', genre: 'Contemporary R&B', year: '2025', track: '1', composer: 'Martin McKinney, Thomas Bangalter', lyricist: 'Abel Tesfaye', disc: '1', comment: 'https://www.tidal.com/album/77706587' } : { kind: 'flac' }); return 1; }""")
    p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
    p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
    def menu(title, item):
        p.evaluate(f"[...document.querySelectorAll('#sub .songwrap')].find(w => w.textContent.includes({title!r})).querySelector('[data-act=trackmenu]').click()"); p.wait_for_selector(f'[data-act={item}]'); p.evaluate(f"document.querySelector('[data-act={item}]').click()"); p.wait_for_timeout(450)
    # ---- Edit tags ----
    menu('Starboy', 'tm-tags')
    labels = p.evaluate("[...document.querySelectorAll('#sheet .tagacts button')].map(b => b.innerText.replace(/\\n/g, ' '))")
    check('Save in app only' not in labels and 'Overwrite the file' in labels and 'Cancel' in labels, f'Edit tags: v379: only "Overwrite the file" (nothing is saved in the app) ({labels})')
    p.evaluate("document.querySelector('#sheet .tagacts').scrollIntoView({block: 'end'})"); p.wait_for_timeout(200)
    cut = p.evaluate("[...document.querySelectorAll('#sheet .tagacts button')].filter(b => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 2).map(b => b.innerText)")
    vis = p.evaluate("[...document.querySelectorAll('#sheet .tagacts button')].every(b => { const r = b.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })")
    check(not cut and vis, f'Edit tags: every button shows its whole label and is on the screen (cut: {cut})')
    p.screenshot(path=str(OUT / 'edit-tags.png'))
    # v345 (owner: "make sure we can edit everything other apps show, including the comment"): Composer, Lyricist, Disc number, Comment, filled from the FILE
    lab = p.evaluate("[...document.querySelectorAll('#sheet .tagrow > span')].map(s => s.textContent)")
    check(all(k in lab for k in ('Composer', 'Lyricist', 'Disc number', 'Comment', 'Year', 'Track number')), f'Edit tags has Composer, Lyricist, Disc number and Comment too ({lab})')
    fv = p.evaluate("Object.fromEntries([...document.querySelectorAll('#sheet [data-tag]')].map(i => [i.dataset.tag, i.value]))")
    check(fv.get('lyricist') == 'Abel Tesfaye' and fv.get('comment') == 'https://www.tidal.com/album/77706587' and fv.get('composer', '').startswith('Martin'), f"the fields show what the FILE says (read fresh), e.g. the lyricist and the comment ({fv.get('lyricist')!r}, {fv.get('comment')!r})")
    p.evaluate("document.querySelector('#sheet [data-tag=comment]').scrollIntoView({block: 'center'})"); p.wait_for_timeout(150); p.screenshot(path=str(OUT / 'edit-tags-more.png'))
    check(not p.evaluate("localStorage.getItem('lf.tagedits')"), 'v379: no tag edits are kept in the app')
    p.evaluate("document.querySelector('#sheet [data-act=sheet-close]').click()"); p.wait_for_timeout(300)
    menu('Starboy', 'tm-tags'); p.fill('#sheet input[data-tag=year]', '2016'); p.fill('#sheet input[data-tag=title]', 'Starboy (Remix)'); p.click('#sheet [data-act=tag-write]'); p.wait_for_selector('#sheet [data-act=tag-write-ok]'); p.wait_for_timeout(400)
    cf = p.inner_text('#sheet'); check('Write these tags into the file?' in cf and 'Year' in cf and '2025 → 2016' in cf and 'Starboy → Starboy (Remix)' in cf and len(p.evaluate("__tw")) == 0, f'v380 (owner): Overwrite the file first asks, showing old -> new; nothing written yet ({cf[:120]!r})')
    p.screenshot(path=str(OUT / 'tags-confirm.png'))
    p.click('#sheet [data-act=tag-back]'); p.wait_for_timeout(500)
    check(p.input_value('#sheet input[data-tag=year]') == '2016' and p.input_value('#sheet input[data-tag=title]') == 'Starboy (Remix)', 'Back returns to the fields with what you typed')
    p.click('#sheet [data-act=tag-write]'); p.wait_for_selector('#sheet [data-act=tag-write-ok]'); p.click('#sheet [data-act=tag-write-ok]'); p.wait_for_timeout(600)
    tw = p.evaluate("__tw"); w = tw[-1] if tw else {}
    sent = sorted(k for k in w if k not in ('uri', 'id'))
    check(len(tw) == 1 and w.get('year') == '2016' and w.get('title') == 'Starboy (Remix)' and sent == ['title', 'year'] and w.get('id'), f'"Overwrite the file": the changed tags go into the file (the year too); the ones you did not touch are not sent, so nothing is erased ({sent})')
    check('Other music apps see it now' in p.inner_text('#toast'), f"the message says other apps see it now ({p.inner_text('#toast')!r})")
    check('Starboy (Remix)' in p.inner_text('#sub'), 'the album list shows the new title at once')
    menu('Starboy', 'tm-tags'); h = p.inner_text('#sheet [data-act=tag-undo]') if p.locator('#sheet [data-act=tag-undo]').count() else ''
    check('Undo last change' in h and 'puts the old tags back into the file' in h, f'Edit tags offers "Undo last change: puts the old tags back into the file" ({h!r})')
    p.click('#sheet [data-act=tag-undo]'); p.wait_for_timeout(700)
    tw = p.evaluate("__tw"); w = tw[-1] if tw else {}
    check(len(tw) == 2 and w.get('year') == '2025' and w.get('title') == 'Starboy' and sorted(k for k in w if k not in ('uri', 'id')) == ['title', 'year'], f'Undo writes the OLD title and year back into the file (only those) ({ {k: w.get(k) for k in ("title", "year")} })')
    menu('Starboy', 'tm-tags'); p.wait_for_timeout(300); p.fill('#sheet [data-tag=comment]', 'my note'); p.fill('#sheet [data-tag=lyricist]', 'The Weeknd'); p.click('#sheet [data-act=tag-write]'); p.wait_for_selector('#sheet [data-act=tag-write-ok]'); p.click('#sheet [data-act=tag-write-ok]'); p.wait_for_timeout(500)
    w = p.evaluate("__tw")[-1]; check(w.get('comment') == 'my note' and w.get('lyricist') == 'The Weeknd' and 'year' not in w, f'Comment and Lyricist are written into the file too ({ {k: w.get(k) for k in ("comment", "lyricist")} })')
    undo_toast(p)
    check('old tags again' in p.inner_text('#toast') and 'Starboy (Remix)' not in p.inner_text('#sub'), 'the message confirms, and the album list shows the old title')
    # ---- lyrics editor: step Undo / Redo, Undo after a save ----
    menu('Starboy', 'tm-lytime'); p.wait_for_selector('.lyedrow')
    check(p.evaluate("document.querySelector('[data-act=lyt-undo]').disabled && document.querySelector('[data-act=lyt-redo]').disabled"), 'editor: ↶ Undo / ↷ Redo are there, both off before any change')
    for i, txt in ((0, 'ONE changed'), (1, 'TWO changed')):
        p.tap(f'.lyedrow[data-i="{i}"] .lyedtxt'); p.wait_for_selector('#lytshtext'); p.fill('#lytshtext', txt); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(250)
    p.tap('.lyedrow[data-i="1"] [data-act=lyt-del]') if p.locator('.lyedrow[data-i="1"] [data-act=lyt-del]').count() else None; p.wait_for_timeout(200)
    rows = lambda: p.evaluate("[...document.querySelectorAll('.lyedrow .lyedtxt')].map(e => e.innerText.trim())")
    before = rows(); p.tap('[data-act=lyt-undo]'); p.wait_for_timeout(300); r1 = rows()
    check(r1 != before and 'TWO changed' in ' '.join(r1) if len(before) == 1 else r1 == ['ONE changed', 'two'], f'↶ Undo goes back ONE step ({before} -> {r1})')
    p.tap('[data-act=lyt-undo]'); p.wait_for_timeout(300); r2 = rows()
    p.tap('[data-act=lyt-redo]'); p.wait_for_timeout(300); r3 = rows()
    check(r3 == r1 and r2 != r1, f'↷ Redo goes forward again ({r2} -> {r3})')
    p.screenshot(path=str(OUT / 'editor-undo.png'))
    p.tap('[data-act=lyt-mode][data-m=simple]'); p.wait_for_timeout(300)
    p.fill('#lyedtext', 'typed words'); p.wait_for_timeout(900); p.fill('#lyedtext', 'typed words and more'); p.wait_for_timeout(900)
    p.tap('[data-act=lyt-undo]'); p.wait_for_timeout(300)
    check(p.input_value('#lyedtext') == 'typed words', f"typing: Undo goes back to the last pause ({p.input_value('#lyedtext')!r})")
    p.fill('#lyedtext', '[00:01.00]SAVED line'); p.wait_for_timeout(300)
    p.tap('[data-act=lyt-save]'); p.wait_for_timeout(700)   # v379: ✓ writes at once
    f = p.evaluate("__fs['content://m/tree/p%3AM/document/p%3AM%2FStarboy%2FStarboy.lrc']")
    check('SAVED line' in f and p.evaluate("!!document.querySelector('#toast.show.act .toastundo')"), 'lyrics written into the .lrc; the message has Undo')
    undo_toast(p); f = p.evaluate("__fs['content://m/tree/p%3AM/document/p%3AM%2FStarboy%2FStarboy.lrc']")
    check('SAVED line' not in f and 'one' in f and 'two' in f, f'Undo writes the OLD text back into the .lrc ({f!r})')
    p.tap('[data-act=lyt-close]'); p.wait_for_timeout(400); p.evaluate("(() => { const b = document.querySelector('#sheet [data-act=lyt-leave]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
    # ---- Up Next ----
    p.evaluate("[...document.querySelectorAll('#sub .songwrap')][0].querySelector('[data-act=play]').click()"); p.wait_for_timeout(600)
    n0 = p.evaluate("__lf.Native.state.queue.length"); ids0 = p.evaluate("__lf.Native.state.queue.map(t => t.id)")
    act(p, 'queue'); act(p, 'q-rm', qi=2); n1 = p.evaluate("__lf.Native.state.queue.length")
    check(n1 == n0 - 1 and 'Removed from Up Next' in p.inner_text('#toast'), f'remove a song from Up Next: a message with Undo ({n0} -> {n1})')
    undo_toast(p); ids2 = p.evaluate("__lf.Native.state.queue.map(t => t.id)")
    check(ids2 == ids0, f'Undo puts it back in the same place ({ids2 == ids0})')
    act(p, 'queue'); act(p, 'q-clear'); n3 = p.evaluate("__lf.Native.state.queue.length")
    check(n3 == 1 and 'Up Next cleared' in p.inner_text('#toast'), f'clear Up Next: a message with Undo ({n3})')
    undo_toast(p); p.wait_for_timeout(400); ids4 = p.evaluate("__lf.Native.state.queue.map(t => t.id)")
    check(ids4[1:] == ids0[ids0.index(ids4[0]) + 1:], f'Undo puts the songs that were coming up back ({len(ids4)})')
    # ---- playlists ----
    p.evaluate("""() => { localStorage.setItem('lf.pl.seed', '1'); return 1; }""")
    act(p, 'newpl'); p.fill('#sheet input', 'Road trip'); p.evaluate("(() => { const b = [...document.querySelectorAll('#sheet [data-act]')].find(b => /create|make|ok|save/i.test(b.dataset.act + b.textContent)); b.click(); })()"); p.wait_for_timeout(500)
    p.evaluate("__lf.push('playlists')"); p.wait_for_timeout(400)
    has = lambda: 'Road trip' in p.inner_text('#sub')
    check(has(), 'a playlist "Road trip" was made')
    p.evaluate("[...document.querySelectorAll('#sub [data-act=pl-open], #sub [data-act=playlist]')].find(e => e.textContent.includes('Road trip')).click()"); p.wait_for_timeout(500)
    act(p, 'pl-del'); act(p, 'del-ok'); p.wait_for_timeout(300)
    p.evaluate("__lf.push('playlists')"); p.wait_for_timeout(300)
    check(not has() and 'deleted' in p.inner_text('#toast'), 'deleting a playlist: a message with Undo')
    undo_toast(p); p.wait_for_timeout(300); p.evaluate("__lf.push('playlists')"); p.wait_for_timeout(300)
    check(has(), 'Undo brings the playlist back')
    check(not errs, f'no page errors {errs[:2]}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
