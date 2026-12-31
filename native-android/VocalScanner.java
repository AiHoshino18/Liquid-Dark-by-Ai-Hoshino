package com.liquid.flacplayer;

import android.content.Context;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import android.os.Process;
import android.util.Log;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.io.FileInputStream;
import java.security.MessageDigest;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * v402 Perfect sync: "listens" to a whole song once (VocalOnsets) so the lyrics can light each word up when the voice really sings it.
 * Runs only when the lyrics of a song with line-timed lyrics are open and Perfect sync is on; one low-priority background thread; playback
 * never waits for it (until it is done, the lyrics use the estimated word timing). Any format the phone's own decoders play.
 * Results (2 small numbers per 10 ms, about 48 KB for 4 minutes) are kept in memory and in the app's cache folder, so a song is listened to once.
 */
final class VocalScanner {
  interface Done { void got(byte[] result); }
  private static final long MAX_WALL_MS = 30000;   // a listen that takes longer is dropped (very slow phone / broken file)
  private static final String VER = "v1";
  private final Context ctx;
  private final ExecutorService one = Executors.newSingleThreadExecutor(r -> { Thread t = new Thread(() -> { Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND); r.run(); }, "lf-vocal"); t.setDaemon(true); return t; });
  private final Map<String, byte[]> cache = new LinkedHashMap<String, byte[]>(16, .75f, true) { @Override protected boolean removeEldestEntry(Map.Entry<String, byte[]> e) { return size() > 24; } };

  VocalScanner(Context c) { ctx = c.getApplicationContext(); }

  private synchronized byte[] cached(String uri) { return cache.get(uri); }
  private synchronized void put(String uri, byte[] v) { cache.put(uri, v); }

  private File diskFile(String uri) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-1"); byte[] h = md.digest((VER + "|" + uri).getBytes("UTF-8")); StringBuilder sb = new StringBuilder();
      for (int i = 0; i < 12; i++) sb.append(String.format("%02x", h[i]));
      File d = new File(ctx.getCacheDir(), "vocal"); if (!d.exists()) d.mkdirs(); return new File(d, sb + ".bin");
    } catch (Exception e) { return null; }
  }

  /** The song's onsets and voice levels ([n onset bytes, n level bytes]), or null when it can not be listened to. done runs on a background thread. */
  void get(final String uri, final Done done) {
    byte[] c = cached(uri); if (c != null) { done.got(c); return; }
    one.execute(() -> {
      byte[] r = cached(uri);
      if (r == null) {
        File f = diskFile(uri);
        try { if (f != null && f.isFile() && f.length() >= 20 && f.length() < 8_000_000) { byte[] b = new byte[(int) f.length()]; try (FileInputStream in = new FileInputStream(f)) { int o = 0, k; while (o < b.length && (k = in.read(b, o, b.length - o)) > 0) o += k; if (o == b.length) r = b; } } } catch (Throwable ignored) { r = null; }
        if (r == null) {
          try { r = listen(uri); } catch (Throwable e) { Log.w("LiquidNative", "vocal listen: " + e); r = null; }
          if (r != null && f != null) { try (FileOutputStream o = new FileOutputStream(f)) { o.write(r); } catch (Throwable ignored) { } trim(); }
        }
        if (r != null) put(uri, r);
      }
      done.got(r);
    });
  }

  /** Keep the cache folder small: the 300 newest songs. */
  private void trim() {
    try {
      File[] fs = new File(ctx.getCacheDir(), "vocal").listFiles(); if (fs == null || fs.length <= 300) return;
      java.util.Arrays.sort(fs, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
      for (int i = 0; i < fs.length - 300; i++) fs[i].delete();
    } catch (Throwable ignored) { }
  }

  void shutdown() { one.shutdownNow(); }

  private byte[] listen(String uri) throws Exception {
    long t0 = android.os.SystemClock.elapsedRealtime();
    MediaExtractor ex = new MediaExtractor(); MediaCodec codec = null;
    try {
      ex.setDataSource(ctx, Uri.parse(uri), null);
      int track = -1; MediaFormat fmt = null;
      for (int i = 0; i < ex.getTrackCount(); i++) { MediaFormat f = ex.getTrackFormat(i); String m = f.getString(MediaFormat.KEY_MIME); if (m != null && m.startsWith("audio/")) { track = i; fmt = f; break; } }
      if (track < 0) return null;
      ex.selectTrack(track);
      int rate = fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE) ? fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) : 44100;
      int ch = fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT) ? fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 2;
      codec = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME));
      codec.configure(fmt, null, null, 0); codec.start();
      VocalOnsets.Analyzer an = new VocalOnsets.Analyzer(rate); boolean inEnd = false, started = false; int enc = AudioFormat.ENCODING_PCM_16BIT;
      MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
      while (true) {
        if (android.os.SystemClock.elapsedRealtime() - t0 > MAX_WALL_MS || Thread.currentThread().isInterrupted()) return null;
        if (!inEnd) {
          int ii = codec.dequeueInputBuffer(5000);
          if (ii >= 0) {
            ByteBuffer ib = codec.getInputBuffer(ii); int sz = ib == null ? -1 : ex.readSampleData(ib, 0); long pts = ex.getSampleTime();
            if (sz < 0) { codec.queueInputBuffer(ii, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); inEnd = true; }
            else { codec.queueInputBuffer(ii, 0, sz, pts, 0); ex.advance(); }
          }
        }
        int oi = codec.dequeueOutputBuffer(info, 5000);
        if (oi == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
          MediaFormat of = codec.getOutputFormat();
          if (of.containsKey(MediaFormat.KEY_SAMPLE_RATE)) rate = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
          if (of.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) ch = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
          if (of.containsKey("pcm-encoding")) enc = of.getInteger("pcm-encoding");
          if (!started) an = new VocalOnsets.Analyzer(rate);
        } else if (oi >= 0) {
          ByteBuffer ob = codec.getOutputBuffer(oi);
          if (info.size > 0 && ob != null) {
            started = true;
            ob.position(info.offset); ob.limit(info.offset + info.size); ByteBuffer b = ob.slice().order(ByteOrder.nativeOrder()); int c = Math.max(1, ch);
            // the middle of the stereo picture: (L + R) / 2 (the singer is almost always there)
            if (enc == AudioFormat.ENCODING_PCM_FLOAT) { while (b.remaining() >= 4 * c) { double m = 0; for (int k = 0; k < c; k++) { float v = b.getFloat(); if (k < 2) m += v; } an.add(m / Math.min(2, c)); } }
            else { while (b.remaining() >= 2 * c) { double m = 0; for (int k = 0; k < c; k++) { short v = b.getShort(); if (k < 2) m += v; } an.add(m / Math.min(2, c) / 32768.0); } }
          }
          codec.releaseOutputBuffer(oi, false);
          if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break;
        }
      }
      byte[] r = an.result();
      return r.length >= 20 ? r : null;
    } finally {
      try { if (codec != null) { codec.stop(); codec.release(); } } catch (Throwable ignored) { }
      try { ex.release(); } catch (Throwable ignored) { }
    }
  }
}
