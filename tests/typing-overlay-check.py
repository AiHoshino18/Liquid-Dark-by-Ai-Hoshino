"""v342 (owner: "fix this weird overlay, and when I type it blocks the view; fix it in different places too"): in the lyrics editor the play bar must sit
at the REAL bottom of the screen (it floated in the middle: the screen keeps room for the glass bar there) and never cover the last things on the page;
while typing (the keyboard is up: the screen is shorter) NOTHING may cover the box you type in: the editor's play bar, the glass bar and the mini player
step away while a text box has focus, in the lyrics editor (Simple text, Find, one line), Search, Settings (your name), a new playlist's name, Edit tags
and Add songs. Portrait and landscape. Run: python3 tests/typing-overlay-check.py"""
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

OUT = pw_helper.out_dir() / 'typing'; OUT.mkdir(parents=True, exist_ok=True)
exe = pw_helper.chromium_exe()
KB = 330   # the keyboard takes this much height (Android makes the app shorter)
# who covers the focused box? any visible fixed / sticky thing (or the editor play bar) that overlaps its visible part
COVER = """() => { const f = document.activeElement; if (!f || f === document.body) return ['no focus'];
  const r = f.getBoundingClientRect(), vis = { t: Math.max(r.top, 0), b: Math.min(r.bottom, innerHeight), l: Math.max(r.left, 0), r: Math.min(r.right, innerWidth) };
  if (vis.b - vis.t < Math.min(20, r.height) - 1) return ['the box is off screen (' + Math.round(r.top) + '..' + Math.round(r.bottom) + ' of ' + innerHeight + ')'];
  const out = [];
  for (const el of document.querySelectorAll('.tabbar, .mini, .lyedplay, .gearfab, #app > *')) {
    if (el.contains(f) || f.contains(el) || el.closest('#sheet') || el.id === 'sub' || el.id === 'main' || el.id === 'sheet') continue;
    const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) continue;
    if (!['fixed', 'sticky', 'absolute'].includes(cs.position)) continue;
    const q = el.getBoundingClientRect(); if (q.width < 2 || q.height < 2) continue;
    const ox = Math.min(vis.r, q.right) - Math.max(vis.l, q.left), oy = Math.min(vis.b, q.bottom) - Math.max(vis.t, q.top);
    if (ox > 4 && oy > 4) out.push((el.className || el.tagName) + ' covers ' + Math.round(oy) + 'px of the box');
  }
  return out; }"""
