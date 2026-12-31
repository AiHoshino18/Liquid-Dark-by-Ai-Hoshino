"""v385: Chromium check of Liquid Dark Wrapped (the owner: "like Spotify Wrapped / Apple Music Replay, lots of animations, for a day, a week, a month, a year, all time and
custom dates; separate from the Snapshot; opening it lights the Stats icon in the glass bar").
Listening Stats shows an animated Wrapped banner -> the Wrapped page (Stats lit) -> pick the time -> Play: a full-screen story above the glass bar, progress bars,
the slides (intro, minutes, quiz, top song, top songs, top artist, the artist race, top album, genre, clock, days, obsession, new finds, personality, summary).
Tap right = next, left = back, the quiz takes a guess, ✕ / Back / Done close it. Every period builds its own story. Screenshots in the test output folder (wrapped/).
Set WRAP_VIDEO=1 to also record the story as a video (wrapped/video/).
Run: python3 tests/wrapped-check.py"""
import os, time
import http.server, threading, pathlib, sys, json
from playwright.sync_api import sync_playwright
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent)); import pw_helper
ROOT = pathlib.Path(__file__).resolve().parent.parent; OUT = pw_helper.out_dir() / 'wrapped'; OUT.mkdir(parents=True, exist_ok=True)
MAP = {'/@capacitor/core': 'tests/stubs/capacitor-core.js', '/@capacitor/app': 'tests/stubs/capacitor-app.js'}
class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        path = self.path.split('?')[0]; dest = self.headers.get('Sec-Fetch-Dest', '')
        if path == '/':
            html = (ROOT / 'index.html').read_text().replace('<script type="module"', '<script type="importmap">{"imports":{"@capacitor/core":"/@capacitor/core","@capacitor/app":"/@capacitor/app"}}</script><link rel="stylesheet" href="/src/styles/tokens.css"><link rel="stylesheet" href="/src/styles/app.css"><link rel="stylesheet" href="/src/styles/wrapped.css">\n<script type="module"')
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
# a month and more of listening (the browser has no playback service): 24 songs, more plays for the first ones, mostly evenings, some songs only in the last weeks (new finds)
SEGS = """(async () => { const d = await import('/src/data.js'); const now = Date.now(), segs = [], T = d.tracks.slice(0, 24); let n = 0;
  const G = ['R&B', 'Pop', 'Hip-Hop', 'Electronic', 'Indie', 'Soul']; T.forEach((t, i) => { if (!t.genres || !t.genres.length) t.genres = [G[i % G.length]]; });
  for (let day = 0; day < 75; day++) { if (day % 5 === 3) continue; const base = new Date(now - day * 864e5); base.setHours(19 + (day % 4), (day * 7) % 50, 0, 0); if (base.getTime() + 2.2e6 > now) base.setTime(now - 3 * 36e5);   /* today: earlier than now, so a Day story has listening at any time of day */
    const k = 3 + (day % 6); for (let j = 0; j < k; j++) { const i = Math.min(T.length - 1, Math.floor(Math.pow(((day * 7 + j * 13) % 97) / 97, 2.2) * T.length)); if (day > 20 && i >= 20) continue; const t = T[i];
      const s = base.getTime() + j * 215000; if (s > now) continue; segs.push({ i: t.id, t: t.title, a: t.trackArtist, al: '', aa: '', s, d: Math.min((t.dur || 200), 230) * 1000, f: 1, q: 1, sid: 's' + day, pid: 'p' + (n++) }); } }
  window.__segs = segs;
  __lf.Native.getListens = ({ from = 0, to = 4e15 } = {}) => Promise.resolve({ segs: segs.filter(g => g.s + g.d > from && g.s < to) });
  __lf.Native.getListenDays = () => Promise.resolve({ days: [...new Set(segs.map(g => Math.floor((g.s / 60000 - new Date(g.s).getTimezoneOffset()) / 1440)))] });
  __lf.Native.getListenSeen = from => Promise.resolve({ seen: segs.filter(g => g.s < from).map(g => ({ i: g.i, t: g.t, a: g.a, al: '', aa: '' })) });
  return segs.length; })()"""
