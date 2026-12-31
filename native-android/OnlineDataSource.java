package com.liquid.flacplayer;

import android.content.Context;
import android.net.Uri;
import androidx.media3.common.C;
import androidx.annotation.Nullable;
import android.util.Log;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSourceException;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.TransferListener;
import androidx.media3.common.Timeline;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.upstream.DefaultAllocator;
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.util.List;
import java.util.Map;

/** Online library: streams a song from its server into the player. Songs on the phone keep using ExoPlayer's own reader. */
final class OnlineDataSource extends BaseDataSource {
  private static volatile boolean waiting;   // the player has no sound left and waits for the server
  private static volatile Uri good;   // the song that has already sent sound
  private final Context ctx; private Uri uri; private InputStream in; private long left; private boolean open;
  private OnlineDataSource(Context c) { super(true); ctx = c; }

  @Override public long open(DataSpec d) throws IOException {
    uri = d.uri; transferInitializing(d);
    OnlineCore.RemoteFile f = OnlineHub.get(ctx).open(uri); in = f.openAt(d.position); long size = f.size();
    if (d.position > size) throw new DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE);
    left = size - d.position; if (d.length != C.LENGTH_UNSET) left = Math.min(left, d.length);
    open = true; transferStarted(d); return left;
  }
  @Override public int read(byte[] b, int off, int len) throws IOException {
    if (len == 0) return 0; if (left == 0) return C.RESULT_END_OF_INPUT;
    int n = in.read(b, off, (int) Math.min(len, left)); if (n < 0) throw new EOFException("the connection was cut");   // the player opens it again at this place
    left -= n; good = uri; bytesTransferred(n); return n;
  }
  @Override public Uri getUri() { return uri; }
  @Override public void close() throws IOException { uri = null; try { if (in != null) in.close(); } finally { in = null; if (open) { open = false; transferEnded(); } } }

  /** Picks the reader by the song's address. */
  static DataSource.Factory factory(final Context c) {
    final DataSource.Factory phone = new DefaultDataSource.Factory(c);
    return () -> new DataSource() {
      final DataSource local = phone.createDataSource(), net = new OnlineDataSource(c); DataSource now;
      @Override public void addTransferListener(TransferListener l) { local.addTransferListener(l); net.addTransferListener(l); }
      @Override public long open(DataSpec d) throws IOException { now = OnlineHub.isOnline(d.uri) ? net : local; return now.open(d); }
      @Override public int read(byte[] b, int o, int n) throws IOException { return now.read(b, o, n); }
      @Override public Uri getUri() { return now == null ? null : now.getUri(); }
      @Override public Map<String, List<String>> getResponseHeaders() { return now == null ? java.util.Collections.<String, List<String>>emptyMap() : now.getResponseHeaders(); }
      @Override public void close() throws IOException { DataSource d = now; now = null; if (d != null) d.close(); }
    };
  }

  static DefaultMediaSourceFactory media(Context c, DefaultExtractorsFactory xf) { return new DefaultMediaSourceFactory(factory(c), xf).setLoadErrorHandlingPolicy(new Patience()); }
  static DefaultLoadControl load(int bytes) { return new Load(bytes); }

  /** { code, message, server } of the last song on a server that stopped (LiquidNative tells the page). */
  static volatile String[] lastError;

  static void attach(final Context ctx, final ExoPlayer p) {
    p.addListener(new Player.Listener() {
      @Override public void onMediaItemTransition(@Nullable MediaItem m, int reason) { online(m); }
      @Override public void onTimelineChanged(androidx.media3.common.Timeline t, int reason) { online(p.getCurrentMediaItem()); }
      private int was = -1, skips = 0;
      @Override public void onPlaybackStateChanged(int st) { waiting = st == Player.STATE_BUFFERING; if (st == Player.STATE_READY) skips = 0; }   // never round and round through songs that are all gone
      private void online(MediaItem m) { boolean on = m != null && m.localConfiguration != null && OnlineHub.isOnline(m.localConfiguration.uri); OnlineDataSource.Load.online = on; int w = on ? C.WAKE_MODE_NETWORK : C.WAKE_MODE_LOCAL; if (w != was) { was = w; p.setWakeMode(w); } }   // Wi-Fi stays awake only while a server is playing
      @Override public void onPlayerError(androidx.media3.common.PlaybackException e) {
        MediaItem m = p.getCurrentMediaItem(); if (m == null || m.localConfiguration == null || !OnlineHub.isOnline(m.localConfiguration.uri)) return;
        OnlineCore.NetError n = OnlineDataSource.cause(e); lastError = new String[] { n == null ? "" : n.code, n == null ? e.getErrorCodeName() : String.valueOf(n.getMessage()), OnlineHub.get(ctx).nameOf(m.localConfiguration.uri) };
        Log.w("LiquidNative", "online: playback stopped: " + e.getErrorCodeName() + " " + n);
        if (n != null && "notfound".equals(n.code) && p.hasNextMediaItem() && ++skips < p.getMediaItemCount()) { boolean play = p.getPlayWhenReady(); p.seekToNextMediaItem(); p.prepare(); p.setPlayWhenReady(play); }   // this one song is gone from the server: on with the next
      }
    });
  }

  /** The server's own error inside a player error, or null. */
  static OnlineCore.NetError cause(Throwable t) { for (; t != null; t = t.getCause()) if (t instanceof OnlineCore.NetError) return (OnlineCore.NetError) t; return null; }

  /** The player's buffer. Songs on the phone start after 0.25 s of sound; when a server's song ran dry it waits for 2.5 s, so a slow connection does not stutter. */
  static final class Load extends DefaultLoadControl {
    static volatile boolean online;
    Load(int bytes) { super(new DefaultAllocator(true, C.DEFAULT_BUFFER_SEGMENT_SIZE), 30_000, 120_000, 250, 500, bytes, false, 0, false); }
    @Override public boolean shouldStartPlayback(Timeline t, MediaSource.MediaPeriodId id, long bufferedUs, float speed, boolean rebuffering, long targetUs) {
      if (rebuffering && online && bufferedUs / Math.max(0.1f, speed) < 2_500_000f) return false;
      return super.shouldStartPlayback(t, id, bufferedUs, speed, rebuffering, targetUs);
    }
  }

  /** A short gap in the connection is waited out (about 30 s, while the buffer keeps playing); a refused sign-in or a missing song is reported at once. */
  static final class Patience extends DefaultLoadErrorHandlingPolicy {
    @Override public long getRetryDelayMsFor(LoadErrorInfo i) {
      OnlineCore.NetError e = cause(i.exception); if (e == null) return !OnlineHub.isOnline(i.loadEventInfo.uri) && i.errorCount > DEFAULT_MIN_LOADABLE_RETRY_COUNT ? C.TIME_UNSET : super.getRetryDelayMsFor(i);   // songs on the phone: as always
      if (waiting && !i.loadEventInfo.uri.equals(good) && i.errorCount > 2) return C.TIME_UNSET;   // never answered while the person waits for sound: say so soon. A next song that is only loaded ahead keeps trying
      return "unreachable".equals(e.code) || "proxy".equals(e.code) ? Math.min(1000L * i.errorCount, 5000L) : C.TIME_UNSET;
    }
    @Override public int getMinimumLoadableRetryCount(int type) { return 8; }
  }
}
