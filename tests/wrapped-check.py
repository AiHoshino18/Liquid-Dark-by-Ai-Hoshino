"""v385: Chromium check of Liquid Dark Wrapped (the owner: "like Spotify Wrapped / Apple Music Replay, lots of animations, for a day, a week, a month, a year, all time and
custom dates; separate from the Snapshot; opening it lights the Stats icon in the glass bar").
Listening Stats shows an animated Wrapped banner -> the Wrapped page (Stats lit) -> pick the time -> Play: a full-screen story above the glass bar, progress bars,
the slides (intro, minutes, quiz, top song, top songs, top artist, the artist race, top album, genre, clock, days, obsession, new finds, personality, summary).
Tap right = next, left = back, the quiz takes a guess, ✕ / Back / Done close it. Every period builds its own story. Screenshots in the test output folder (wrapped/).
Set WRAP_VIDEO=1 to also record the story as a video (wrapped/video/).
Run: python3 tests/wrapped-check.py"""
import os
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
  for (let day = 0; day < 75; day++) { if (day % 5 === 3) continue; const base = new Date(now - day * 864e5); base.setHours(19 + (day % 4), (day * 7) % 50, 0, 0);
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
    p.click('#sub .wrhero[data-act=wr-open]'); p.wait_for_timeout(700)
    check(p.evaluate(LIT) == ['stats'] and 'Wrapped' in p.inner_text('#sub h1.large'), f'the Wrapped page, Stats lit in the glass bar {p.evaluate(LIT)}')
    chips = p.evaluate("[...document.querySelectorAll('#sub [data-act=wr-period]')].map(b => b.textContent)")
    check(chips == ['Day', 'Week', 'Month', 'Year', 'Overall', 'Custom timeline'], f'every time: {chips}')
    p.click('#sub [data-act=wr-period][data-v=monthly]'); p.wait_for_timeout(300)
    p.screenshot(path=str(OUT / '2_wrapped_page.png'))
    p.click('#sub .wrstart'); p.wait_for_selector('#wrapstage', timeout=8000); p.wait_for_timeout(300)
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
        p.wait_for_timeout(1500); g = p.evaluate("getComputedStyle(document.querySelector('#wrapstage .ws.in .wrbigart')).backgroundImage")
        if not VIDEO: p.screenshot(path=str(OUT / ('5_own_covers.png' if 'svg' in g else '5_original_covers.png')))
        p.keyboard.press('Escape'); p.wait_for_timeout(600); return g
    g0 = song_art(); check('svg' not in g0, 'Original covers: the top song shows the cover from the music file')
    p.click('#sub [data-act=wr-cov][data-v=own]'); p.wait_for_timeout(300)
    g1 = song_art(); check('svg' in g1 and p.evaluate("localStorage.getItem('lf.wrapown')") == '1', 'My pictures & GIFs: the top song shows your own picture, and the choice is kept')
    p.click('#sub [data-act=wr-cov][data-v=orig]'); p.wait_for_timeout(300)
    check(p.evaluate("localStorage.getItem('lf.wrapown')") == '0' and p.evaluate("localStorage.getItem('lf.snapown')") != '1', 'back to Original covers; the Snapshot keeps its own choice')
    # every other time builds its own story; Back closes it
    for v in ['daily', 'weekly', 'yearly', 'overall']:
        ok_popups(); p.click(f'#sub [data-act=wr-period][data-v={v}]'); p.wait_for_timeout(300); p.click('#sub .wrstart'); p.wait_for_selector('#wrapstage', timeout=8000); p.wait_for_timeout(1200)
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