LIT = "[...document.querySelectorAll('#tabs > .tab.on')].map(t => t.dataset.tab)"
VIDEO = os.environ.get('WRAP_VIDEO') == '1'
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    kw = dict(viewport=PORT, device_scale_factor=2, has_touch=False)
    ctx = br.new_context(**kw); p = ctx.new_page(); errs = []; p.on('pageerror', lambda e: errs.append(str(e)))
    frames = []
    if VIDEO:   # a sharp phone-size recording: Chromium's own screencast frames (2x pixels) with their real times, joined into an MP4 by ffmpeg at the end
        import base64
        (OUT / 'video').mkdir(exist_ok=True); cdp = ctx.new_cdp_session(p)
        def on_frame(ev):
            frames.append((ev['metadata']['timestamp'], base64.b64decode(ev['data'])))
            try: cdp.send('Page.screencastFrameAck', {'sessionId': ev['sessionId']})
            except Exception: pass
        cdp.on('Page.screencastFrame', on_frame)
        cdp.send('Page.startScreencast', {'format': 'jpeg', 'quality': 88, 'maxWidth': 780, 'maxHeight': 1688, 'everyNthFrame': 1})
        # the test page's first-run notices (no real phone behind it) would cover the story in the recording: they are answered by themselves here
        p.add_init_script("setInterval(() => { const b = [...document.querySelectorAll('#sheet button')].find(x => /^OK$/.test(x.textContent.trim())); if (b && document.getElementById('wrapstage')) b.click(); }, 300)")
    p.goto(URL); p.wait_for_selector('.tabbar'); p.wait_for_timeout(700)
    def ok_popups():
        for _ in range(3):
            b = p.locator('button:visible', has_text='OK')
            if b.count() and not p.evaluate("!!document.getElementById('wrapstage')"): b.first.click(); p.wait_for_timeout(300)
            else: break
    ok_popups(); n = p.evaluate(SEGS); check(n > 150, f'{n} listening rows made for the test')
    p.evaluate("__lf.go('home')"); p.wait_for_timeout(500); ok_popups()
    p.click('#main [data-act="ls-open"].seeall'); p.wait_for_timeout(900); ok_popups()
    check(p.locator('#sub .wrhero[data-act=wr-open]').count() == 1, 'Listening Stats has the animated Liquid Dark Wrapped banner')
    check(p.locator('#sub [data-act=ls-snap]').count() == 1, 'the Snapshot stays separate on Listening Stats')
    p.screenshot(path=str(OUT / '1_stats_banner.png'))
    ok_popups(); p.click('#sub .wrhero[data-act=wr-open]'); p.wait_for_timeout(700)
    check(p.evaluate(LIT) == ['stats'] and 'Wrapped' in p.inner_text('#sub h1.large'), f'the Wrapped page, Stats lit in the glass bar {p.evaluate(LIT)}')
    chips = p.evaluate("[...document.querySelectorAll('#sub [data-act=wr-period]')].map(b => b.textContent)")
    check(chips == ['Day', 'Week', 'Month', 'Year', 'Overall', 'Custom timeline'], f'every time: {chips}')
    ok_popups(); p.click('#sub [data-act=wr-period][data-v=monthly]'); p.wait_for_timeout(300)
    p.screenshot(path=str(OUT / '2_wrapped_page.png'))
    ok_popups(); p.click('#sub .wrstart'); p.wait_for_selector('#wrapstage', timeout=8000); p.wait_for_timeout(300)
    geo = p.evaluate("(()=>{const w=document.getElementById('wrapstage').getBoundingClientRect(), b=document.querySelector('.tabbar').getBoundingClientRect(); return [Math.round(w.bottom), Math.round(b.top), [...document.querySelectorAll('#tabs > .tab.on')].map(t=>t.dataset.tab)]})()")
    check(geo[0] <= geo[1] and geo[2] == ['stats'], f'the story plays above the glass bar, Stats stays lit {geo}')
    check(p.evaluate("getComputedStyle(document.getElementById('sub')).visibility") == 'hidden' and p.evaluate("getComputedStyle(document.querySelector('.tabbar')).visibility") == 'visible', 'while it plays the page behind is hidden, the glass bar shows')
    kinds = p.evaluate("(()=>{ return null })()")
    nb = p.locator('#wrapstage .wrbars > i').count(); check(nb >= 12, f'{nb} slides (progress bars) for the month')
    seen = []
    def cur(): return p.evaluate("(document.querySelector('#wrapstage .ws.in') || {dataset:{}}).dataset.k")
    for k in range(nb):
        kk = cur(); seen.append(kk)
        p.wait_for_timeout(2300 if not VIDEO else 0)
        if not VIDEO: p.screenshot(path=str(OUT / f's{k:02d}_{kk}.png'))
        if kk == 'quiz':
            right = p.evaluate("(()=>{ const b=[...document.querySelectorAll('#wrapstage .wrq')]; return b.length })()"); check(right >= 3, f'the quiz shows {right} covers to guess from')
            if VIDEO: p.wait_for_timeout(2600)   # like a person: look at the covers first, then guess
            p.locator('#wrapstage .wrq').nth(1).click(force=True); p.wait_for_timeout(700)
            check(p.locator('#wrapstage .wrq.right').count() == 1, 'after a guess the right answer glows')
            if not VIDEO: p.screenshot(path=str(OUT / f's{k:02d}_{kk}_answer.png'))
        if kk in ('topsong', 'topartist', 'topalbum') and not VIDEO: check(p.locator('#wrapstage .ws.in .wrkb').count() == 1, f'{kk}: the art fills the screen behind it (Replay)')
        if kk == 'minutes' and not VIDEO: check(p.locator('#wrapstage .ws.in .wrlens').count() == 1, 'minutes: a liquid glass drop floats over the number')
        if kk == 'summary': break
        if VIDEO:
            # let the story play by itself (slides move on by themselves)
            t0 = p.evaluate("performance.now()")
            while cur() == kk and p.evaluate("performance.now()") - t0 < 15000: p.wait_for_timeout(250)
            if cur() == kk: p.mouse.click(330, 420)
        else:
            p.mouse.click(330, 420); p.wait_for_timeout(250)
    print('slides:', seen)
    for need in ['intro', 'wall', 'minutes', 'rhythm', 'quiz', 'topsong', 'topsongs', 'topartist', 'sprint', 'topalbum', 'albumflow', 'clock', 'days', 'persona', 'summary']:
        check(need in seen, f'the month has the {need} slide')
    if VIDEO: p.wait_for_timeout(4000)
    check(p.locator('#wrapstage .wrsumcard').count() == 1, 'the last slide is the summary card')
    # v388 (owner: "tapping right or left does not move"): a quick tap while the phone is busy, and a slower 0.3 s tap, both move on
    p.mouse.click(40, 420); p.wait_for_timeout(600); k0 = cur()
    p.evaluate("setTimeout(() => { const t = performance.now(); while (performance.now() - t < 700) {} }, 0)")
    p.mouse.move(330, 420); p.mouse.down(); p.wait_for_timeout(90); p.mouse.up(); p.wait_for_timeout(1300)
    k1 = cur(); check(k1 != k0, f'a quick tap while the app is busy still goes to the next slide ({k0} -> {k1})')
    p.mouse.click(40, 420); p.wait_for_timeout(600); k2 = cur()
    p.mouse.move(330, 420); p.mouse.down(); p.wait_for_timeout(300); p.mouse.up(); p.wait_for_timeout(700)
    check(cur() != k2, f'a slower tap (0.3 s) also goes on ({k2} -> {cur()})')
    p.mouse.move(330, 420)
    for _ in range(20):
        if cur() == 'summary': break
        p.keyboard.press('ArrowRight'); p.wait_for_timeout(150)
    p.wait_for_timeout(800)
    # tap left goes back
    p.mouse.click(40, 420); p.wait_for_timeout(500); check(cur() != 'summary', f'tapping the left side goes back ({cur()})')
    p.mouse.click(330, 420); p.wait_for_timeout(600)
    p.click('#wrapstage [data-wr=close].wrbtn'); p.wait_for_timeout(800)
    check(not p.evaluate("!!document.getElementById('wrapstage')") and p.evaluate(LIT) == ['stats'], 'Done closes the story: back on the Wrapped page, Stats lit')
    check(p.evaluate("getComputedStyle(document.getElementById('sub')).visibility") == 'visible', 'after Done the Wrapped page shows again')
    # v386: covers in the story: Original covers / My pictures & GIFs (like the Snapshot)
    RED = 'data:image/svg+xml;base64,' + __import__('base64').b64encode(b'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#ff0000"/></svg>').decode()
    p.evaluate("async u => { const d = await import('/src/data.js'); for (const a of d.albums) __lf.lyTest.albumPic(a.id, u); return 1; }", RED); p.wait_for_timeout(300)
    cv = p.evaluate("[...document.querySelectorAll('#sub [data-act=wr-cov]')].map(b => b.textContent + (b.classList.contains('sel') ? '*' : ''))")
    check(cv == ['Original covers*', 'My pictures & GIFs'], f'the Wrapped page has the covers choice, Original first {cv}')
    def song_art():
        ok_popups(); p.click('#sub .wrstart'); p.wait_for_selector('#wrapstage', timeout=8000)
        for _ in range(20):
            if p.evaluate("document.querySelector('#wrapstage .ws.in').dataset.k") == 'topsong': break
            p.keyboard.press('ArrowRight'); p.wait_for_timeout(150)
        p.wait_for_timeout(1500); g = p.evaluate("(document.querySelector('#wrapstage .ws.in .wrbigart img') || {}).src || ''")
        if not VIDEO: p.screenshot(path=str(OUT / ('5_own_covers.png' if 'svg' in g else '5_original_covers.png')))
        p.keyboard.press('Escape'); p.wait_for_timeout(600); return g
    g0 = song_art(); check('svg' not in g0, 'Original covers: the top song shows the cover from the music file')
    ok_popups(); p.click('#sub [data-act=wr-cov][data-v=own]'); p.wait_for_timeout(300)
    g1 = song_art(); check('svg' in g1 and p.evaluate("localStorage.getItem('lf.wrapown')") == '1', 'My pictures & GIFs: the top song shows your own picture, and the choice is kept')
    # v388 (owner: "with my own pictures / GIFs it blinks"): a huge photo is made small and decoded before the story; a GIF keeps moving (its own file) but the
    # moving wall gets a still copy; the art behind a slide is a tiny copy. Big phone-sized pictures of yours: 3000 px PNG for one album, an animated GIF for another.
    import io, base64 as b64
    from PIL import Image as PI
    bio = io.BytesIO(); PI.new('RGB', (3000, 3000), (20, 160, 90)).save(bio, 'PNG'); PNG = b64.b64encode(bio.getvalue()).decode()
    fr = [PI.new('RGB', (400, 400), c) for c in [(255, 0, 0), (0, 0, 255), (255, 255, 0)]]; bio = io.BytesIO(); fr[0].save(bio, 'GIF', save_all=True, append_images=fr[1:], duration=200, loop=0); GIF = b64.b64encode(bio.getvalue()).decode()
    p.evaluate("""async ([png, gif]) => { const d = await import('/src/data.js'), mk = (b, t) => URL.createObjectURL(new Blob([Uint8Array.from(atob(b), c => c.charCodeAt(0))], { type: t }));
      const P = mk(png, 'image/png'), G = mk(gif, 'image/gif'); window.__P = P; window.__G = G; d.albums.forEach((a, i) => __lf.lyTest.albumPic(a.id, i % 2 ? G : P)); return 1; }""", [PNG, GIF])
    ok_popups(); t0 = time.time(); ok_popups(); p.click('#sub .wrstart'); p.wait_for_selector('#wrapstage', timeout=15000); prep = time.time() - t0
    check(prep < 6, f'the pictures are ready before the story starts ({prep:.1f} s)')
    info = p.evaluate("""(() => { const all = [...document.querySelectorAll('#wrapstage .wrart')].map(e => e.style.getPropertyValue('--g')); return all.length; })()""")
    for _ in range(25):
        if p.evaluate("document.querySelector('#wrapstage .ws.in').dataset.k") in ('wall', 'topsong'): break
        p.keyboard.press('ArrowRight'); p.wait_for_timeout(120)
    p.wait_for_timeout(600)
    wall = p.evaluate("[...document.querySelectorAll('#wrapstage .ws.in .wrwart img')].map(e => e.getAttribute('src'))")
    if wall: check(wall and not any(x and (p.evaluate('window.__G') in x or p.evaluate('window.__P') in x) for x in wall), f'the moving wall uses small still copies, never the big photo or the moving GIF ({len(wall)} covers)')
    for _ in range(25):
        if p.evaluate("document.querySelector('#wrapstage .ws.in').dataset.k") == 'topsong': break
        p.keyboard.press('ArrowRight'); p.wait_for_timeout(120)
    p.wait_for_timeout(900)
    big = p.evaluate("(document.querySelector('#wrapstage .ws.in .wrbigart img') || {}).src || ''"); kb = p.evaluate("(() => { const c = document.querySelector('#wrapstage .ws.in .wrkbart'); if (!c || c.nodeName !== 'CANVAS') return ''; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return c.width + 'x' + c.height + ':' + (s > 0 ? 'painted' : 'empty'); })()")
    isG = p.evaluate('window.__G') in big; isP = p.evaluate('window.__P') in big
    check(not isP and ('blob:' in big), f'the top song shows your picture made small (not the 3000 px file), or your GIF as it is: {"GIF" if isG else "small copy"}')
    check(kb == '64x64:painted', f'the soft art behind the slide is a 64 px canvas painted from the copy blurred beforehand (stretched, never re-drawn while it moves): {kb}')
    if not VIDEO: p.screenshot(path=str(OUT / '6_own_gif_or_photo.png'))
    # v390 (owner: "the top album still blinks with many GIFs and pictures"): on a slide only the one big picture plays your GIF; the covers behind it show the
    # still frame; every picture is an <img> drawn only when decoded; the soft background shapes and the drop are tiny canvases; the drop is gone after it opened
    for _ in range(25):
        if p.evaluate("(document.querySelector('#wrapstage .ws.in') || {dataset:{}}).dataset.k") == 'topalbum': break
        p.keyboard.press('ArrowRight'); p.wait_for_timeout(120)
    p.wait_for_timeout(1600)
    fan = p.evaluate("[...document.querySelectorAll('#wrapstage .ws.in .wrfan .wrart')].map(e => { const i = e.querySelector('img'); return [e.classList.contains('wrfantop'), i ? i.getAttribute('src') : '', i ? i.decoding : ''] })")
    G = p.evaluate('window.__G')
    back = [f for f in fan if not f[0]]; front = [f for f in fan if f[0]]
    check(len(fan) >= 2 and all(f[2] == 'sync' for f in fan), f'top album: every cover is a picture drawn only once decoded ({len(fan)} covers)')
    check(back and not any(f[1] == G for f in back), f'top album: the covers behind show still frames, never a moving GIF ({sum(1 for f in back if f[1] != G)} of {len(back)} still)')
    check(front and front[0][1] and (front[0][1] == G or 'blob:' in front[0][1]), f'top album: the big cover in front plays your GIF (or your picture made small): {"GIF" if front and front[0][1] == G else "picture"}')
    soft = p.evaluate("[...document.querySelectorAll('#wrapstage .wrbg > *')].map(e => e.nodeName + ':' + (e.width || 0))")
    check(soft and all(x == 'CANVAS:96' for x in soft), f'the liquid background is tiny canvases (96 px, stretched) {soft[:4]}')
    check(p.locator('#wrapstage .ws.in .wrsplash').count() == 0, 'the drop that opens a slide is taken away after it opened (no screen-size layer left behind)')
    if not VIDEO: p.screenshot(path=str(OUT / '8_top_album_gifs.png'))
    p.keyboard.press('Escape'); p.wait_for_timeout(700)
    p.evaluate("async () => { const d = await import('/src/data.js'); d.albums.forEach(a => __lf.lyTest.albumPic(a.id, null)); }")
    ok_popups(); p.click('#sub [data-act=wr-cov][data-v=orig]'); p.wait_for_timeout(300)
    check(p.evaluate("localStorage.getItem('lf.wrapown')") == '0' and p.evaluate("localStorage.getItem('lf.snapown')") != '1', 'back to Original covers; the Snapshot keeps its own choice')
    # v389 (owner: "text is cut off: The Wee…, artist / album / song names"): very long names everywhere, then every slide is checked: no text runs out of the
    # screen, out of its card / bubble / row, or is cut with "…"
    LONG = """(async () => { const d = await import('/src/data.js'); const T = d.tracks;
      const t0 = T.find(t => t.id === window.__top) || T[0];
      T.forEach((t, i) => { t.__o = [t.title, t.trackArtist]; if (i % 2 === 0) t.title = t.title + ' (Extended Midnight Version) [feat. Somebody With A Long Name]'; t.trackArtist = String(t.trackArtist || 'Someone').replace(/ /g, '') + ' and The Extraordinarily Long Band Name'; });
      d.albums.forEach(a => { a.__o = a.title; a.title = String(a.title || '') + ': The Complete Deluxe Anniversary Collector Edition'; });
      T.forEach(t => { if (!t.genres) return; t.__g = t.genres; t.genres = t.genres.map(g => g + ' Alternative Contemporary'); });
      return 1; })()"""
    p.evaluate(LONG)
    CUT = """(() => { const st = document.getElementById('wrapstage').getBoundingClientRect(), sec = document.querySelector('#wrapstage .ws.in'), bad = [];
      const els = [...sec.querySelectorAll('p, b, small, em, .wrlname, .wrl, .wrchip, h1, .wrrowt, .wrqt, button')].filter(e => !e.closest('[aria-hidden=true]') && e.textContent.trim());
      for (const e of els) { const r = e.getBoundingClientRect(); if (!r.width) continue;
        if (r.left < st.left - 1 || r.right > st.right + 1 || r.top < st.top - 1 || r.bottom > st.bottom + 1) { bad.push('off screen: ' + e.textContent.trim().slice(0, 40)); continue; }
        if (/ellipsis/.test(getComputedStyle(e).textOverflow) && e.scrollWidth > e.clientWidth + 1) { bad.push('cut with ...: ' + e.textContent.trim().slice(0, 40)); continue; }
        for (let a = e.parentElement; a && a !== sec; a = a.parentElement) { const cs = getComputedStyle(a); const box = a.classList.contains('wrbub') || a.classList.contains('wrsumcard') || a.classList.contains('wrrow') || a.classList.contains('wrq') || a.classList.contains('wrnew') || a.classList.contains('wrchip') || cs.overflow !== 'visible';
          if (!box) continue; const q = a.getBoundingClientRect(); if (r.left < q.left - 1 || r.right > q.right + 1 || (cs.overflow !== 'visible' && (r.top < q.top - 1 || r.bottom > q.bottom + 1))) { bad.push('cut by ' + a.className.split(' ')[0] + ': ' + e.textContent.trim().slice(0, 40)); break; } } }
      return [sec.dataset.k, [...new Set(bad)].slice(0, 6)]; })()"""
    ok_popups(); p.click('#sub [data-act=wr-period][data-v=monthly]'); p.wait_for_timeout(300); ok_popups(); p.click('#sub .wrstart'); p.wait_for_selector('#wrapstage', timeout=15000)
    allbad = {}
    for _ in range(22):
        p.wait_for_timeout(2600); k, b = p.evaluate(CUT)
        if b: allbad[k] = b
        if k == 'genre' and not VIDEO: p.screenshot(path=str(OUT / '7_long_names_genre.png'))
        if k == 'summary':
            if not VIDEO: p.screenshot(path=str(OUT / '7_long_names_summary.png'))
            break
        if k in ('topsong', 'sprint') and not VIDEO: p.screenshot(path=str(OUT / f'7_long_names_{k}.png'))
        if k == 'quiz': p.locator('#wrapstage .wrq').nth(1).click(force=True); p.wait_for_timeout(500)
        p.keyboard.press('ArrowRight')
    check(not allbad, f'very long song / artist / album / genre names: nothing cut or off the screen on any slide {allbad}')
    p.keyboard.press('Escape'); p.wait_for_timeout(700)
    p.evaluate("""(async () => { const d = await import('/src/data.js'); d.tracks.forEach(t => { if (t.__o) [t.title, t.trackArtist] = t.__o; if (t.__g) t.genres = t.__g; }); d.albums.forEach(a => { if (a.__o) a.title = a.__o; }); })()""")
    # every other time builds its own story; Back closes it
    for v in ['daily', 'weekly', 'yearly', 'overall']:
        ok_popups(); p.click(f'#sub [data-act=wr-period][data-v={v}]'); p.wait_for_timeout(300); ok_popups(); p.click('#sub .wrstart'); p.wait_for_selector('#wrapstage', timeout=8000); p.wait_for_timeout(1200)
        nb2 = p.locator('#wrapstage .wrbars > i').count(); lbl = p.inner_text('#wrapstage .wrliq span') if p.locator('#wrapstage .wrliq span').count() else ''
        check(nb2 >= (3 if v == 'daily' else 8), f'{v}: a story of {nb2} slides ({lbl!r})')
        if v == 'yearly' and not VIDEO: p.wait_for_timeout(1300); p.screenshot(path=str(OUT / '3_year_intro.png'))
        p.keyboard.press('Escape'); p.wait_for_timeout(700)
        check(not p.evaluate("!!document.getElementById('wrapstage')"), f'{v}: Back / Escape closes the story')
    # custom dates
    ok_popups(); p.click('#sub [data-act=wr-period][data-v=custom]'); p.wait_for_selector('#wrfrom')
    import datetime as dt
    a = (dt.date.today() - dt.timedelta(days=13)).isoformat(); b = (dt.date.today() - dt.timedelta(days=3)).isoformat()
    p.fill('#wrfrom', a); p.fill('#wrto', b); p.click('#sheet [data-act=wr-custom-ok]'); p.wait_for_timeout(400)
    lb = p.inner_text('#sub .wrnav b'); check('–' in lb, f'custom dates shown: {lb!r}')
    ok_popups(); p.click('#sub .wrstart'); p.wait_for_selector('#wrapstage', timeout=8000); p.wait_for_timeout(2600)
    nb3 = p.locator('#wrapstage .wrbars > i').count(); check(nb3 >= 8, f'custom: a story of {nb3} slides')
    for _ in range(4):
        if p.evaluate("document.querySelector('#wrapstage .ws.in').dataset.k") == 'minutes': break
        p.keyboard.press('ArrowRight'); p.wait_for_timeout(300)
    p.wait_for_timeout(2600)
    mins = p.evaluate("(document.querySelector('#wrapstage .wrodo') || {}).getAttribute ? document.querySelector('#wrapstage .wrodo').getAttribute('aria-label') : ''")
    exp = p.evaluate(f"(()=>{{ const f=new Date('{a}T00:00:00').getTime(), t=new Date('{b}T00:00:00').getTime()+864e5; let ms=0; for (const g of window.__segs) {{ const x=Math.max(g.s,f), y=Math.min(g.s+g.d,t); if (y>x) ms+=y-x; }} return Math.round(ms/60000).toLocaleString(); }})()")
    check(mins == exp, f'custom: the minutes are exactly those days ({mins} = {exp})')
    if not VIDEO: p.screenshot(path=str(OUT / '4_custom_minutes.png'))
    # hold to pause
    p.mouse.move(330, 420); p.mouse.down(); p.wait_for_timeout(600); paused = p.evaluate("document.getElementById('wrapstage').classList.contains('holding')"); t1 = p.evaluate("document.querySelector('#wrapstage .wrbars > i:nth-child(2) > b').style.transform"); p.wait_for_timeout(700)
    t2 = p.evaluate("document.querySelector('#wrapstage .wrbars > i:nth-child(2) > b').style.transform"); p.mouse.up()
    check(paused and t1 == t2, f'holding pauses the story ({t1} = {t2})')
    p.click('#wrapstage .wrx'); p.wait_for_timeout(700)
    check(not p.evaluate("!!document.getElementById('wrapstage')"), '✕ closes the story')
    check(not errs, f'no page errors {errs[:3]}')
    if VIDEO:
        try: cdp.send('Page.stopScreencast')
        except Exception: pass
    ctx.close(); br.close()
    if VIDEO and frames:
        import subprocess, shutil
        fd = OUT / 'video' / 'frames'; shutil.rmtree(fd, ignore_errors=True); fd.mkdir(parents=True)
        lst = []
        for k, (ts, data) in enumerate(frames):
            fn = fd / f'f{k:06d}.jpg'; fn.write_bytes(data); lst.append((ts, fn))
        with open(fd / 'list.txt', 'w') as f:
            for k, (ts, fn) in enumerate(lst):
                dur = (lst[k + 1][0] - ts) if k + 1 < len(lst) else 0.04
                f.write(f"file '{fn.name}'\nduration {max(0.001, min(dur, 2.0)):.4f}\n")
            f.write(f"file '{lst[-1][1].name}'\n")
        out = OUT / 'video' / 'wrapped.mp4'
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', str(fd / 'list.txt'), '-vf', 'scale=780:-2:flags=lanczos,fps=30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(out)], check=True)
        print('video:', out, len(frames), 'frames')
print('ALL PASS' if not fails else f'{len(fails)} FAIL'); sys.exit(1 if fails else 0)
