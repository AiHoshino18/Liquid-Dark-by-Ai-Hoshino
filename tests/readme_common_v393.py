"""v393: the shared demo setup for the README screenshots (readme_shots_v393.py) and recordings (readme_record_v393.py): the demo library with the sample
pictures and Oshi no Ko themed names, all six glass-bar icons, a listening history, an .lrc for one song, your Stats banner picture."""
import sys, pathlib, json
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from rec_common import *   # ROOT, URL, exe, THEME_JS, R, play_album, sync_playwright
import demo_pics
from PIL import Image

SH = ROOT / 'docs' / 'screenshots'; HD = SH / 'hd'; SH.mkdir(parents=True, exist_ok=True); HD.mkdir(parents=True, exist_ok=True)
TMP = ROOT / 'tests' / 'out' / 'readme-v393'; TMP.mkdir(parents=True, exist_ok=True)

# all six icons in the glass bar (the app's own default is Home, Albums, Library, Search; Stats and Settings are switched on in Settings > Glass bar)
TABS_JS = """try { const s = JSON.parse(localStorage.getItem('lf.settings') || '{}'); s.tabs = { home: true, albums: true, library: true, search: true, stats: true, settings: true };
  Object.assign(s, %s); localStorage.setItem('lf.settings', JSON.stringify(s)); } catch (e) {}"""
# a listening history, so Home's stats card and the Stats page are not empty (the same as tests/wrapped-check.py)
LISTENS_JS = """(async () => { const d = await import('/src/data.js'); const now = Date.now(), segs = [], T = d.tracks.slice(0, 20); let n = 0;
  for (let day = 0; day < 60; day++) { if (day % 5 === 3) continue; const base = new Date(now - day * 864e5); base.setHours(19 + (day % 4), (day * 7) % 50, 0, 0); if (base.getTime() + 2.2e6 > now) base.setTime(now - 3 * 36e5);
    const k = 3 + (day % 6); for (let j = 0; j < k; j++) { const i = Math.min(T.length - 1, Math.floor(Math.pow(((day * 7 + j * 13) % 97) / 97, 2.2) * T.length)); const t = T[i];
      const s = base.getTime() + j * 215000; if (s > now) continue; segs.push({ i: t.id, t: t.title, a: String((d.albums.find(x => x.id === t.albumId) || {}).artist || ''), al: (d.albums.find(x => x.id === t.albumId) || {}).title || '', aa: '', s, d: Math.min((t.dur || 200), 230) * 1000, f: 1, q: 1, sid: 's' + day, pid: 'p' + (n++) }); } }
  __lf.Native.getListens = ({ from = 0, to = 4e15 } = {}) => Promise.resolve({ segs: segs.filter(g => g.s + g.d > from && g.s < to) });
  __lf.Native.getListenDays = () => Promise.resolve({ days: [...new Set(segs.map(g => Math.floor((g.s / 60000 - new Date(g.s).getTimezoneOffset()) / 1440)))] });
  __lf.Native.getListenSeen = from => Promise.resolve({ seen: segs.filter(g => g.s < from).map(g => ({ i: g.i, t: g.t, a: g.a, al: '', aa: '' })) });
  return segs.length; })()"""
# lyrics come from a song's .lrc file or from inside the music file (nothing is kept in the app): the demo songs get an .lrc next to them
WORDS = lambda lines, t0=1.0, gap=4.0: '\n'.join(
    '[%02d:%05.2f]' % divmod(t0 + i * gap, 60) + ' '.join('<%02d:%06.3f>%s' % (*divmod(t0 + i * gap + k * (gap * .85 / max(1, len(ln.split()))), 60), w) for k, w in enumerate(ln.split()))
    for i, ln in enumerate(lines))
