# Makes the test songs (every format, tags, covers, lyrics, odd names). Run: python3 make_music.py   (writes ./music and ./art, needs ffmpeg)
import subprocess,os,itertools
R='music'
def mk(path,freq,dur,ext,tags,codec,cover=None):
    os.makedirs(os.path.dirname(path),exist_ok=True)
    a=['ffmpeg','-y','-loglevel','error','-f','lavfi','-i',f'sine=frequency={freq}:duration={dur}:sample_rate=44100']
    if cover and ext in('flac','mp3','m4a'): a+=['-i',cover,'-map','0:a','-map','1:v','-c:v','mjpeg','-disposition:v','attached_pic']
    a+=['-ac','2']+codec
    for k,v in tags.items(): a+=['-metadata',f'{k}={v}']
    subprocess.run(a+[path],check=True)
os.makedirs('art',exist_ok=True)
for n,c in(('red','red'),('blue','blue')): subprocess.run(['ffmpeg','-y','-loglevel','error','-f','lavfi','-i',f'color={c}:s=700x700','-frames:v','1',f'art/{n}.jpg'],check=True)
F={'flac':['-c:a','flac'],'mp3':['-c:a','libmp3lame','-b:a','192k'],'m4a':['-c:a','aac','-b:a','160k'],'opus':['-c:a','libopus','-b:a','96k'],'ogg':['-c:a','libvorbis'],'wav':['-c:a','pcm_s16le']}
i=0
for ext in F:
    i+=1
    mk(f'{R}/Mira Sol/Glass Hours/{i:02d} Track {ext}.{ext}',200+60*i,40,ext,dict(title=f'Song in {ext}',artist='Mira Sol',album='Glass Hours',album_artist='Mira Sol',track=str(i),date='2020',genre='Electronic'),F[ext],'art/red.jpg')
mk(f'{R}/Örin & Hale/Aftergløw #1 (50% off)/01 Ünï + cödé?;.mp3'.replace('?',''),500,35,'mp3',dict(title='Ünïcödé & <Sønd> "1"',artist='Örin & Hale; Kira Vale',album='Aftergløw #1',album_artist='Örin & Hale',track='1',date='2021',genre='Ambient; Pop'),F['mp3'],'art/blue.jpg')
mk(f'{R}/No Tags/loose song.flac',700,33,'flac',{},F['flac'])
subprocess.run(['cp','art/blue.jpg',f'{R}/No Tags/cover.jpg'])
mk(f'{R}/Kira Vale/Red Room/01 Long.flac',330,300,'flac',dict(title='Long One',artist='Kira Vale',album='Red Room',album_artist='Kira Vale',track='1',date='2023',genre='Jazz'),F['flac'],'art/red.jpg')
subprocess.run(['ffmpeg','-y','-loglevel','error','-f','lavfi','-i','sine=440:duration=30','-c:a','wmav2','-metadata','title=WMA song','-metadata','artist=Kira Vale','-metadata','album=Red Room','-metadata','album_artist=Kira Vale',f'{R}/Kira Vale/Red Room/02 Old.wma'],check=True)
open(f'{R}/Kira Vale/Red Room/01 Long.lrc','w').write('[00:01.00]Red tail lamps\n[00:05.00]along the avenue\n')
