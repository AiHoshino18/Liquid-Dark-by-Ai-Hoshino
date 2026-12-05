"""v325 (owner): lyrics editor like the reference app (Simple / Synced, ⏱ per line, ▶ play from a line, player bar) keeps word timings and voice tags; Settings lights its own gear icon. Run: python3 tests/lyrics-editor-check.py"""
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'lyedit'; OUT.mkdir(parents=True, exist_ok=True)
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
LRC = "[ar:Kira Vale]\n[00:16.34]v1: <00:16.344>I'm <00:16.499>tryna <00:16.900>go\n[00:18.74]v1: <00:18.744>P1 <00:19.387>cleaner <00:19.756>than\n[00:21.35]v1: <00:21.352>Milli <00:21.695>point"
exe = pw_helper.chromium_exe()
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    ctx = br.new_context(viewport=PORT, has_touch=True, is_mobile=True, device_scale_factor=2, record_video_dir=str(OUT / 'video'), record_video_size=PORT); ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
    p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(600)
    for _ in range(3):
        b = p.locator('button:visible', has_text='OK')
        if b.count(): b.first.click(); p.wait_for_timeout(300)
        else: break
    # Settings lights its own gear icon
    p.evaluate("document.querySelector('[data-act=settings]') && document.querySelector('[data-act=settings]').click()"); p.wait_for_timeout(700)
    lit = p.evaluate("(() => { const t = [...document.querySelectorAll('#tabs > .tab')]; const on = t.filter(x => x.getAttribute('aria-current')); return [t.length, on.map(x => x.dataset.tab).join(',')]; })()")
    check(lit[0] == 5 and lit[1] == 'settings', f'Settings opened from the gear: a gear icon is in the bar and lit ({lit})')
    order = p.evaluate("[...document.querySelectorAll('#tabs > .tab')].map(t => t.dataset.tab)"); check(order[-1] == 'settings', f'default place: far right ({order})')
    p.screenshot(path=str(OUT / 'settings-gear-lit.png'))
    p.evaluate("document.querySelector('#tabs > .tab').click()"); p.wait_for_timeout(700)
    check(p.evaluate("document.querySelectorAll('#tabs > .tab').length") == 4, 'leaving Settings takes the extra gear icon away again')
    p.evaluate("(() => { const s = JSON.parse(localStorage.getItem('lf.settings')); s.tabOrder = ['home', 'settings', 'albums', 'library', 'search']; localStorage.setItem('lf.settings', JSON.stringify(s)); })()"); p.reload(); p.wait_for_selector('.tabbar'); p.wait_for_timeout(600)
    p.evaluate("document.querySelector('[data-act=settings]').click()"); p.wait_for_timeout(600)
    order = p.evaluate("[...document.querySelectorAll('#tabs > .tab')].map(t => t.dataset.tab)"); check(order[1] == 'settings', f'a customised order puts the gear where you put it ({order})')
    p.evaluate("document.querySelector('#tabs > .tab').click()"); p.wait_for_timeout(600)
    # v379: no lyrics are kept in the app any more: a fake phone holds the song's .lrc file (__fs), read and written through the Native calls
    p.evaluate("""lrc => { window.__fs = { 'content://x/t10.lrc': lrc }; const N = __lf.Native;
      N.lrcFiles = o => Promise.resolve({ exists: !!(o.lrc && __fs[o.lrc] != null), song: true, files: [{ uri: 'content://x/t10.lrc', name: 'song.lrc', size: 100, m: 0, here: true }] });
      N.getLyrics = (t, only) => Promise.resolve(t && t.lrc && __fs[t.lrc] != null && only !== 'embedded' ? { text: __fs[t.lrc], from: 'lrc', lrc: t.lrc } : { text: '', from: '' });
      N.writeLrc = o => { const u = o.lrc || 'content://x/t10.lrc'; __fs[u] = o.text; return Promise.resolve({ lrc: u, name: 'song.lrc' }); }; return 1; }""", LRC)
    p.evaluate("__lf.demoPlay()"); p.wait_for_timeout(500)
    # opened from the lyrics screen's pencil, like the owner's other player
    p.evaluate("document.querySelector('#np [data-act=lyrics]').click()"); p.wait_for_selector('#lyr [data-act=lyh-more]'); p.tap('#lyr [data-act=lyh-more]'); p.wait_for_selector('#sheet [data-act=tm-lytime]'); p.tap('#sheet [data-act=tm-lytime]')
    p.wait_for_selector('.lyedrow'); p.wait_for_timeout(400)
    VIS = "(() => { const e = document.querySelector('.lyedrow .lyedtxt'); if (!e) return 'none'; const r = e.getBoundingClientRect(), h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return h && (h === e || e.contains(h)) ? 'on top' : (h ? (h.closest('#np') ? 'under Now Playing' : h.closest('#lyr') ? 'under the lyrics' : 'covered by ' + h.className) : 'off screen'); })()"
    check(p.evaluate(VIS) == 'on top', f'the editor is really on screen, not hidden under another layer ({p.evaluate(VIS)})')
    check(p.locator('.lyedrow').count() == 3 and 'sel' in p.get_attribute('[data-act=lyt-mode][data-m=synced]', 'class'), 'the ✎ on the lyrics screen opens the editor; timed lyrics open in Synced')
    check('<00:18.744>P1' in p.text_content('.lyedrow[data-i="1"] .lyedtxt'), 'the card shows the raw line (word timings kept)')
    check(p.evaluate("getComputedStyle(document.querySelector('.tabbar')).opacity") == '0', 'tab bar and mini player step aside for the editor bar')
    p.screenshot(path=str(OUT / 'synced.png'))
    p.tap('[data-act=lyt-set][data-i="0"]'); p.wait_for_timeout(300)
    t0 = p.text_content('.lyedrow[data-i="0"] .lyedstamp b'); raw0 = p.text_content('.lyedrow[data-i="0"] .lyedtxt')
    check(t0 != '0:16.34' and 'sel' in p.get_attribute('.lyedrow[data-i="1"]', 'class'), f'⏱ times the line now and chooses the next one ({t0})')
    check('<00:16.344>' not in raw0 and raw0.count('<') == 3, f'its word timings move with it ({raw0})')
    p.tap('.lyedclock'); p.wait_for_timeout(200)
    check(p.text_content('.lyedrow[data-i="1"] .lyedstamp b') != '0:18.74' and 'sel' in p.get_attribute('.lyedrow[data-i="2"]', 'class'), 'the clock button times the chosen line')
    # tap a line: sheet with Time (− / + / typed), Text, Remove / Add line below / Cancel / OK
    p.tap('.lyedrow[data-i="2"] .lyedtxt'); p.wait_for_selector('#lytshtime')
    check(p.input_value('#lytshtime') == '0:21.35' and 'Milli' in p.input_value('#lytshtext'), 'tapping a line opens its sheet with time and text')
    p.tap('[data-act=lyt-sh-nudge][data-d="0.1"]'); check(p.input_value('#lytshtime') == '0:21.45', 'sheet + adds 0.1 s')
    p.fill('#lytshtime', '1:75'); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(200)
    check(p.locator('#lytshtime').count() == 1, 'a wrong time is refused (the sheet stays open)')
    p.fill('#lytshtime', '1:03.27'); p.screenshot(path=str(OUT / 'line-sheet.png')); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(300)
    check(p.text_content('.lyedrow[data-i="2"] .lyedstamp b') == '1:03.27' and '<01:03.272>Milli' in p.text_content('.lyedrow[data-i="2"] .lyedtxt'), 'typed time 1:03.27 is used, word timings move with it')
    p.tap('.lyedrow[data-i="2"] .lyedtxt'); p.wait_for_selector('#lytshtext'); p.fill('#lytshtime', '0:21.45'); p.fill('#lytshtext', 'v1: <00:21.452>Milli <00:21.795>point changed'); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(300)
    check('point changed' in p.text_content('.lyedrow[data-i="2"] .lyedtxt'), 'the words of a line are changed in the sheet')
    p.tap('.lyedrow[data-i="2"] .lyedtxt'); p.wait_for_selector('#lytshtext'); p.tap('[data-act=lyt-sh-add]'); p.wait_for_timeout(300)
    p.fill('#lytshtime', '0:30.0'); p.fill('#lytshtext', 'A new line'); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(300)
    check(p.locator('.lyedrow').count() == 4 and p.text_content('.lyedrow[data-i="3"] .lyedstamp b') == '0:30.00', 'Add line below + typed time')
    p.tap('[data-act=lyt-addend]'); p.wait_for_selector('#lytshtext'); p.fill('#lytshtext', 'to remove'); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(200)
    p.tap('.lyedrow[data-i="4"] .lyedtxt'); p.wait_for_selector('#lytshtext'); p.tap('[data-act=lyt-sh-del]'); p.wait_for_timeout(300)
    check(p.locator('.lyedrow').count() == 4, '＋ Add line at the end, then Remove in the sheet')
    p.tap('[data-act=lyt-mode][data-m=simple]'); p.wait_for_selector('#lyedtext')
    txt = p.input_value('#lyedtext')
    check(txt.startswith('[ar:Kira Vale]') and '[00:21.45]v1: <00:21.452>Milli <00:21.795>point changed' in txt and '[00:30.00]A new line' in txt, 'Simple shows the whole file, header and word timings kept')
    p.screenshot(path=str(OUT / 'simple.png'))
    p.tap('[data-act=lyt-save]'); p.wait_for_timeout(600)   # v379: ✓ writes into the .lrc at once
    saved = p.evaluate("__fs['content://x/t10.lrc']")
    check('[ar:Kira Vale]' in saved and 'v1: <00:21.452>Milli <00:21.795>point changed' in saved and '[00:30.00]A new line' in saved, 'saved text keeps header, voice tags and word timings')
    p.tap('[data-act=lyt-mode][data-m=simple]'); p.wait_for_selector('#lyedtext')
    p.fill('#lyedq', 'point changed'); p.tap('[data-act=lyt-find]'); p.wait_for_timeout(200)
    sel = p.evaluate("(() => { const t = document.getElementById('lyedtext'); return t.value.slice(t.selectionStart, t.selectionEnd); })()")
    check(sel == 'point changed', f'Search finds and selects the words ({sel!r})')
    p.tap('[data-act=lyt-selall]'); p.wait_for_timeout(100)
    check(p.evaluate("(() => { const t = document.getElementById('lyedtext'); return t.selectionStart === 0 && t.selectionEnd === t.value.length; })()"), 'Select all selects every line')
    p.evaluate("navigator.clipboard.writeText('[00:40.00]pasted line')"); p.evaluate("(() => { const t = document.getElementById('lyedtext'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); })()")
    p.evaluate("(() => { const t = document.getElementById('lyedtext'); t.value += '\\n'; t.dispatchEvent(new Event('input', { bubbles: true })); t.setSelectionRange(t.value.length, t.value.length); })()")
    p.tap('[data-act=lyt-paste]'); p.wait_for_timeout(400)
    check(p.input_value('#lyedtext').rstrip().endswith('[00:40.00]pasted line'), 'Paste puts the clipboard text in')
    p.screenshot(path=str(OUT / 'simple-tools.png'))
    p.tap('[data-act=lyt-mode][data-m=synced]'); p.wait_for_selector('.lyedrow'); check(p.locator('.lyedrow').count() == 5, 'the pasted line is a card in Synced')
    p.tap('.lyedrow[data-i="4"] .lyedtxt'); p.wait_for_selector('#lytshtime')
    for bad in ['0.41.5', '41.5', '0:41', '0:75.0']:
        p.fill('#lytshtime', bad); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(150)
        check(p.locator('#lytshtime').count() == 1, f'wrong format {bad!r} is refused (the box stays open)')
    p.fill('#lytshtime', '')
    for k in ['0', ':', '4', '1', '.', '5']: p.tap(f'[data-act=lyt-key][data-k="{k}"]')
    check(p.input_value('#lytshtime') == '0:41.5', 'the on-screen keys type 0:41.5 (with the : key)')
    p.screenshot(path=str(OUT / 'time-keys.png'))
    p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(200)
    check(p.text_content('.lyedrow[data-i="4"] .lyedstamp b') == '0:41.50', 'the right format m:s.f is taken: 0:41.5 = 0:41.50')
    # the owner's video: Simple, select everything, type "hey", Synced, give it 0:09.21, then a hand-typed [00:010.2]
    p.tap('[data-act=lyt-mode][data-m=simple]'); p.wait_for_selector('#lyedtext'); p.tap('#lyedtext'); p.keyboard.press('Control+A'); p.keyboard.press('Backspace'); p.keyboard.type('hey'); p.wait_for_timeout(200)
    p.tap('[data-act=lyt-mode][data-m=synced]'); p.wait_for_selector('.lyedrow')
    check(p.locator('.lyedrow').count() == 1 and p.text_content('.lyedrow .lyedstamp b') == '--:--', 'everything replaced by "hey": one untimed card')
    p.tap('.lyedrow .lyedtxt'); p.wait_for_selector('#lytshtime'); p.fill('#lytshtime', '0:09.21'); p.tap('[data-act=lyt-sh-ok]'); p.wait_for_timeout(200)
    p.tap('[data-act=lyt-mode][data-m=simple]'); p.wait_for_selector('#lyedtext')
    check(p.input_value('#lyedtext').strip() == '[00:09.21]hey', f"Simple shows [00:09.21]hey ({p.input_value('#lyedtext')!r})")
    p.fill('#lyedtext', '[00:010.2]hey'); p.tap('[data-act=lyt-save]'); p.wait_for_timeout(600)
    p.tap('[data-act=lyt-close]'); p.wait_for_timeout(900)
    check(not p.evaluate("document.querySelector('#app').classList.contains('lyedit')"), 'closing the editor brings the bars back')
    check(p.evaluate("!!document.querySelector('#lyr.open')"), 'opened with ✎ from the lyrics screen: closing goes back to the lyrics screen, like the video')
    body = p.evaluate("document.querySelector('#lyrbody') && document.querySelector('#lyrbody').innerText")
    check(body and body.strip() == 'hey', f'the lyrics screen shows "hey" (a hand-typed [00:010.2] still counts as a time) ({body!r})')
    p.evaluate("document.querySelector('#lyr.open [data-act=lyr-close]') && document.querySelector('#lyr.open [data-act=lyr-close]').click()"); p.wait_for_timeout(400)
    p.evaluate("(() => { const b = document.createElement('button'); b.dataset.act = 'open-np'; document.body.appendChild(b); b.click(); b.remove(); })()"); p.wait_for_timeout(700)
    check(p.evaluate("document.querySelector('#np').classList.contains('open')"), 'Now Playing is open before the ⋯ menu')
    p.evaluate("document.querySelector('#np [data-act=trackmenu]').click()"); p.wait_for_selector('[data-act=tm-lytime]'); p.tap('[data-act=tm-lytime]'); p.wait_for_selector('.lyedrow'); p.wait_for_timeout(500)
    check(p.evaluate(VIS) == 'on top' and not p.evaluate("document.querySelector('#np').classList.contains('open')"), f'from Now Playing ⋯ the editor shows on top ({p.evaluate(VIS)})')
    p.screenshot(path=str(OUT / 'from-np.png'))
    check(not errs, f'no page errors {errs}')
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