LY10 = ['Every light I chase begins with you', 'Ruby red across the stage', 'Sparkle in my eyes, a little brighter', 'Hold the beat and never look away', 'Every light I chase begins with you', 'Count the stars until the curtain falls']
LYRICS_JS = """(ly) => import('/src/data.js').then(d => { const t = d.tracks.find(x => x.id === 't10'); if (t) { t.lyric = ly; t.lrc = String(t.uri || 'content://x/Ruby Sparkle.flac').replace(/\\.[a-z0-9]+$/i, '.lrc'); }
  __lf.Native.writeLrc = () => Promise.resolve({ ok: true }); __lf.Native.writeTags = () => Promise.resolve({ ok: true }); return !!t; })"""
URIS_JS = """(async () => { const d = await import('/src/data.js'); d.tracks.forEach(t => { if (!t.uri) t.uri = 'content://com.android.externalstorage.documents/tree/primary%3AMusic/document/primary%3AMusic%2F' + encodeURIComponent(t.title) + '.flac'; }); return 1; })()"""

def small(f):   # 256 colours: looks the same on a phone screen, about half the bytes (keeps the project zip under GitHub's 25 MiB upload limit)
    im = Image.open(f).convert('RGB'); im.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(f, optimize=True)

def page(br, w=390, h=844, dsf=1, extra=None):
    ctx = br.new_context(viewport={'width': w, 'height': h}, device_scale_factor=dsf, has_touch=True, is_mobile=True)
    ctx.add_init_script(TABS_JS % json.dumps({'gearHide': 6, **(extra or {})}))   # with Settings in the glass bar, the top-right Settings button fades away (Settings > Look), as on the owner's phone
    ctx.add_init_script("setInterval(() => { const b = [...document.querySelectorAll('#sheet .pbody button, #sheet .popcard button')].find(x => /^OK$/.test(x.textContent.trim())); if (b && !window.__keepSheet) b.click(); }, 300)")
    pg = ctx.new_page(); errors = []; pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(URL); pg.wait_for_selector('#tabs'); pg.wait_for_timeout(900)
    pg.evaluate(THEME_JS); pg.wait_for_timeout(200)
    demo_pics.seed(pg, URL)
    pg.evaluate(THEME_JS); pg.evaluate(URIS_JS); print('lyrics on t10:', pg.evaluate(LYRICS_JS, WORDS(LY10))); pg.evaluate(LISTENS_JS); pg.wait_for_timeout(300)
    import base64
    ban = ROOT.parent / 'final' / 'Stats Banner.gif'; ban = ban if ban.exists() else demo_pics.D / 'banner.png'
    pg.evaluate("(s) => __lf.banDemo(s)", ('data:image/gif;base64,' if ban.suffix == '.gif' else 'data:image/png;base64,') + base64.b64encode(ban.read_bytes()).decode())   # the Stats banner picture (stats-banner-gif-pic/)
    pg.wait_for_timeout(20500)   # Home's stats card keeps its numbers 20 s: then it reads the listening history; the top-right Settings button has faded (6 s)
    pg.evaluate("__lf.go('albums')"); pg.wait_for_timeout(300); pg.evaluate("__lf.go('home')"); pg.wait_for_timeout(1500)
    return ctx, pg, errors


def tab(pg, t): pg.evaluate(f"document.querySelector('#tabs > .tab[data-tab={t}]').click()"); pg.wait_for_timeout(800)
def open_np(pg): pg.evaluate("__lf.openNP()"); pg.wait_for_timeout(900)
def close_np(pg): pg.evaluate("document.querySelector('#np.open [data-act=close-np]') && document.querySelector('#np.open [data-act=close-np]').click()"); pg.wait_for_timeout(600)
def close_sheet(pg): pg.evaluate("(() => { const b = document.querySelector('#sheet [data-act=sheet-close]'); if (b) b.click(); else document.querySelectorAll('#sheet .scrim').forEach(x => x.click()); })()"); pg.wait_for_timeout(400)
def to_head(pg, rx): pg.evaluate("rx => { const h = [...document.querySelectorAll('.sethead')].find(h => new RegExp(rx).test(h.textContent.trim())); if (h) h.scrollIntoView({ block: 'start' }); }", rx); pg.wait_for_timeout(400)
