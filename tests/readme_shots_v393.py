"""v393 (owner: "retake most of the screenshots, the UI is updated; e.g. Settings still opens from the Home-screen icon in the README"): every README / website
screenshot, taken again from the current app with one script. The glass bar shows all six icons (Home, Albums, Library, Search, Stats, Settings), as on the
owner's phone; Stats has a listening history. Same file names as before, so the README and website need no change.
Uses the demo library with the sample pictures (tests/fixtures/demo-pics) and the Oshi no Ko themed names (tests/rec_common.py).
Run from the project root: python3 tests/readme_shots_v393.py [name ...]   (names: take only those)"""
import sys, pathlib, json
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from rec_common import *   # ROOT, URL, exe, THEME_JS, R, play_album, sync_playwright
from readme_common_v393 import *

ONLY = set(sys.argv[1:]); fails = []; saved = []
FULL = {'home', 'now-playing', 'lyrics', 'immersive-cover'}   # the README's top row: full colour (tests/readme-links reads them as RGB)

def runner(pg, folder, quant=True):
    q = pg.evaluate
    def shot(n, w=900, clip=None):
        if ONLY and n not in ONLY: return
        pg.wait_for_timeout(w); q("document.activeElement && document.activeElement.blur && document.activeElement.blur()")
        f = folder / (n + '.png'); pg.screenshot(path=str(f), clip=clip)
        if quant and n not in FULL: small(f)
        saved.append(f); print('wrote', f.relative_to(ROOT), f.stat().st_size // 1024, 'KB', flush=True)
    def scene(n, fn):
        if ONLY and n not in ONLY: return
        try: R(pg); q("window.__keepSheet = false; (() => { const t = document.getElementById('toast'); if (t) t.classList.remove('show'); })()"); fn()
        except Exception as e: print('FAIL', n, str(e)[:300], flush=True); fails.append(n)
    return q, shot, scene

with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path=str(exe) if exe else None, args=['--no-sandbox'])

    # ---------- portrait, 1x (README tables) ----------
    ctx, pg, errors = page(br, extra={'xfOn': True, 'xfSec': 6, 'rgMode': 'track', 'spdOn': True, 'speed': 1.25, 'pitch': 1})
    q, shot, scene = runner(pg, SH)
    scene('albums', lambda: (tab(pg, 'albums'), shot('albums', 1200)))
    scene('artists', lambda: (tab(pg, 'albums'), q("__lf.push('artists')"), shot('artists', 1200)))
    def np(): play_album(pg, 'a1'); open_np(pg); shot('now-playing', 1500)
    scene('now-playing', np)
    def lyrics():
        play_album(pg, 'a5'); q("__lf.playTrack ? 0 : 0")
        q("__lf.Native.state && (__lf.Native.state.playing = true)"); open_np(pg)
        q("document.querySelector('#np [data-act=lyrics]').click()"); pg.wait_for_selector('#lyrbody .ln', timeout=8000); pg.wait_for_timeout(900)
        q("document.querySelector('#lyrbody [data-li=\"2\"]') && document.querySelector('#lyrbody [data-li=\"2\"]').click()"); shot('lyrics', 2200)
        shot('lyrics-edit-button', 100)
    scene('lyrics', lyrics)
    def editor():
        play_album(pg, 'a5'); open_np(pg); q("document.querySelector('#np [data-act=lyrics]').click()"); pg.wait_for_selector('#lyr [data-act=lyh-more]', timeout=8000); pg.wait_for_timeout(600)
        q("document.querySelector('#lyr [data-act=lyh-more]').click()"); pg.wait_for_selector('#sheet [data-act=tm-lytime]'); q("document.querySelector('#sheet [data-act=tm-lytime]').click()")
        pg.wait_for_selector('.lyedrow', timeout=8000); shot('lyrics-editor-synced', 900)
        q("document.querySelector('.lyedrow[data-i=\"2\"] .lyedtxt').click()"); pg.wait_for_selector('#lytshtime'); shot('lyrics-editor-line', 700); close_sheet(pg)
        q("document.querySelector('[data-act=lyt-mode][data-m=simple]').click()"); pg.wait_for_selector('#lyedtext'); shot('lyrics-editor-simple', 700)
        q("document.querySelector('[data-act=lyt-mode][data-m=synced]') && document.querySelector('[data-act=lyt-mode][data-m=synced]').click()"); pg.wait_for_timeout(500)
        q("document.querySelector('[data-act=lyt-save]').click()"); shot('lyrics-editor-save', 500)   # ✓ saves straight into the song's .lrc file: the message says where
        q("document.querySelector('[data-act=lyt-close]') && document.querySelector('[data-act=lyt-close]').click()"); pg.wait_for_timeout(600)
    scene('lyrics-editor-synced', editor)
    def immersive():
        tab(pg, 'settings'); q("document.querySelector('[data-k=\"npImmersive\"]').click()"); pg.wait_for_timeout(500)
        play_album(pg, 'a1'); open_np(pg); shot('immersive-cover', 2000)
        R(pg); tab(pg, 'settings'); q("document.querySelector('[data-k=\"npImmersive\"]').click()"); pg.wait_for_timeout(400)
    scene('immersive-cover', immersive)
    def buttons():
        q("__lf.push('npui')"); pg.wait_for_selector('[data-act=npui-tg][data-k=speed]')
        for k in ('speed', 'canvas'):
            on = q(f"document.querySelector('[data-act=npui-tg][data-k={k}]').classList.contains('on')")
            if (k == 'speed') != on: q(f"document.querySelector('[data-act=npui-tg][data-k={k}]').click()"); pg.wait_for_timeout(200)
        shot('player-screen', 900)
        play_album(pg, 'a2'); open_np(pg); shot('now-playing-buttons', 1300)
        q("document.querySelector('#np [data-act=np-speed]').click()"); shot('speed-button', 800); close_sheet(pg)
        q("document.querySelector('#np [data-act=np-speaker]').click()"); shot('speakers', 800); close_sheet(pg); close_np(pg)
    scene('player-screen', buttons)
    def settings():
        tab(pg, 'settings'); to_head(pg, '^Playback$'); shot('settings-playback', 600)
        to_head(pg, 'Backup'); shot('settings-backup', 600)
        to_head(pg, '^Library$'); q("(document.querySelector('[data-act=albnum]') || document.querySelector('[data-k=coverIn]')).scrollIntoView({ block: 'center' })"); shot('settings-library', 600)
    scene('settings-playback', settings)
    def smart():
        tab(pg, 'library'); q("__lf.push('playlists')"); pg.wait_for_timeout(700)
        q("(() => { const h = [...document.querySelectorAll('#sub .sec, #sub h2, #sub .sethead')].find(x => /Smart/.test(x.textContent)); if (h) h.scrollIntoView({ block: 'start' }); })()"); shot('smart-playlists', 700)
    scene('smart-playlists', smart)
    def hold():
        tab(pg, 'home'); el = pg.locator('#main [data-act="album"][data-id]').first; el.scroll_into_view_if_needed(); bb = el.bounding_box(); q("window.__keepSheet = true")
        pg.mouse.move(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2); pg.mouse.down(); pg.wait_for_timeout(800); pg.mouse.up(); shot('hold-picture', 800); close_sheet(pg)
    scene('hold-picture', hold)
    def counts():
        tab(pg, 'albums'); shot('albums-counts', 900)
        q("__lf.push('album', 'a1')"); shot('album-numbers', 1000)
    scene('albums-counts', counts)
    # Home is 2x in the README header row: taken below
    ctx.close()

    # ---------- the header row of the README: Home at 2x ----------
    ctx, pg, errors2 = page(br, dsf=2); errors += errors2
    q, shot, scene = runner(pg, SH)
    scene('home', lambda: (tab(pg, 'home'), shot('home', 1600)))
    ctx.close()

    # ---------- landscape, 2x ----------
    ctx, pg, errors2 = page(br, 844, 390, 2); errors += errors2
    q, shot, scene = runner(pg, SH)
    scene('landscape-album', lambda: (tab(pg, 'albums'), q("__lf.push('album','a1')"), shot('landscape-album', 1300)))
    scene('landscape-library', lambda: (tab(pg, 'library'), shot('landscape-library', 1100)))
    scene('landscape-stats', lambda: (tab(pg, 'stats'), shot('landscape-stats', 1800)))
    scene('landscape-settings', lambda: (tab(pg, 'settings'), shot('landscape-settings', 1100)))
    def lnp(): play_album(pg, 'a1'); open_np(pg); shot('landscape-now-playing', 1500)
    scene('landscape-now-playing', lnp)
    def lsleep(): play_album(pg, 'a1'); open_np(pg); q("window.__keepSheet = true"); q("document.querySelector('#np [data-act=sleep]').click()"); shot('landscape-sleep-timer', 1000)
    scene('landscape-sleep-timer', lsleep)
    ctx.close()

    # ---------- full resolution gallery (3x), file names say what each screen is ----------
    ctx, pg, errors2 = page(br, dsf=3); errors += errors2
    q, shot, scene = runner(pg, HD, quant=False)
    scene('liquid-dark-home-apple-music-ui-android', lambda: (tab(pg, 'home'), shot('liquid-dark-home-apple-music-ui-android', 1600)))
    scene('liquid-dark-albums-grid-local-music-player', lambda: (tab(pg, 'albums'), shot('liquid-dark-albums-grid-local-music-player', 1200)))
    scene('liquid-dark-album-page-flac-android', lambda: (tab(pg, 'albums'), q("__lf.push('album','a5')"), shot('liquid-dark-album-page-flac-android', 1300)))
    def hnp(): play_album(pg, 'a1'); open_np(pg); shot('liquid-dark-now-playing-liquid-glass-ui', 1600)
    scene('liquid-dark-now-playing-liquid-glass-ui', hnp)
    scene('liquid-dark-search-local-music-android', lambda: (tab(pg, 'search'), shot('liquid-dark-search-local-music-android', 1200)))
    scene('liquid-dark-artists-apple-music-style', lambda: (tab(pg, 'albums'), q("__lf.push('artists')"), pg.wait_for_timeout(300), q("__lf.demoPlay && 0"), shot('liquid-dark-artists-apple-music-style', 1200)))
    ctx.close()

    # ---------- the website on a phone ----------
    if not ONLY or 'website-phone' in ONLY:
        ctx = br.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1, is_mobile=True, has_touch=True); wp = ctx.new_page()
        wp.goto((ROOT / 'docs' / 'index.html').as_uri()); wp.wait_for_timeout(1500); f = SH / 'website-phone.png'; wp.screenshot(path=str(f)); small(f); saved.append(f); print('wrote', f.name); ctx.close()
    br.close()

print('page errors:', errors[:3])
if errors: fails.append('page errors')
print('saved', len(saved), 'FAILS', fails)
sys.exit(1 if fails else 0)