def kb(p, vp, on):
    p.set_viewport_size({'width': vp['width'], 'height': vp['height'] - (KB if on and vp['height'] > 500 else (150 if on else 0))}); p.wait_for_timeout(350)
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    for vp, vn in (({'width': 390, 'height': 844}, 'portrait'), ({'width': 844, 'height': 390}, 'landscape')):
        ctx = br.new_context(viewport=vp, has_touch=True); p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
        p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
        for _ in range(3):
            b = p.locator('button:visible', has_text='OK')
            if b.count(): b.first.click(); p.wait_for_timeout(300)
            else: break
        LY = '\n'.join(f'[00:{i:02d}.00]line number {i} of the song' for i in range(40))
        raw = [{'uri': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fstarboy.flac', 'title': 'Starboy', 'album': 'Alb', 'artist': 'The Weeknd', 'dur': 230, 'lrc': 'content://m/tree/p%3AM/document/p%3AM%2FAlb%2Fstarboy.lrc', 'lyric': LY}]
        p.evaluate("r => __lf.libRaw(r)", raw); p.wait_for_timeout(300)
        p.evaluate("ly => { __lf.Native.getLyrics = t => Promise.resolve({ text: ly, from: 'lrc', lrc: t.lrc }); __lf.Native.writeLrc = () => new Promise(() => {}); localStorage.setItem('lf.lyhist', JSON.stringify({})); return 1; }", LY)
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
        p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
        p.evaluate("document.querySelector('#sub .songwrap [data-act=trackmenu]').click()"); p.wait_for_selector('[data-act=tm-lytime]')
        p.evaluate("document.querySelector('[data-act=tm-lytime]').click()"); p.wait_for_selector('.lyedplay'); p.wait_for_timeout(500)
        scr = "document.querySelector('#sub .screen') || document.querySelector('#sub')"
        for mode in ('synced', 'simple'):
            p.evaluate(f"document.querySelector('[data-act=lyt-mode][data-m={mode}]').click()"); p.wait_for_timeout(400)
            for where in ('top', 'middle', 'end'):
                p.evaluate(f"(() => {{ const s = {scr}; s.scrollTop = {{ top: 0, middle: s.scrollHeight / 2 - s.clientHeight / 2, end: s.scrollHeight }}['{where}']; }})()"); p.wait_for_timeout(250)
                gap = p.evaluate("innerHeight - document.querySelector('.lyedplay').getBoundingClientRect().bottom")
                check(0 <= gap <= 40, f'{vn} editor {mode}, scrolled to the {where}: the play bar sits at the bottom of the screen ({gap:.0f}px above it)')
            last = p.evaluate("(() => { const k = [...document.querySelectorAll('#sub .lyedmore, #sub .lyedvers, #sub .lyedlist .lyedrow:last-child, #sub .lyedbox, #sub .lyedtools2')].pop(); const b = document.querySelector('.lyedplay').getBoundingClientRect(); return k ? Math.round(b.top - k.getBoundingClientRect().bottom) : 99; })()")
            check(last >= 0, f'{vn} editor {mode}, at the end: the last things on the page are above the play bar, not under it ({last}px)')
            p.screenshot(path=str(OUT / f'{vn}-{mode}-end.png'))
        # typing in the editor
        for sel, name in (('#lyedtext', 'Simple text box'), ('#lyedq', 'Find box')):
            p.evaluate(f"document.querySelector('{sel}').scrollIntoView({{block: 'center'}})"); p.focus(sel); kb(p, vp, True); p.evaluate(f"document.querySelector('{sel}').scrollIntoView({{block: 'nearest'}})"); p.wait_for_timeout(150)
            c = p.evaluate(COVER); check(not c, f'{vn} typing in the editor ({name}), keyboard up: nothing covers it {c}')
            check(p.evaluate("getComputedStyle(document.querySelector('.lyedplay')).display === 'none'"), f'{vn} typing in the editor ({name}): the play bar steps away')
            p.screenshot(path=str(OUT / f'{vn}-typing-{name.split()[0].lower()}.png'))
            p.evaluate("document.activeElement.blur()"); kb(p, vp, False)
            check(p.evaluate("getComputedStyle(document.querySelector('.lyedplay')).display !== 'none'"), f'{vn} done typing ({name}): the play bar is back')
        p.evaluate("document.querySelector('[data-act=lyt-mode][data-m=synced]').click()"); p.wait_for_timeout(300)
        p.evaluate("document.querySelector('.lyedrow .lyedtxt').click()"); p.wait_for_selector('#lytshtext'); p.focus('#lytshtext'); kb(p, vp, True)
        c = p.evaluate(COVER); check(not c, f'{vn} typing one line (sheet), keyboard up: nothing covers it {c}')
        p.evaluate("document.activeElement.blur()"); kb(p, vp, False); p.evaluate("document.querySelector('#sheet [data-act=sheet-close]') && document.querySelector('#sheet [data-act=sheet-close]').click()"); p.wait_for_timeout(300)
        p.evaluate("document.querySelector('[data-act=lyt-close]').click()"); p.wait_for_timeout(400)
        p.evaluate("(() => { const b = document.querySelector('#sheet [data-act=lyt-leave]'); if (b) b.click(); })()"); p.wait_for_timeout(400)
        # other places with a text box, music playing (mini player + glass bar on screen)
        p.evaluate("__lf.demoPlay && __lf.demoPlay()"); p.wait_for_timeout(400)
        def typing(where, focus_js):
            p.evaluate(focus_js); p.wait_for_timeout(300); kb(p, vp, True)
            p.evaluate("document.activeElement && document.activeElement.scrollIntoView && document.activeElement.scrollIntoView({block: 'nearest'})"); p.wait_for_timeout(150)
            c = p.evaluate(COVER); check(not c, f'{vn} typing in {where}, keyboard up: nothing covers the box {c}')
            bars = p.evaluate("[...document.querySelectorAll('.tabbar, .mini')].filter(e => { const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > .05 && e.getBoundingClientRect().height > 2; }).length")
            check(bars == 0, f'{vn} typing in {where}: the glass bar and mini player step away ({bars} still shown)')
            p.screenshot(path=str(OUT / f'{vn}-typing-{where.split()[0].lower()}.png'))
            p.evaluate("document.activeElement && document.activeElement.blur()"); kb(p, vp, False); p.wait_for_timeout(200)
            bars = p.evaluate("[...document.querySelectorAll('.tabbar')].filter(e => { const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden' && +s.opacity > .05; }).length")
            check(bars >= 1, f'{vn} done typing in {where}: the glass bar is back')
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=search]').click()"); p.wait_for_timeout(500)
        typing('Search', "(() => { const i = document.querySelector('#main input[type=search], #main .searchpill input'); i.focus(); })()")
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=home]').click()"); p.wait_for_timeout(400)
        p.evaluate("__lf.push('settings')"); p.wait_for_timeout(500)
        if p.evaluate("!!document.querySelector('#pfname')"): typing('Settings (your name)', "document.querySelector('#pfname').focus()")
        typing('Settings (a number box)', "(() => { const i = document.querySelector('#sub input[data-npnum]'); i.scrollIntoView({block: 'center'}); i.focus(); })()")
        p.evaluate("(() => { const b = document.querySelector('#sub [data-act=back]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
        p.evaluate("(() => { const b = document.createElement('button'); b.dataset.act = 'newpl'; document.body.appendChild(b); b.click(); b.remove(); })()"); p.wait_for_timeout(450)
        typing('a new playlist name', "document.querySelector('#sheet input').focus()")
        p.evaluate("(() => { const b = document.querySelector('#sheet [data-act=sheet-close]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
        p.evaluate("document.querySelector('#tabs > .tab[data-tab=albums]').click()"); p.wait_for_timeout(400)
        p.evaluate("__lf.push('album', document.querySelector('#main [data-act=album][data-id]').dataset.id)"); p.wait_for_timeout(500)
        p.evaluate("document.querySelector('#sub .songwrap [data-act=trackmenu]').click()"); p.wait_for_selector('[data-act=tm-tags]'); p.evaluate("document.querySelector('[data-act=tm-tags]').click()"); p.wait_for_timeout(450)
        typing('Edit tags', "(() => { const i = [...document.querySelectorAll('#sheet input[data-tag]')].pop(); i.focus(); })()")
        p.evaluate("(() => { const b = document.querySelector('#sheet [data-act=sheet-close]'); if (b) b.click(); })()"); p.wait_for_timeout(300)
        check(not errs, f'{vn}: no page errors {errs[:2]}')
        ctx.close()
    br.close()
print('ALL PASS' if not fails else f'{len(fails)} FAILED'); sys.exit(1 if fails else 0)
