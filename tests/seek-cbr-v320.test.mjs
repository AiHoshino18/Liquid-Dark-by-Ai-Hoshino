// v320 (owner: "dragging the playing line snaps back"): files with no seek index (raw AAC / ADTS, MP3 without Xing / VBRI, AMR) were not seekable in ExoPlayer, so every seek was ignored.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const J = fs.readFileSync(new URL('../native-android/PlaybackService.java', import.meta.url), 'utf8');
test('ExoPlayer is built with constant-bitrate seeking always on', () => {
  assert.match(J, /import androidx\.media3\.extractor\.DefaultExtractorsFactory;/); 
  assert.match(J, /new DefaultExtractorsFactory\(\)\.setConstantBitrateSeekingEnabled\(true\)\.setConstantBitrateSeekingAlwaysEnabled\(true\)/);
  assert.match(J, /new ExoPlayer\.Builder\(this\)\s*\n\s*\.setMediaSourceFactory\(OnlineDataSource\.media\(this, xf\)\)/);   // online library: the same factory, made in OnlineDataSource
  assert.match(fs.readFileSync(new URL('../native-android/OnlineDataSource.java', import.meta.url), 'utf8'), /new DefaultMediaSourceFactory\(factory\(c\), xf\)/);
});
