package com.liquid.flacplayer;

import android.content.Intent;
import android.util.Log;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import androidx.annotation.Nullable;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.MediaLibraryService;
import androidx.media3.session.LibraryResult;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Metadata;
import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

/**
 * Ticket T4: owns the ExoPlayer + MediaSession. Media3 draws the notification (cover slot, title, artist line, prev/play/next).
 * T22: the sleep timer lives HERE (not in the WebView), so it works with the screen off.
 * Volume = sleep-timer fade. Everything runs on the main thread (static entry points post to it).
 */
public class PlaybackService extends MediaLibraryService {   // v324: a library service (was MediaSessionService) so Android Auto can browse the songs
  /** Told to the plugin (which tells JS): the timer started / was cancelled / fired. endsInMs = time left (time mode only). */
  public interface SleepListener { void onSleep(boolean active, boolean endOfSong, long endsInMs, boolean fired); }

  static volatile PlaybackService instance;
  static volatile SleepListener sleepListener;

  private static final long FADE_MS = 10_000L;      // the volume falls to 0 over the last 10 seconds
  private static final long TICK_MS = 250L;

  private final Handler main = new Handler(Looper.getMainLooper());
  private MediaLibraryService.MediaLibrarySession session;
  private ExoPlayer player;
  private volatile int sleepMode = 0;                // 0 = no timer, 1 = minutes, 2 = end of this song
  private volatile long sleepEnd = 0L;               // SystemClock.elapsedRealtime() when mode 1 fires
  private float fade = 1f;
  private volatile int sessionId = 0;                // T27: audio session of the player (0 = not known yet)
  private final Runnable tick = new Runnable() { @Override public void run() { sleepTick(); } };
  /* ---------- v119 part 2: earphone / headset buttons ----------
     What reaches the app (the earbuds + the phone decide this, not the app):
       TRIGGR Kraken X1 / Ultrabuds N5 (Bluetooth touch earbuds): the earbuds work out the gesture themselves and send ONE Bluetooth media command:
         1 tap (either earbud) = PLAY / PAUSE, double tap RIGHT = NEXT, double tap LEFT = PREVIOUS  -> handled below.
         triple tap RIGHT / LEFT = volume up / down  -> the phone's own volume (the app just gets louder / quieter, nothing to do here).
         Kraken: long press 2 s LEFT = voice assistant, long press 2 s RIGHT = Gaming Mode. N5: 4 taps = voice assistant, long press 2 s = Game / Music mode.
         Answer / end / reject call = the phone's call app. Gaming Mode + power off = the earbud itself. None of these are sent to a music app.
       boAt BassHeads 225 (wired, 3.5 mm, one inline button; the Reno 7 needs a USB-C adapter): HEADSETHOOK (or PLAY_PAUSE) per press,
         so the presses are counted inside 400 ms: 1 = play / pause, 2 = next, 3 (or more) = previous (confirmed by the user from the boAt manual: Multifunction
         Button, single / double / triple press). Long press 1.5 s = voice assistant, hold 2 s = reject a call: both belong to the phone, not to this app.
     Nothing loaded (the phone's system started this service because of the button, app closed): the last queue is put back from resume.json. */
  private int keyN = 0;   // presses of ONE button counted inside 400 ms (wired headset, or a USB-C adapter)
  private android.widget.Toast keyToast;   // test build: a small toast for every earphone button, so you can SEE whether the phone sends it to the app (remove once it works)
  private void keyMsg(String t) { if (!t.startsWith("Nothing")) return; try {   // BUG-60: no test toast on every earphone press, only the useful hint
    if (keyToast != null) keyToast.cancel(); keyToast = android.widget.Toast.makeText(this, t, android.widget.Toast.LENGTH_SHORT); keyToast.show(); } catch (Exception ignored) { } }
  private static boolean isOn(ExoPlayer pl) { int st = pl.getPlaybackState(); return pl.getPlayWhenReady() && st != Player.STATE_ENDED && st != Player.STATE_IDLE; }
  /** Play. Queue empty = the service was just started by the button: put the last queue back first. */
  private void keyPlay(ExoPlayer pl) {
    if (pl.getMediaItemCount() == 0 && !resumeFromDisk(pl)) { keyMsg("Nothing to play yet: open Liquid Dark and play a song once"); return; }
    if (pl.getPlaybackState() == Player.STATE_IDLE) pl.prepare();
    if (pl.getPlaybackState() == Player.STATE_ENDED) pl.seekToDefaultPosition(0);   // BUG-433: a finished queue starts again from its first song (play() alone does not leave ENDED)
    pl.play();
  }
  /* v148: the Previous / Next buttons of the notification, the lock screen and the Android media control centre.
     Media3 sends those taps through this same key handler as a KeyEvent it builds ITSELF (event time 0, sent by our own package). Real earphone / Bluetooth
     keys are stamped by the phone (event time > 0) and, while the app is alive, come from the system, so they never match this test and keep their old code below.
     Previous from the notification = ExoPlayer's standard rule: more than 3 s into the song = back to the start of it, otherwise (the next tap) = the previous song;
     on the first song it just restarts it instead of doing nothing. Next stays "next song" (no double tap needed). */
  private boolean fromOwnNotification(android.view.KeyEvent k, MediaSession.ControllerInfo c) {
    return k.getEventTime() == 0L && c != null && getPackageName().equals(c.getPackageName());
  }
  /** The screen the media card opens when you tap it: the app's own launcher activity (brings the running app to the front, or starts it). null = could not build it. */
  private android.app.PendingIntent openAppIntent() {
    try {
      android.content.Intent li = getPackageManager().getLaunchIntentForPackage(getPackageName());
      if (li == null) return null;
      li.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
      return android.app.PendingIntent.getActivity(this, 0, li, android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE);
    } catch (Throwable t) { Log.w("LiquidNative", "open-app intent failed: " + t); return null; }
  }
  private static void notificationPrevious(ExoPlayer pl) { if (pl.getMediaItemCount() > 0) pl.seekToPrevious(); }
  private final Runnable keyDo = new Runnable() { @Override public void run() {
    int n = keyN; keyN = 0; ExoPlayer pl = player; if (pl == null || n < 1) return;
    if (n == 1) { keyMsg("Earphones: play / pause"); if (isOn(pl)) pl.pause(); else keyPlay(pl); }
    else if (n == 2) { keyMsg("Earphones: next song"); if (pl.getMediaItemCount() > 0) pl.seekToNextMediaItem(); }
    else { keyMsg("Earphones: previous song"); if (pl.getMediaItemCount() > 0) pl.seekToPreviousMediaItem(); }
  } };

