package com.liquid.flacplayer;

import android.content.Context;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import android.os.Process;
import android.util.Log;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * v330: "listens" to a song for the smart crossfade (AudioEdges). It decodes ONLY a song's last 40 s or first 15 s, in the background,
 * on one low-priority thread, long before the blend is needed (a few seconds after a song starts). Playback never waits for it:
 * when a result is not there in time, or the phone can not decode the file, the plain crossfade timing is used.
 * Any format the phone's own decoders play (FLAC, MP3, AAC / M4A, Ogg Vorbis, Opus, WAV ...). Results are cached per song.
 */
final class EdgeScanner {
  interface Done<T> { void got(T result); }
  private static final long MAX_WALL_MS = 6000;   // a scan that takes longer is dropped (very slow phone / broken file)
  private final Context ctx;
  private final ExecutorService one = Executors.newSingleThreadExecutor(r -> { Thread t = new Thread(() -> { Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND); r.run(); }, "lf-edges"); t.setDaemon(true); return t; });
  private final Map<String, Object> cache = new LinkedHashMap<String, Object>(64, .75f, true) { @Override protected boolean removeEldestEntry(Map.Entry<String, Object> e) { return size() > 120; } };

  EdgeScanner(Context c) { ctx = c.getApplicationContext(); }

  synchronized Object cached(String key) { return cache.get(key); }
  private synchronized void put(String key, Object v) { cache.put(key, v); }

  void tail(final String uri, final Done<AudioEdges.Tail> done) {
    final String key = "t|" + uri; Object c = cached(key); if (c instanceof AudioEdges.Tail) { done.got((AudioEdges.Tail) c); return; }
    one.execute(() -> { AudioEdges.Tail t = null; try { float[] env = decode(uri, true); if (env != null) t = AudioEdges.tail(env); } catch (Throwable e) { Log.w("LiquidNative", "edges tail: " + e); }
      if (t == null) t = new AudioEdges.Tail(); put(key, t); done.got(t); });
  }
  void head(final String uri, final Done<AudioEdges.Head> done) {
    final String key = "h|" + uri; Object c = cached(key); if (c instanceof AudioEdges.Head) { done.got((AudioEdges.Head) c); return; }
    one.execute(() -> { AudioEdges.Head h = null; try { float[] env = decode(uri, false); if (env != null) h = AudioEdges.head(env); } catch (Throwable e) { Log.w("LiquidNative", "edges head: " + e); }
      if (h == null) h = new AudioEdges.Head(); put(key, h); done.got(h); });
  }
  void shutdown() { one.shutdownNow(); }

  /** Loudness envelope of the song's end (tail) or start, or null. For the end, the envelope runs up to the real end of the file. */
  private float[] decode(String uri, boolean tail) throws Exception {
    long t0 = android.os.SystemClock.elapsedRealtime();
    MediaExtractor ex = new MediaExtractor(); MediaCodec codec = null;
    try {
      ex.setDataSource(ctx, Uri.parse(uri), null);
      int track = -1; MediaFormat fmt = null;
      for (int i = 0; i < ex.getTrackCount(); i++) { MediaFormat f = ex.getTrackFormat(i); String m = f.getString(MediaFormat.KEY_MIME); if (m != null && m.startsWith("audio/")) { track = i; fmt = f; break; } }
      if (track < 0) return null;
      ex.selectTrack(track);
      long durUs = fmt.containsKey(MediaFormat.KEY_DURATION) ? fmt.getLong(MediaFormat.KEY_DURATION) : 0;
      long fromUs = 0, toUs = AudioEdges.HEAD_SCAN_MS * 1000;
      if (tail) { if (durUs <= 0) return null; fromUs = Math.max(0, durUs - AudioEdges.TAIL_SCAN_MS * 1000); toUs = Long.MAX_VALUE; ex.seekTo(fromUs, MediaExtractor.SEEK_TO_PREVIOUS_SYNC); }
      int rate = fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) : 44100;
      int ch = fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 2;
      codec = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME));
      codec.configure(fmt, null, null, 0); codec.start();
      AudioEdges.Meter meter = new AudioEdges.Meter(rate); boolean inEnd = false; int enc = AudioFormat.ENCODING_PCM_16BIT;
      MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
      while (true) {
        if (android.os.SystemClock.elapsedRealtime() - t0 > MAX_WALL_MS || Thread.currentThread().isInterrupted()) return null;
        if (!inEnd) {
          int ii = codec.dequeueInputBuffer(5000);
          if (ii >= 0) {
            ByteBuffer ib = codec.getInputBuffer(ii); int sz = ib == null ? -1 : ex.readSampleData(ib, 0); long pts = ex.getSampleTime();
            if (sz < 0 || pts > toUs) { codec.queueInputBuffer(ii, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); inEnd = true; }
            else { codec.queueInputBuffer(ii, 0, sz, pts, 0); ex.advance(); }
          }
        }
        int oi = codec.dequeueOutputBuffer(info, 5000);
        if (oi == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          MediaFormat of = codec.getOutputFormat();
          if (of.containsKey(MediaFormat.KEY_SAMPLE_RATE)) rate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
          if (of.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) ch = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
          if (of.containsKey("pcm-encoding")) enc = of.getInteger("pcm-encoding");
          if (meter.n == 0 && meter.cnt == 0) meter = new AudioEdges.Meter(rate);
        } else if (oi >= 0) {
          ByteBuffer ob = codec.getOutputBuffer(oi);
          boolean keep = info.size > 0 && ob != null && (!tail || info.presentationTimeUs >= fromUs - 200_000);   // for the end: only audio from the scan window on
          if (keep) {
            ob.position(info.offset); ob.limit(info.offset + info.size); ByteBuffer b = ob.slice().order(ByteOrder.nativeOrder()); int c = Math.max(1, ch);
            if (enc == AudioFormat.ENCODING_PCM_FLOAT) { while (b.remaining() >= 4 * c) { double m = 0; for (int k = 0; k < c; k++) m += b.getFloat(); meter.add(m / c); } }
            else { while (b.remaining() >= 2 * c) { double m = 0; for (int k = 0; k < c; k++) m += b.getShort(); meter.add(m / c / 32768.0); } }
          }
          codec.releaseOutputBuffer(oi, false);
          if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
        }
      }
      float[] env = meter.result();
      return env.length >= 10 ? env : null;
    } finally {
      try { if (codec != null) { codec.stop(); codec.release(); } } catch (Throwable ignored) { }
      try { ex.release(); } catch (Throwable ignored) { }
    }
  }
}
