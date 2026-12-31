"""v393 (owner: "record the latest and give me"): the six README screen recordings (docs/recordings/*.mp4), taken again from the current app: the glass bar
with all six icons (Stats and Settings opened from it, not from a button at the top), the Wrapped banner on Stats, the word-by-word lyrics, the lyrics
editor that saves straight into the .lrc file. Same demo as the screenshots (tests/readme_common_v393.py).
The screen is recorded only after the demo is set up (no loading at the start), frame by frame at 2x with the real timing, then made into an H.264 mp4.
Run from the project root: python3 tests/readme_record_v393.py [01 02 ...]   (numbers: record only those)"""
import sys, pathlib, subprocess, shutil, base64, tempfile
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from rec_common import *
from readme_common_v393 import *

OUTV = ROOT / 'docs' / 'recordings'; OUTV.mkdir(parents=True, exist_ok=True)
ONLY = set(sys.argv[1:]); fails = []

class Rec:
    def __init__(self, ctx, pg): self.pg = pg; self.cdp = ctx.new_cdp_session(pg); self.frames = []
    def _on(self, ev):
        self.frames.append((ev['metadata']['timestamp'], ev['data']))
        try: self.cdp.send('Page.screencastFrameAck', {'sessionId': ev['sessionId']})
        except Exception: pass
    def start(self):
        self.cdp.on('Page.screencastFrame', self._on)
        self.cdp.send('Page.startScreencast', {'format': 'jpeg', 'quality': 82, 'maxWidth': 780, 'maxHeight': 1688, 'everyNthFrame': 1})
    def stop(self, name, crf=30):
        self.pg.wait_for_timeout(600); self.cdp.send('Page.stopScreencast')
        d = pathlib.Path(tempfile.mkdtemp(prefix='lfrec393-')); lines = []
        for n, (t, data) in enumerate(self.frames):
            fp = d / f'{n:05d}.jpg'; fp.write_bytes(base64.b64decode(data))
            dur = (self.frames[n + 1][0] - t) if n + 1 < len(self.frames) else 0.5
            lines.append(f"file '{fp}'\nduration {max(0.001, dur):.4f}")
        lines.append(f"file '{d / f'{len(self.frames) - 1:05d}.jpg'}'"); (d / 'list.txt').write_text('\n'.join(lines))
        dst = OUTV / name
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', str(d / 'list.txt'), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30',
                        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', str(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(dst)], check=True)
        shutil.rmtree(d, ignore_errors=True)
        dur = self.frames[-1][0] - self.frames[0][0] if self.frames else 0
        print('wrote', dst.relative_to(ROOT), dst.stat().st_size // 1024, 'KB', f'{dur:.1f} s', len(self.frames), 'frames', flush=True)

def press(pg, box, dx=0, dy=0, hold=0.1):
    x, y = box['x'] + box['width'] / 2, box['y'] + box['height'] / 2
    pg.mouse.move(x, y); pg.mouse.down(); pg.wait_for_timeout(int(hold * 1000))
    if dx or dy: pg.mouse.move(x + dx, y + dy, steps=12)
    pg.wait_for_timeout(110); pg.mouse.up(); pg.wait_for_timeout(550)
def tap_tab(pg, t, w=1100): b = pg.locator(f'#tabs > .tab[data-tab={t}]').bounding_box(); press(pg, b, hold=0.06); pg.wait_for_timeout(w)
def scroll(pg, dy, steps=6, w=700):
    pg.mouse.move(195, 420)
    for _ in range(steps): pg.mouse.wheel(0, dy / steps); pg.wait_for_timeout(60)
    pg.wait_for_timeout(w)
def slide(pg, key, target, steps=8, pause=70):
    cur = int(float(pg.evaluate(f"document.querySelector('input[data-ak=\"{key}\"]').value")))
    for i in range(1, steps + 1):
        v = round(cur + (target - cur) * i / steps)
        pg.evaluate(f"(()=>{{const s=document.querySelector('input[data-ak=\"{key}\"]'); s.value={v}; s.dispatchEvent(new Event('input',{{bubbles:true}}));}})()"); pg.wait_for_timeout(pause)

def take(br, num, name, fn):
    if ONLY and num not in ONLY: return
    ctx, pg, errors = page(br, dsf=2)
    try:
        R(pg); pg.evaluate("(() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); })()"); pg.wait_for_timeout(400)
        r = Rec(ctx, pg); r.start(); pg.wait_for_timeout(700); fn(pg); r.stop(name)
    except Exception as e: print('FAIL', name, str(e)[:300], flush=True); fails.append(name)
    if errors: print('page errors', errors[:3]); fails.append(name + ' page errors')
    ctx.close()

def tour(pg):   # 01: the whole app, every glass-bar icon
    q = pg.evaluate
    pg.wait_for_timeout(1200); scroll(pg, 520, w=900); scroll(pg, -520, w=600)                      # Home: playlists, recommended, the stats card
    tap_tab(pg, 'albums'); q("__lf.push('album','a1')"); pg.wait_for_timeout(1400)                     # an album
    q("document.querySelector('#sub [data-act=\"playall\"]').click()"); pg.wait_for_timeout(900)
    q("__lf.openNP()"); pg.wait_for_timeout(2200)                                                     # Now Playing
    q("document.querySelector('#np [data-act=\"lyrics\"]').click()"); pg.wait_for_timeout(1800)      # lyrics
    q("document.querySelector('#lyr [data-act=\"lyr-close\"]').click()"); pg.wait_for_timeout(700)
    q("document.querySelector('#np [data-act=\"queue\"]').click()"); pg.wait_for_timeout(1500); close_sheet(pg)   # Up Next
    q("document.querySelector('#np [data-act=\"sleep\"]').click()"); pg.wait_for_timeout(1300)         # sleep timer
    q("document.querySelector('#sheet [data-min=\"30\"]').click()"); pg.wait_for_timeout(1300)
    q("document.querySelector('#np [data-act=close-np]').click()"); pg.wait_for_timeout(1000)
    tap_tab(pg, 'library'); q("__lf.push('genres')"); pg.wait_for_timeout(1600)                        # Library > Genres
    tap_tab(pg, 'search', 1300)                                                                       # Search
    tap_tab(pg, 'stats', 1800); scroll(pg, 600, w=1200)                                               # Stats (the Wrapped banner)
    tap_tab(pg, 'settings', 1400); scroll(pg, 700, w=1200)                                            # Settings, from its own icon
    tap_tab(pg, 'home', 1200)

def lyrics(pg):   # 02: word-by-word lyrics, tap a line to jump there, the lyrics editor saves into the .lrc
    q = pg.evaluate
    play_album(pg, 'a5'); q("__lf.openNP()"); pg.wait_for_timeout(1400)
    q("document.querySelector('#np [data-act=\"lyrics\"]').click()"); pg.wait_for_timeout(2600)
    q("document.querySelector('#lyrbody [data-li=\"2\"]').click()"); pg.wait_for_timeout(3600)
    q("document.querySelector('#lyrbody [data-li=\"4\"]').click()"); pg.wait_for_timeout(3600)
    q("document.querySelector('#lyr [data-act=lyh-more]').click()"); pg.wait_for_timeout(1200)
    q("document.querySelector('#sheet [data-act=tm-lytime]').click()"); pg.wait_for_selector('.lyedrow'); pg.wait_for_timeout(2200)
    q("document.querySelector('[data-act=lyt-save]').click()"); pg.wait_for_timeout(2200)

def immersive(pg):   # 03: the cover fills the player
    q = pg.evaluate
    tap_tab(pg, 'settings', 900); t = pg.locator('[data-k="npImmersive"]').first; t.scroll_into_view_if_needed(); pg.wait_for_timeout(800)
    press(pg, t.bounding_box(), hold=0.06); pg.wait_for_timeout(700)
    play_album(pg, 'a1'); q("__lf.openNP()"); pg.wait_for_timeout(3200)
    q("document.querySelector('#np [data-act=next]') && document.querySelector('#np [data-act=next]').click()"); pg.wait_for_timeout(2400)

def library(pg):   # 04: songs, genres, playlists
    q = pg.evaluate
    tap_tab(pg, 'library', 1400)
    q("__lf.push('songs')"); pg.wait_for_timeout(1600); scroll(pg, 600, w=1000)
    tap_tab(pg, 'library', 900); q("__lf.push('genres')"); pg.wait_for_timeout(1800)
    tap_tab(pg, 'library', 900); q("__lf.push('playlists')"); pg.wait_for_timeout(2000)

def settings(pg):   # 05: Settings from the glass bar, the Stats page, the lyrics text size
    q = pg.evaluate
    tap_tab(pg, 'settings', 1400); scroll(pg, 800, w=1000); scroll(pg, 900, w=1000)
    q("__lf.push('lyranim')"); pg.wait_for_timeout(1900)
    tap_tab(pg, 'settings', 900); q("__lf.push('lysize')"); pg.wait_for_timeout(1900)
    tap_tab(pg, 'stats', 2000)

def glass(pg):   # 06: the liquid glass: swipes across the glass bar, Settings > Animation sliders and presets, the lyrics animation screen
    q = pg.evaluate
    play_album(pg, 'a5'); R(pg); pg.wait_for_timeout(500)
    for _ in range(2):
        bx = [pg.locator('#tabs > .tab').nth(i).bounding_box() for i in range(6)]
        press(pg, bx[0], dx=bx[5]['x'] - bx[0]['x'], hold=0.05); press(pg, bx[5], dx=bx[1]['x'] - bx[5]['x'], hold=0.05); press(pg, bx[2], dx=60, dy=-90, hold=0.1)
    tap_tab(pg, 'settings', 900); q("__lf.push('animation')"); pg.wait_for_timeout(1200)
    for key, target in (('speed', 120), ('bounce', 130), ('jelly', 105), ('magnify', 110)):
        try: slide(pg, key, target); pg.wait_for_timeout(250)
        except Exception: pass
    try:
        bx = [pg.locator('#demobar .tab').nth(i).bounding_box() for i in range(4)]
        press(pg, bx[0], dx=bx[3]['x'] - bx[0]['x'], hold=0.05); press(pg, bx[2], dx=-140, hold=0.05)
    except Exception: pass
    for p in ('max', 'default'):
        b = pg.locator(f'[data-act="anim-preset"][data-p="{p}"]').first
        if b.count(): b.scroll_into_view_if_needed(); b.click(); pg.wait_for_timeout(1300)
    tap_tab(pg, 'settings', 800); q("__lf.push('lyranim')"); pg.wait_for_timeout(2200)
    tap_tab(pg, 'home', 1200)

with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])
    take(br, '01', '01-app-tour.mp4', tour)
    take(br, '02', '02-lyrics.mp4', lyrics)
    take(br, '03', '03-immersive-cover.mp4', immersive)
    take(br, '04', '04-library.mp4', library)
    take(br, '05', '05-settings.mp4', settings)
    take(br, '06', '06-liquid-glass-settings.mp4', glass)
    br.close()
print('FAILS', fails); sys.exit(1 if fails else 0)