  @Override
  public void onCreate() {
    super.onCreate();
    // Bigger read-ahead buffer, scaled to the phone's RAM (1/64 of it, between 16 and 128 MB): smoother playback from slow or external storage.
    long ram = 0; try { android.app.ActivityManager.MemoryInfo mi = new android.app.ActivityManager.MemoryInfo(); ((android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE)).getMemoryInfo(mi); ram = mi.totalMem; } catch (Exception ignored) { }
    int bufBytes = (int) Math.max(16L << 20, Math.min(128L << 20, ram / 64));
    /* v320 (owner: "dragging the bar snaps back to where it is playing"): files with no seek index (raw .aac / ADTS, MP3 without a Xing / VBRI
       header, AMR, files shared from other apps) were NOT seekable, so ExoPlayer ignored every seek and the bar jumped back. Constant-bitrate seeking
       estimates the byte position from the bitrate, so every such file can be seeked (exact for CBR, close for VBR). */
    DefaultExtractorsFactory xf = new DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true).setConstantBitrateSeekingAlwaysEnabled(true);
    ExoPlayer p = new ExoPlayer.Builder(this)
        .setMediaSourceFactory(new DefaultMediaSourceFactory(this, xf))
        .setLoadControl(new DefaultLoadControl.Builder().setBufferDurationsMs(30_000, 120_000, 250, 500).setTargetBufferBytes(bufBytes).build())   // v322 (owner: "the song does not switch at once when I tap the line"): after a seek it waits for 0.25 s of sound, not 1.5 s (3 s after a stall) - every song is a file on the phone, read in milliseconds
        .setAudioAttributes(new AudioAttributes.Builder().setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).setUsage(C.USAGE_MEDIA).build(), true)
        .setHandleAudioBecomingNoisy(true)
        .setWakeMode(C.WAKE_MODE_LOCAL)
        .build();
    player = p;
    ListenTracker.attach(this, p);   // statistics: counts real playback inside the service, independent of the app UI
    p.addListener(new Player.Listener() {
      @Override public void onAudioSessionIdChanged(int id) { announce(id); }   // T27: the system equalizer attaches to this session
      @Override public void onMediaItemTransition(@Nullable MediaItem m, int reason) { rgText = ""; rgFactor = 1f; if (!xfSwitching) xfKillSoft(); xfDropWarm(); applyVolume(); widgetPush(); resumeSoon(); xfStudySoon(); }   // v324: a new song: its own ReplayGain arrives with onMetadata
      @Override public void onMetadata(Metadata md) { onTags(md); }   // v324: ReplayGain / R128 tags of the song that just started
      @Override public void onIsPlayingChanged(boolean playing) { widgetPush(); if (!playing) resumeSoon(); if (xfOut != null) { if (playing) xfOut.play(); else xfOut.pause(); } xfArm(); }   // v324: the fading-out song pauses with the main one   // paused: remember the position
      @Override public void onTimelineChanged(androidx.media3.common.Timeline t, int reason) { resumeSoon(); xfStudySoon(); }   // v330: a new next song is studied too
      @Override public void onPositionDiscontinuity(Player.PositionInfo o, Player.PositionInfo n, int reason) { if (reason == Player.DISCONTINUITY_REASON_SEEK && !xfSwitching) { xfDropWarm(); xfArm(); } }   // v330: a seek: the buffered blend point is no longer right
      @Override public void onMediaMetadataChanged(androidx.media3.common.MediaMetadata md) { widgetPush(); }   // T21: every new song gets its own volume
      @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
        // T22 "end of this song": ExoPlayer pauses itself exactly at the end of the song; that is our signal
        if (sleepMode == 2 && !playWhenReady && reason == Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM) fireSleep();
      }
      @Override public void onPlaybackStateChanged(int state) { if (sleepMode != 0 && state == Player.STATE_ENDED) fireSleep(); }   // queue ran out first: the timer is done too
    });
    MediaLibrarySession.Builder sessionBuilder = new MediaLibrarySession.Builder(this, p, new MediaLibrarySession.Callback() {
      /* v119: earphone / headset buttons, wired and Bluetooth (what each earphone sends: see the block above keyN). Every key is written to the phone log
         (Settings > Copy log, lines "earphone key") so you can see if the phone sends it at all. */
      @Override public boolean onMediaButtonEvent(MediaSession s, MediaSession.ControllerInfo c, android.content.Intent i) {
        android.view.KeyEvent k = i == null ? null : (android.view.KeyEvent) i.getParcelableExtra(android.content.Intent.EXTRA_KEY_EVENT);
        if (k == null) return false;
        if (casting) return false;   // v324: while casting the default handling drives the Chromecast (the session's player)
        int kc = k.getKeyCode(), act = k.getAction();
        Log.w("LiquidNative", "earphone key " + android.view.KeyEvent.keyCodeToString(kc) + (act == android.view.KeyEvent.ACTION_DOWN ? " down" : " up") + " repeat=" + k.getRepeatCount());
        boolean ours = kc == android.view.KeyEvent.KEYCODE_HEADSETHOOK || kc == android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || kc == android.view.KeyEvent.KEYCODE_MEDIA_NEXT
            || kc == android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS || kc == android.view.KeyEvent.KEYCODE_MEDIA_PLAY || kc == android.view.KeyEvent.KEYCODE_MEDIA_PAUSE
            || kc == android.view.KeyEvent.KEYCODE_MEDIA_STOP || kc == android.view.KeyEvent.KEYCODE_MEDIA_FAST_FORWARD || kc == android.view.KeyEvent.KEYCODE_MEDIA_REWIND;
        if (act != android.view.KeyEvent.ACTION_DOWN || k.getRepeatCount() != 0) return ours;   // key up / auto-repeat: nothing more to do (but do not let the default handler act twice)
        ExoPlayer pl = player; if (pl == null) return false;
        if (kc == android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS && fromOwnNotification(k, c)) { Log.w("LiquidNative", "notification previous: restart / previous song"); notificationPrevious(pl); return true; }   // v148: notification button only
        switch (kc) {
          case android.view.KeyEvent.KEYCODE_HEADSETHOOK:
          case android.view.KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: keyN++; main.removeCallbacks(keyDo); main.postDelayed(keyDo, 400); return true;
          case android.view.KeyEvent.KEYCODE_MEDIA_PLAY: keyMsg("Earphones: play"); keyPlay(pl); return true;
          case android.view.KeyEvent.KEYCODE_MEDIA_PAUSE:
          case android.view.KeyEvent.KEYCODE_MEDIA_STOP: keyMsg("Earphones: pause"); pl.pause(); return true;
          case android.view.KeyEvent.KEYCODE_MEDIA_NEXT: keyMsg("Earphones: next song"); if (pl.getMediaItemCount() > 0) pl.seekToNextMediaItem(); return true;
          case android.view.KeyEvent.KEYCODE_MEDIA_PREVIOUS: keyMsg("Earphones: previous song"); if (pl.getMediaItemCount() > 0) pl.seekToPreviousMediaItem(); return true;
          case android.view.KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: keyMsg("Earphones: forward"); pl.seekForward(); return true;
          case android.view.KeyEvent.KEYCODE_MEDIA_REWIND: keyMsg("Earphones: back"); pl.seekBack(); return true;
          default: return false;
        }
      }
      /* ---------- v324: Android Auto browsing (src: AutoLibrary). Settings > Playback > Android Auto off = the car sees an empty library. ---------- */
      @Override public ListenableFuture<LibraryResult<MediaItem>> onGetLibraryRoot(MediaLibrarySession s, MediaSession.ControllerInfo c, @Nullable MediaLibraryService.LibraryParams params) {
        MediaItem root = new MediaItem.Builder().setMediaId(AutoLibrary.ROOT).setMediaMetadata(new androidx.media3.common.MediaMetadata.Builder().setTitle("Liquid Dark").setIsBrowsable(true).setIsPlayable(false)
            .setMediaType(androidx.media3.common.MediaMetadata.MEDIA_TYPE_FOLDER_MIXED).build()).build();
        return Futures.immediateFuture(LibraryResult.ofItem(root, params));
      }
      @Override public ListenableFuture<LibraryResult<ImmutableList<MediaItem>>> onGetChildren(MediaLibrarySession s, MediaSession.ControllerInfo c, String parentId, int page, int pageSize, @Nullable MediaLibraryService.LibraryParams params) {
        AutoLibrary a = AutoLibrary.get(PlaybackService.this);
        List<MediaItem> all = a.on ? a.children(parentId) : new ArrayList<MediaItem>();
        int from = Math.max(0, page) * Math.max(1, pageSize), to = Math.min(all.size(), from + Math.max(1, pageSize));
        return Futures.immediateFuture(LibraryResult.ofItemList(from < to ? all.subList(from, to) : new ArrayList<MediaItem>(), params));
      }
      @Override public ListenableFuture<LibraryResult<MediaItem>> onGetItem(MediaLibrarySession s, MediaSession.ControllerInfo c, String mediaId) {
        MediaItem m = AutoLibrary.get(PlaybackService.this).item(mediaId);
        return Futures.immediateFuture(m != null ? LibraryResult.ofItem(m, null) : LibraryResult.ofError(LibraryResult.RESULT_ERROR_BAD_VALUE));
      }
      /** The app sends songs with their files; the car sends only ids ("<list>|<song>"): those are looked up. While casting every file gets its cast address. */
      @Override public ListenableFuture<List<MediaItem>> onAddMediaItems(MediaSession s, MediaSession.ControllerInfo c, List<MediaItem> items) {
        AutoLibrary a = null; List<MediaItem> out = new ArrayList<>();
        for (MediaItem m : items) {
          MediaItem r = m;
          if (m.localConfiguration == null) { if (a == null) a = AutoLibrary.get(PlaybackService.this); MediaItem f = a.item(m.mediaId); if (f != null) r = f; }
          if (casting && castB != null) r = castB.forCast(r);
          out.add(r);
        }
        return Futures.immediateFuture(out);
      }
      /** Tapping one song in the car plays its whole list (album, artist, playlist ...) from that song. */
      @Override public ListenableFuture<MediaSession.MediaItemsWithStartPosition> onSetMediaItems(MediaSession s, MediaSession.ControllerInfo c, List<MediaItem> items, int startIndex, long startPositionMs) {
        if (items.size() == 1 && items.get(0).localConfiguration == null && items.get(0).mediaId.contains("|")) {
          Object[] e = AutoLibrary.get(PlaybackService.this).expand(items.get(0).mediaId);
          if (e != null) { @SuppressWarnings("unchecked") List<MediaItem> l = (List<MediaItem>) e[0]; if (casting && castB != null) l = castB.forCast(l);
            return Futures.immediateFuture(new MediaSession.MediaItemsWithStartPosition(l, (Integer) e[1], 0L)); }
        }
        final int si = startIndex; final long sp = startPositionMs;
        return Futures.transform(onAddMediaItems(s, c, items), l -> new MediaSession.MediaItemsWithStartPosition(l, si, sp), com.google.common.util.concurrent.MoreExecutors.directExecutor());
      }
    });
    android.app.PendingIntent openApp = openAppIntent();   // v148: tapping the media card (media control centre, lock screen, notification) opens the app
    if (openApp != null) sessionBuilder.setSessionActivity(openApp);
    session = sessionBuilder.build();
    instance = this;
    fxApply(loadFx());   // v324: the saved crossfade / levelling / speed / skip silence / casting choices (the app sends them again when it opens)
    announce(p.getAudioSessionId());
  }

  /* ---------- v119 part 2: remember the queue so an earphone button can start playback when the app was closed ----------
     filesDir/resume.json = { index, pos (ms), repeat, items: [ { uri, id, title, artist, album, albumArtist, no, cover } ] } for up to 1000 songs from just before the
     current one. Written (on a helper thread, temp file + rename) 0.8 s after a song change, a pause or a queue edit; read only when a button arrives and the queue is empty. */
  private static final String RESUME_FILE = "resume.json";
  private static final Object RESUME_LOCK = new Object();
  private boolean hadItems = false;
  private final Runnable resumeSave = new Runnable() { @Override public void run() { saveResume(); } };
  private void resumeSoon() { main.removeCallbacks(resumeSave); main.postDelayed(resumeSave, 800); }

  private static String txt(CharSequence c) { return c == null ? "" : c.toString(); }

  private void saveResume() { saveResume(false); }
  private void saveResume(final boolean sync) {   // BUG-62: sync = onDestroy writes the small file on this thread, so it is finished before the service goes away
    ExoPlayer p = player; if (p == null) return;
    int n = p.getMediaItemCount();
    if (n == 0) {   // BUG-435: never wipe the saved queue at a plain service start, but when this player HAD songs and the person emptied it, the saved queue goes too
      if (!hadItems) return;
      hadItems = false;
      final File df = new File(getFilesDir(), RESUME_FILE);
      Runnable del = new Runnable() { @Override public void run() { synchronized (RESUME_LOCK) { try { df.delete(); } catch (Exception e) { Log.w("LiquidNative", "resume clear failed: " + e); } } } };
      if (sync) del.run(); else new Thread(del, "lf-resume").start();
      return;
    }
    hadItems = true;
    try {
      int cur = Math.max(0, Math.min(p.getCurrentMediaItemIndex(), n - 1));
      int from = Math.max(0, cur - 20), to = Math.min(n, from + 1000), idx = 0;
      JSONArray arr = new JSONArray();
      for (int i = from; i < to; i++) {
        MediaItem m = p.getMediaItemAt(i);
        if (m.localConfiguration == null) { if (i == cur) idx = arr.length(); continue; }   // no address = cannot be played again (BUG-61: resume at the next playable item, not item 0)
        if (i == cur) idx = arr.length();
        androidx.media3.common.MediaMetadata md = m.mediaMetadata;
        JSONObject o = new JSONObject();
        o.put("uri", m.localConfiguration.uri.toString()); o.put("id", m.mediaId);
        o.put("title", txt(md.title)); o.put("artist", txt(md.artist)); o.put("album", txt(md.albumTitle)); o.put("albumArtist", txt(md.albumArtist));
        o.put("no", md.trackNumber == null ? 0 : md.trackNumber.intValue());
        if (md.artworkUri != null && "file".equals(md.artworkUri.getScheme()) && md.artworkUri.getPath() != null) o.put("cover", md.artworkUri.getPath());
        arr.put(o);
      }
      if (arr.length() == 0) return;
      JSONObject root = new JSONObject();
      // BUG-434: a song that has ended restarts at 0, not at its end
      root.put("index", idx);
      root.put("pos", p.getPlaybackState() == Player.STATE_ENDED ? 0L : Math.max(0L, p.getCurrentPosition()));
      root.put("repeat", p.getRepeatMode()); root.put("items", arr);
      final byte[] bytes = root.toString().getBytes(StandardCharsets.UTF_8);
      final File dir = getFilesDir();
      Runnable writer = new Runnable() { @Override public void run() {
        synchronized (RESUME_LOCK) {
          try {
            File f = new File(dir, RESUME_FILE), tmp = new File(dir, RESUME_FILE + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(bytes); out.getFD().sync(); }
            if (!tmp.renameTo(f)) { f.delete(); tmp.renameTo(f); }
          } catch (Exception e) { Log.w("LiquidNative", "resume save failed: " + e); }
        }
      } };
      if (sync) writer.run(); else new Thread(writer, "lf-resume").start();
    } catch (Exception e) { Log.w("LiquidNative", "resume save failed: " + e); }
  }

  /** Load the saved queue into the (empty) player, paused, at the saved song + position. false = nothing saved / unreadable. */
  private boolean resumeFromDisk(ExoPlayer pl) {
    try {
      File f = new File(getFilesDir(), RESUME_FILE);
      if (!f.exists()) return false;
      ByteArrayOutputStream bo = new ByteArrayOutputStream();
      synchronized (RESUME_LOCK) { try (FileInputStream in = new FileInputStream(f)) { byte[] b = new byte[16384]; int r; while ((r = in.read(b)) > 0) bo.write(b, 0, r); } }
      JSONObject root = new JSONObject(new String(bo.toByteArray(), StandardCharsets.UTF_8));
      JSONArray arr = root.getJSONArray("items");
      List<MediaItem> list = new ArrayList<MediaItem>();
      for (int i = 0; i < arr.length(); i++) {
        JSONObject it = arr.getJSONObject(i);
        String ar = it.optString("artist"), al = it.optString("album"), aa = it.optString("albumArtist"), cv = it.optString("cover", "");
        androidx.media3.common.MediaMetadata.Builder mb = new androidx.media3.common.MediaMetadata.Builder().setTitle(it.optString("title")).setArtist(ar).setAlbumTitle(al)
            .setAlbumArtist(aa.isEmpty() ? ar : aa).setTrackNumber(it.optInt("no", 0) > 0 ? Integer.valueOf(it.optInt("no", 0)) : null)
            .setDisplayTitle(it.optString("title")).setSubtitle(ar + (al.isEmpty() ? "" : " \u2022 " + al)).setDescription(al);
        if (!cv.isEmpty()) mb.setArtworkUri(android.net.Uri.fromFile(new File(cv)));
        list.add(new MediaItem.Builder().setUri(it.optString("uri")).setMediaId(it.optString("id")).setMediaMetadata(mb.build()).build());
      }
      if (list.isEmpty()) return false;
      int idx = Math.max(0, Math.min(root.optInt("index", 0), list.size() - 1));
      int rep = root.optInt("repeat", Player.REPEAT_MODE_OFF);
      pl.setShuffleModeEnabled(false);                                       // the app (JS) owns shuffle; ExoPlayer's own shuffle stays off
      pl.setRepeatMode(rep == Player.REPEAT_MODE_ONE || rep == Player.REPEAT_MODE_ALL ? rep : Player.REPEAT_MODE_OFF);
      pl.setMediaItems(list, idx, Math.max(0L, root.optLong("pos", 0L)));
      pl.prepare();
      return true;
    } catch (Exception e) { Log.w("LiquidNative", "resume load failed: " + e); return false; }
  }

  /* ---------- v106: home screen widget ---------- */
  private void widgetPush() {
    ExoPlayer p = player; if (p == null) return;
    androidx.media3.common.MediaMetadata md = p.getMediaMetadata();
    String cover = md.artworkUri != null && "file".equals(md.artworkUri.getScheme()) && md.artworkUri.getPath() != null ? md.artworkUri.getPath() : "";   // v148: for the large Now Playing widget
    LiquidWidget.push(this, md.title == null ? "" : md.title.toString(), md.artist == null ? "" : md.artist.toString(), md.albumTitle == null ? "" : md.albumTitle.toString(), cover, p.isPlaying());
  }

  /** A widget button was tapped. With the service alive, drive the player; otherwise open the app. */
  static void widgetCmd(final android.content.Context c, final String a) {
    new Handler(Looper.getMainLooper()).post(new Runnable() { @Override public void run() {
      PlaybackService s = instance; ExoPlayer p = s == null ? null : s.player;
      if (p == null || p.getMediaItemCount() == 0) {
        Intent i = c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());
        if (i != null) { i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); try { c.startActivity(i); } catch (Exception ignored) { } }
        return;
      }
      if (LiquidWidget.A_PLAY.equals(a)) { if (p.isPlaying()) p.pause(); else { if (p.getPlaybackState() == androidx.media3.common.Player.STATE_IDLE) p.prepare(); p.play(); } }   // BUG-339: restart after a playback error
      else if (LiquidWidget.A_NEXT.equals(a)) p.seekToNextMediaItem();
      else if (LiquidWidget.A_PREV.equals(a)) p.seekToPrevious();
    } });
  }

  @Nullable @Override
  public MediaLibraryService.MediaLibrarySession onGetSession(MediaSession.ControllerInfo info) { return session; }

  /** v54: the notification must keep the song, artist and album (and stay on the lock screen) when you PAUSE. By default Media3 leaves the
   *  foreground state on pause, so the system may drop the notification / kill the service and the info disappears. While a song is loaded
   *  we stay in the foreground; when the queue is empty (or playback ended for good) we let the default behaviour remove it. */
  @Override
  public void onUpdateNotification(MediaSession s, boolean startInForegroundRequired) {
    boolean loaded = s != null && s.getPlayer().getMediaItemCount() > 0 && s.getPlayer().getPlaybackState() != Player.STATE_IDLE;
    super.onUpdateNotification(s, startInForegroundRequired || loaded);
  }

  @Override
  public void onDestroy() {
    instance = null;
    main.removeCallbacks(tick); main.removeCallbacks(resumeSave); saveResume(true);
    announce(0);
    ListenTracker.detach();
    try { LiquidWidget.push(this, "", "", "", "", false); } catch (Throwable ignored) { }   // BUG-175: the widgets show the stopped state, not the last song and the pause icon
    xfKill(); main.removeCallbacks(xfStudyTick); if (edges != null) { edges.shutdown(); edges = null; } if (castB != null) { try { castB.stop(); } catch (Throwable ignored) { } castB = null; }
    if (session != null) { if (session.getPlayer() != player && player != null) player.release(); session.getPlayer().release(); session.release(); session = null; }
    player = null;
    super.onDestroy();
  }

  /* ---------- T27: system equalizer. Tell Android which audio session we play on (apps like the system EQ then attach to it); 0 = closing. ---------- */
  private void announce(int id) {
    if (id != 0 && id == sessionId) return;
    int old = sessionId;
    if (old != 0) effectIntent(android.media.audiofx.AudioEffect.ACTION_CLOSE_AUDIO_EFFECT_CONTROL_SESSION, old);
    sessionId = id;
    if (id != 0) effectIntent(android.media.audiofx.AudioEffect.ACTION_OPEN_AUDIO_EFFECT_CONTROL_SESSION, id);
  }

  private void effectIntent(String action, int id) {
    android.content.Intent i = new android.content.Intent(action);
    i.putExtra(android.media.audiofx.AudioEffect.EXTRA_AUDIO_SESSION, id);
    i.putExtra(android.media.audiofx.AudioEffect.EXTRA_PACKAGE_NAME, getPackageName());
    i.putExtra(android.media.audiofx.AudioEffect.EXTRA_CONTENT_TYPE, android.media.audiofx.AudioEffect.CONTENT_TYPE_MUSIC);
    sendBroadcast(i);
  }

  /** Audio session id of the running player, 0 when nothing has started. */
  static int audioSession() { PlaybackService s = instance; return s == null ? 0 : s.sessionId; }

  /* ---------- T21: volume ---------- */
  private void applyVolume() {
    if (player == null) return;
    player.setVolume(fade * rgFactor * xfIn);
    if (xfOut != null) xfOut.setVolume(fade * xfOutRg * xfOutVol);
  }

  /* ================= v324 (owner): crossfade, volume levelling (ReplayGain), speed + pitch, skip silence, casting =================
     The app sends the choices with setFx (LiquidNative.setAudioFx); they are also saved, so earphone / widget / car playback uses them while the app is closed. */
  private static final String FX_PREFS = "lf-fx";
  private long xfMs = 0; private String rgMode = "off"; private double rgPreDb = 0; private float speed = 1f, pitch = 1f; private boolean skipSil = false, castWanted = true;
  private float rgFactor = 1f; private String rgText = "";
  private ExoPlayer xfOut; private float xfOutVol = 1f, xfOutRg = 1f, xfIn = 1f; private long xfStart = 0; private boolean xfSwitching = false;
  private CastBridge castB; private volatile boolean casting = false;
  static volatile CastListener castListener;
  public interface CastListener { void onCast(boolean on, String name); }
  private final Runnable xfTick = new Runnable() { @Override public void run() { xfStep(); } };

  /** From the plugin (any thread). */
  static void setFx(final JSONObject fx) {
    final PlaybackService s = instance;
    if (s == null) { saveFxStatic(fx); return; }
    s.main.post(new Runnable() { @Override public void run() { s.saveFx(fx); s.fxApply(fx); } });
  }
  private static volatile JSONObject pendingFx;
  private static void saveFxStatic(JSONObject fx) { pendingFx = fx; }
  private void saveFx(JSONObject fx) { try { getSharedPreferences(FX_PREFS, MODE_PRIVATE).edit().putString("fx", fx.toString()).apply(); } catch (Throwable ignored) { } }
  private JSONObject loadFx() {
    JSONObject p = pendingFx; if (p != null) { pendingFx = null; saveFx(p); return p; }
    try { return new JSONObject(getSharedPreferences(FX_PREFS, MODE_PRIVATE).getString("fx", "{}")); } catch (Throwable t) { return new JSONObject(); }
  }
  private void fxApply(JSONObject fx) {
    if (player == null || fx == null) return;
    xfMs = Math.max(0, Math.min(12000, fx.optLong("crossfadeMs", 0)));
    rgMode = fx.optString("rgMode", "off"); rgPreDb = Math.max(-6, Math.min(6, fx.optDouble("rgPreDb", 0)));
    speed = (float) Math.max(0.5, Math.min(2, fx.optDouble("speed", 1))); pitch = (float) Math.max(0.5, Math.min(2, fx.optDouble("pitch", 1)));
    skipSil = fx.optBoolean("skipSilence", false); castWanted = fx.optBoolean("cast", true);
    try { player.setPlaybackParameters(new PlaybackParameters(speed, pitch)); } catch (Throwable t) { Log.w("LiquidNative", "speed: " + t); }
    try { player.setSkipSilenceEnabled(skipSil); } catch (Throwable t) { Log.w("LiquidNative", "skip silence: " + t); }
    rgFactor = "off".equals(rgMode) ? 1f : AudioFxMath.factor(AudioFxMath.pick(rgText, rgMode), rgPreDb);
    if (xfMs == 0) xfKill(); else xfStudySoon();   // v330: crossfade on: study the current / next song in the background
    applyVolume(); xfArm();
    if (castWanted) { if (castB == null) { castB = new CastBridge(this, this::castChanged); if (!castB.start()) castB = null; } }
    else if (castB != null) { castB.stop(); castB = null; if (casting) castChanged(false, "", null); }
  }

  /* --- volume levelling: every tag text of the song is searched for the ReplayGain / R128 keys --- */
  private void onTags(Metadata md) {
    if (md == null) return;
    StringBuilder b = new StringBuilder(rgText);
    for (int i = 0; i < md.length(); i++) { try { b.append('\n').append(String.valueOf(md.get(i))); } catch (Throwable ignored) { } }
    rgText = b.length() > 20000 ? b.substring(b.length() - 20000) : b.toString();
    if (!"off".equals(rgMode)) { rgFactor = AudioFxMath.factor(AudioFxMath.pick(rgText, rgMode), rgPreDb); applyVolume(); }
  }

  /* --- crossfade, v330 (owner: "listen to the song, like Apple Music / Spotify"):
     A few seconds after a song starts, EdgeScanner decodes its last 40 s and the next song's first 15 s in the background (AudioEdges):
     where the music really ends (silence after it is skipped), whether it fades out by itself, where the next song's music starts, whether it starts softly.
     The blend then starts at the right moment. The helper player for the outgoing song is made and buffered ~5 s BEFORE the blend (paused,
     silent), so nothing loads at the moment of the blend. The next track of the same album is never blended (albums play straight on).
     If the study is not ready (a skip near the end, a file the phone can not decode) the plain timing is used: the player NEVER waits for it. --- */
  private EdgeScanner edges; private AudioEdges.Tail xfTail; private AudioEdges.Head xfHead; private String xfTailKey = "", xfHeadKey = "";
  private AudioEdges.Plan xfPlan = new AudioEdges.Plan(), xfRun = new AudioEdges.Plan(); private ExoPlayer xfWarm; private long xfWarmAt = -1, xfLenMs = 0;
  private final Runnable xfStudyTick = new Runnable() { @Override public void run() { xfStudy(); } };
  private static String uriOf(MediaItem m) { return m != null && m.localConfiguration != null ? String.valueOf(m.localConfiguration.uri) : ""; }
  /** the next song is the next track of the same album: play it straight on (gapless), like Apple Music */
  static boolean albumNext(androidx.media3.common.MediaMetadata a, androidx.media3.common.MediaMetadata b) {
    if (a == null || b == null || a.albumTitle == null || b.albumTitle == null) return false;
    if (!String.valueOf(a.albumTitle).trim().equalsIgnoreCase(String.valueOf(b.albumTitle).trim()) || String.valueOf(a.albumTitle).trim().isEmpty()) return false;
    return a.trackNumber != null && b.trackNumber != null && b.trackNumber == a.trackNumber + 1;
  }
  private void xfStudySoon() { main.removeCallbacks(xfStudyTick); if (xfMs > 0) main.postDelayed(xfStudyTick, 2500); }   // after the song has started: never competes with its loading
  private void xfStudy() {
    ExoPlayer p = player; if (p == null || xfMs <= 0 || casting) return;
    if (edges == null) edges = new EdgeScanner(this);
    final String cur = uriOf(p.getCurrentMediaItem()), nxt = p.hasNextMediaItem() ? uriOf(p.getMediaItemAt(p.getNextMediaItemIndex())) : "";
    if (!cur.isEmpty() && !cur.equals(xfTailKey)) { xfTailKey = cur; xfTail = null; edges.tail(cur, r -> main.post(() -> { if (cur.equals(xfTailKey)) { xfTail = r; xfReplan(); } })); }
    if (!nxt.isEmpty() && !nxt.equals(xfHeadKey)) { xfHeadKey = nxt; xfHead = null; edges.head(nxt, r -> main.post(() -> { if (nxt.equals(xfHeadKey)) { xfHead = r; xfReplan(); } })); }
    xfReplan();
  }
  private void xfReplan() {
    ExoPlayer p = player; if (p == null) return;
    long dur = p.getDuration(); if (dur == C.TIME_UNSET || dur <= 0) { xfPlan = new AudioEdges.Plan(); return; }
    boolean album = p.hasNextMediaItem() && albumNext(p.getMediaMetadata(), p.getMediaItemAt(p.getNextMediaItemIndex()).mediaMetadata);
    String cur = uriOf(p.getCurrentMediaItem()), nxt = p.hasNextMediaItem() ? uriOf(p.getMediaItemAt(p.getNextMediaItemIndex())) : "";
    xfPlan = AudioEdges.plan(cur.equals(xfTailKey) ? xfTail : null, nxt.equals(xfHeadKey) ? xfHead : null, dur, xfMs, album);
  }
  private void xfArm() { main.removeCallbacks(xfTick); if (xfMs > 0 && player != null && player.isPlaying() && !casting) main.postDelayed(xfTick, 200); }
  private void xfStep() {
    ExoPlayer p = player; if (p == null || casting) return;
    if (xfOut != null) {   // fading
      double k = (SystemClock.elapsedRealtime() - xfStart) / (double) Math.max(1, xfLenMs);
      float[] v = AudioEdges.gains(xfRun, k); xfOutVol = v[0]; xfIn = v[1]; applyVolume();   // xfRun = the plan of THIS blend (the next song's own study must not change it half way)
      if (k >= 1) xfKill();
      else { main.postDelayed(xfTick, 40); return; }
    }
    if (xfMs <= 0 || !p.isPlaying()) return;
    long dur = p.getDuration(), pos = p.getCurrentPosition();
    if (dur == C.TIME_UNSET || dur <= 0) { main.postDelayed(xfTick, 1000); return; }
    xfReplan();
    boolean ok = xfPlan.blend && AudioFxMath.canCrossfade(Math.min(xfMs, xfPlan.lengthMs), dur, 0, p.hasNextMediaItem(), p.getRepeatMode() == Player.REPEAT_MODE_ONE) && sleepMode != 2;
    if (!ok) { xfDropWarm(); main.postDelayed(xfTick, 1000); return; }
    long at = xfPlan.startAt, left = at - pos;
    if (left <= 6000 && left > 250 && xfWarm == null) xfMakeWarm(p, at);              // buffer the outgoing song's end now, silently
    if (left <= 25 && dur - pos > 300) { xfBegin(p, pos); return; }
    main.postDelayed(xfTick, left > 8000 ? 1000 : left > 600 ? 100 : 20);
  }
  private ExoPlayer xfNewPlayer() {
    ExoPlayer o = new ExoPlayer.Builder(this).setMediaSourceFactory(new DefaultMediaSourceFactory(this, new DefaultExtractorsFactory().setConstantBitrateSeekingEnabled(true).setConstantBitrateSeekingAlwaysEnabled(true)))
        .setAudioAttributes(new AudioAttributes.Builder().setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).setUsage(C.USAGE_MEDIA).build(), false).build();
    o.setPlaybackParameters(new PlaybackParameters(speed, pitch)); o.setSkipSilenceEnabled(skipSil);
    return o;
  }
  private void xfMakeWarm(ExoPlayer p, long at) {
    MediaItem cur = p.getCurrentMediaItem(); if (cur == null) return;
    try { ExoPlayer o = xfNewPlayer(); o.setVolume(0f); o.setMediaItem(cur, at); o.setPlayWhenReady(false); o.prepare(); xfWarm = o; xfWarmAt = at; }
    catch (Throwable t) { Log.w("LiquidNative", "crossfade warm: " + t); xfDropWarm(); }
  }
  private void xfDropWarm() { ExoPlayer o = xfWarm; xfWarm = null; xfWarmAt = -1; if (o != null) { try { o.release(); } catch (Throwable ignored) { } } }
  private void xfBegin(ExoPlayer p, long pos) {
    MediaItem cur = p.getCurrentMediaItem(); if (cur == null) { xfArm(); return; }
    try {
      ExoPlayer o = xfWarm; xfWarm = null;
      if (o == null || Math.abs(xfWarmAt - pos) > 400) { if (o != null) o.release(); o = xfNewPlayer(); o.setMediaItem(cur, pos + 60); o.prepare(); }   // no warm player (a seek just before): the old way
      else if (Math.abs(xfWarmAt - pos) > 10) o.seekTo(pos);   // line it up with the main player to the millisecond (inside what is already buffered: no loading)
      xfWarmAt = -1;
      xfOutRg = rgFactor; xfOutVol = 1f; o.setVolume(fade * xfOutRg); o.play();
      xfRun = xfPlan; xfOut = o; xfLenMs = Math.max(500, (long) (xfRun.lengthMs / Math.max(0.25f, speed)));
      xfSwitching = true; xfIn = xfPlan.fadeIn ? 0f : 1f; int ni = p.getNextMediaItemIndex(); p.seekTo(ni, Math.max(0, xfPlan.nextStart)); xfSwitching = false;   // the main player (notification, app, statistics) moves on at once, at the next song's real start
      xfStart = SystemClock.elapsedRealtime(); applyVolume();
      main.postDelayed(xfTick, 40);
    } catch (Throwable t) { Log.w("LiquidNative", "crossfade: " + t); xfKill(); }
  }
  /** Ends the fade: the old song stops, the new one is at full volume. */
  private void xfKill() { main.removeCallbacks(xfTick); xfDropWarm(); ExoPlayer o = xfOut; xfOut = null; xfIn = 1f; if (o != null) { try { o.release(); } catch (Throwable ignored) { } } if (player != null) applyVolume(); xfArm(); }
  /** A skip / a new queue during the fade: the old song stops at once. */
  private void xfKillSoft() { if (xfOut != null) xfKill(); }

  /* --- casting --- */
  private void castChanged(boolean on, String name, androidx.media3.cast.CastPlayer cp) {
    ExoPlayer local = player; if (local == null || session == null) return;
    if (on && cp != null && !casting) {
      xfKill();
      List<MediaItem> items = new ArrayList<>(); for (int i = 0; i < local.getMediaItemCount(); i++) items.add(castB.forCast(local.getMediaItemAt(i)));
      int idx = Math.max(0, local.getCurrentMediaItemIndex()); long pos = Math.max(0, local.getCurrentPosition()); boolean play = local.getPlayWhenReady();
      local.pause();
      casting = true;
      if (!items.isEmpty()) { cp.setMediaItems(items, idx, pos); cp.setRepeatMode(local.getRepeatMode()); cp.prepare(); cp.setPlayWhenReady(play); }
      session.setPlayer(cp);
    } else if (!on && casting) {
      int idx = 0; long pos = 0; boolean play = false;
      if (cp != null) { long[] w = CastBridge.where(cp); idx = (int) w[0]; pos = w[1]; play = cp.getPlayWhenReady(); }
      casting = false;
      session.setPlayer(local);
      if (local.getMediaItemCount() > 0) { local.seekTo(Math.min(Math.max(0, idx), local.getMediaItemCount() - 1), pos); if (play) { local.prepare(); local.play(); } }
    }
    CastListener l = castListener; if (l != null) l.onCast(on, name == null ? "" : name);
  }
  static void castStop() { final PlaybackService s = instance; if (s != null) s.main.post(new Runnable() { @Override public void run() { if (s.castB != null) s.castB.endSession(); } }); }
  static com.google.android.gms.cast.framework.CastContext castContext() { PlaybackService s = instance; return s == null || s.castB == null ? null : s.castB.context(); }

  /* ---------- T22: sleep timer ---------- */
  /** minutes >= 1: stop after that long; endOfSong: stop when the current song ends. Returns false when the service is not running (nothing playing). */
  static boolean startSleep(final long ms, final boolean endOfSong) {   // ms = how long (time mode); ignored for endOfSong
    final PlaybackService s = instance;
    if (s == null) return false;
    s.main.post(new Runnable() { @Override public void run() { s.doStart(ms, endOfSong); } });
    return true;
  }

  static void cancelSleep() {
    final PlaybackService s = instance;
    if (s != null) s.main.post(new Runnable() { @Override public void run() { if (s.sleepMode != 0) { s.clearSleep(); s.notifySleep(false); } } });
  }

  /** { mode (0 none / 1 minutes / 2 end of song), msLeft (mode 1 only) }; safe to call from any thread. */
  static long[] sleepState() {
    PlaybackService s = instance;
    if (s == null || s.sleepMode == 0) return new long[] { 0L, 0L };
    int mode = s.sleepMode;
    return new long[] { mode, mode == 1 ? Math.max(0L, s.sleepEnd - SystemClock.elapsedRealtime()) : 0L };
  }

  private void doStart(long ms, boolean endOfSong) {
    if (player == null) return;
    if (!endOfSong && (ms < 1000L || ms > 24L * 60L * 60_000L)) return;                         // nothing sensible to start
    clearSleep();                                               // a new timer replaces the old one
    if (endOfSong) { sleepMode = 2; player.setPauseAtEndOfMediaItems(true); }
    else { sleepMode = 1; sleepEnd = SystemClock.elapsedRealtime() + ms; }
    notifySleep(false);
    sleepTick();
  }

  private void sleepTick() {
    main.removeCallbacks(tick);
    if (sleepMode == 0 || player == null) return;
    long left;
    if (sleepMode == 1) left = sleepEnd - SystemClock.elapsedRealtime();
    else { long d = player.getDuration(); left = d == C.TIME_UNSET ? Long.MAX_VALUE : d - player.getCurrentPosition(); }   // song length unknown = no fade
    if (sleepMode == 1 && left <= 0L) { fireSleep(); return; }
    float f = SleepTimer.fade(left, FADE_MS);
    if (f != fade) { fade = f; applyVolume(); }
    main.postDelayed(tick, TICK_MS);
  }

  /** Back to "no timer": stop the ticks, normal volume, normal end-of-song behaviour. Does NOT pause. */
  private void clearSleep() {
    main.removeCallbacks(tick);
    sleepMode = 0; fade = 1f;
    if (player != null) { player.setPauseAtEndOfMediaItems(false); applyVolume(); }
  }

  private void fireSleep() {
    if (sleepMode == 0) return;
    if (player != null) player.pause();                         // pause first, THEN restore the volume (so the next play starts at normal volume)
    clearSleep();
    notifySleep(true);
  }

  private void notifySleep(boolean fired) {
    SleepListener l = sleepListener;
    if (l != null) l.onSleep(sleepMode != 0, sleepMode == 2, sleepMode == 1 ? Math.max(0L, sleepEnd - SystemClock.elapsedRealtime()) : 0L, fired);
  }
}
