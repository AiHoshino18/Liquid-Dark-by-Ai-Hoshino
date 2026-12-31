"""AI-sandbox only (needs ffmpeg with flite). v402: builds test SONGS with a voice whose word start times are known exactly, for Perfect sync.
Each word is spoken by ffmpeg's flite voice, trimmed to where its sound starts, stretched like singing (longer vowels) and placed at a chosen time
over a band: kick, snare, hi-hats, bass and wide pads, so drums hit between and on top of the words like in real songs.
make(out_dir) -> list of songs: { name, wav (44.1 kHz stereo 16-bit), lrc_lines: [{t, text}], words: [[true start s, word], ...] per line }.
Every song is also passed through a real MP3 and FLAC encoder + decoder (name + '.mp3.pcm' / '.flac.pcm', raw s16le stereo)."""
import pathlib, subprocess, random, numpy as np

RATE = 44100
LINES = [
    "let's go tonight we ride",
    "never gonna stop the night",
    "hold me closer in the light",
    "every heartbeat feels alive",
    "running through the city streets",
    "you and me we own the beat",
    "turn it up and let it go",
    "dancing slowly on the floor",
]

def say(word, voice, tmp, stretch):
    f = tmp / f'w_{voice}_{abs(hash((word, stretch))) % 10**8}.wav'
    if not f.exists():
        flt = f"flite=text='{word.replace(chr(39), '')}':voice={voice}"
        af = f'aresample={RATE}' + (f',atempo={stretch}' if stretch != 1 else '')
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', flt, '-af', af, '-ac', '1', str(f)], check=True)
    import wave
    with wave.open(str(f)) as w: x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
    env = np.abs(x); thr = max(1e-3, env.max() * 0.05)
    nz = np.nonzero(env > thr)[0]
    a, b = (nz[0], nz[-1]) if len(nz) else (0, len(x))
    x = x[max(0, a - int(.004 * RATE)):b + int(.03 * RATE)]   # starts 4 ms before its sound: the "true" start is where the sound begins
    return x / (np.abs(x).max() + 1e-9)

def band(seed, sec, bpm):
    r = np.random.default_rng(seed); n = int(sec * RATE); L = np.zeros(n, np.float32); R = np.zeros(n, np.float32); beat = 60 / bpm
    t = np.arange(int(.35 * RATE)) / RATE
    kick = (np.sin(2 * np.pi * (50 + 90 * np.exp(-t * 30)) * t) * np.exp(-t * 9)).astype(np.float32)
    sn_t = np.arange(int(.22 * RATE)) / RATE; snare = (r.uniform(-1, 1, len(sn_t)) * np.exp(-sn_t * 18) * .8 + np.sin(2 * np.pi * 190 * sn_t) * np.exp(-sn_t * 25) * .5).astype(np.float32)
    ht = np.arange(int(.05 * RATE)) / RATE; hat = np.diff(r.uniform(-1, 1, len(ht) + 1)).astype(np.float32) * np.exp(-ht * 70).astype(np.float32) * .5
    def put(sig, at, gl, gr):
        i = int(at * RATE); j = min(n, i + len(sig))
        if i < n: L[i:j] += sig[:j - i] * gl; R[i:j] += sig[:j - i] * gr
    k = 0; at = 0.0
    while at < sec:
        put(kick, at, .9, .9)
        if k % 2 == 1: put(snare, at, .55, .55)
        put(hat, at, .25, .15); put(hat, at + beat / 2, .15, .25)
        k += 1; at += beat
    tt = np.arange(n) / RATE
    roots = [55, 65.41, 49, 73.42]
    for bar in range(int(sec / (beat * 4)) + 1):
        f = roots[bar % 4]; a = int(bar * beat * 4 * RATE); b = min(n, int((bar + 1) * beat * 4 * RATE)); seg = tt[a:b] - tt[a]
        bass = np.sin(2 * np.pi * f * seg) * .35 * (1 - np.exp(-seg * 40))
        pad = sum(np.sin(2 * np.pi * f * 4 * m * seg + ph) for m, ph in ((1, 0), (1.26, 1), (1.5, 2))) * .05
        L[a:b] += bass + pad * 1.2; R[a:b] += bass + np.roll(pad, 300)[:b - a] * 1.2
    return L, R

def make(out, n_songs=6, seed=7):
    out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True); tmp = out / 'words'; tmp.mkdir(exist_ok=True)
    r = random.Random(seed); songs = []
    voices = ['slt', 'kal', 'awb', 'rms']
    for s in range(n_songs):
        voice = voices[s % len(voices)]; stretch = [1.0, .75, .6][s % 3]; bpm = r.choice([84, 96, 104, 120, 128])
        vocal = []; t = 2.0 + r.random(); lines = []; words = []
        for li in range(5):
            text = LINES[(s * 3 + li) % len(LINES)]; ws = text.split(); lw = []
            for w in ws:
                x = say(w, voice, tmp, stretch); lw.append([round(t, 3), w]); vocal.append((t, x))
                t += len(x) / RATE + r.uniform(.03, .22) * (1.6 if stretch < 1 else 1)
            lrc_t = lw[0][0] + r.uniform(-.12, .06)   # lyric files are timed by people / services: a line can be a little early or late
            lines.append({'t': round(lrc_t, 2), 'text': text}); words.append(lw)
            t += r.uniform(.6, 2.4)
        sec = t + 2
        L, R = band(seed * 100 + s, sec, bpm); v = np.zeros(len(L), np.float32)
        for at, x in vocal:
            i = int(at * RATE); v[i:i + len(x)] += x[:len(v) - i] * .55
        L += v; R += v
        peak = max(np.abs(L).max(), np.abs(R).max()); L /= peak * 1.12; R /= peak * 1.12
        pcm = (np.stack([L, R], 1) * 32767).astype('<i2')
        name = f'song{s}_{voice}_x{stretch}_{bpm}bpm'
        raw = out / (name + '.wav.pcm'); raw.write_bytes(pcm.tobytes())
        for ext, args in (('mp3', ['-c:a', 'libmp3lame', '-b:a', '192k']), ('flac', ['-c:a', 'flac'])):
            enc = out / (name + '.' + ext)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(RATE), '-ac', '2', '-i', str(raw)] + args + [str(enc)], check=True)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(enc), '-f', 's16le', '-ac', '2', '-ar', str(RATE), str(out / (name + '.' + ext + '.pcm'))], check=True)
        songs.append({'name': name, 'lines': lines, 'words': words, 'sec': sec})
    return songs

if __name__ == '__main__':
    import json, sys
    songs = make(sys.argv[1] if len(sys.argv) > 1 else '/tmp/vsongs')
    print(json.dumps([{k: s[k] for k in ('name', 'sec')} for s in songs]))
