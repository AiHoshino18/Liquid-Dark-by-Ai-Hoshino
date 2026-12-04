package com.liquid.flacplayer;

import android.content.ContentResolver;
import android.content.Context;
import android.content.res.AssetFileDescriptor;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.Uri;
import android.util.Log;
import androidx.media3.cast.CastPlayer;
import androidx.media3.cast.SessionAvailabilityListener;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import com.google.android.gms.cast.framework.CastContext;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * v324 (owner: casting): Chromecast / Google speakers. A Chromecast can not open the phone's own files, so while casting a tiny web server on the phone
 * (only on the Wi-Fi network, only for the songs in the queue, behind a random key) hands each song to it. Media3's CastPlayer then becomes the player of
 * the media session: the app, the notification, the lock screen and earphone buttons all control the Chromecast without knowing it.
 * Without Google Play services (or with Casting & speakers turned off) nothing here starts.
 */
final class CastBridge {
  interface Host { void onCast(boolean on, String deviceName, CastPlayer cast); }

  private final Context ctx; private final Host host;
  private CastPlayer cast; private CastContext cc;
  private ServerSocket server; private ExecutorService pool; private volatile int port = 0;
  private final String key; private final ConcurrentHashMap<String, Uri> files = new ConcurrentHashMap<>(); private int nextId = 1;
  private volatile boolean on = false;

  CastBridge(Context c, Host h) {
    ctx = c.getApplicationContext(); host = h;
    byte[] r = new byte[12]; new SecureRandom().nextBytes(r); StringBuilder sb = new StringBuilder(); for (byte b : r) sb.append(String.format(Locale.ROOT, "%02x", b)); key = sb.toString();
  }

  /** Starts listening for cast sessions. Returns false when this phone can not cast (no Google Play services). Main thread. */
  boolean start() {
    if (cast != null) return true;
    try {
      cc = CastContext.getSharedInstance(ctx);
      cast = new CastPlayer(cc);
      cast.setSessionAvailabilityListener(new SessionAvailabilityListener() {
        @Override public void onCastSessionAvailable() { on = true; startServer(); host.onCast(true, deviceName(), cast); }
        @Override public void onCastSessionUnavailable() { on = false; host.onCast(false, "", cast); stopServer(); }
      });
      if (cast.isCastSessionAvailable()) { on = true; startServer(); host.onCast(true, deviceName(), cast); }
      return true;
    } catch (Throwable t) { Log.w("LiquidNative", "casting not available: " + t); cast = null; cc = null; return false; }
  }
  void stop() {
    try { if (cc != null) cc.getSessionManager().endCurrentSession(true); } catch (Throwable ignored) { }
    try { if (cast != null) { cast.setSessionAvailabilityListener(null); cast.release(); } } catch (Throwable ignored) { }
    cast = null; cc = null; on = false; stopServer();
  }
  boolean isOn() { return on; }
  CastPlayer player() { return cast; }
  CastContext context() { return cc; }
  void endSession() { try { if (cc != null) cc.getSessionManager().endCurrentSession(true); } catch (Throwable ignored) { } }

  private String deviceName() {
    try { com.google.android.gms.cast.framework.CastSession s = cc.getSessionManager().getCurrentCastSession(); if (s != null && s.getCastDevice() != null) return s.getCastDevice().getFriendlyName(); } catch (Throwable ignored) { }
    return "";
  }

  /** The phone's queue item -> an item the Chromecast can fetch (http://phone:port/key/n), with its file type. Items that already are http stay. */
  MediaItem forCast(MediaItem m) {
    if (m == null || m.localConfiguration == null) return m;
    Uri u = m.localConfiguration.uri; String s = u.toString();
    if (s.startsWith("http://") || s.startsWith("https://")) return m;
    String ip = wifiIp(); if (ip == null || port == 0) return m;
    String id;
    synchronized (this) { id = String.valueOf(nextId++); }
    files.put(id, u);
    String mime = mimeOf(s);
    MediaMetadata md = m.mediaMetadata;
    return m.buildUpon().setUri("http://" + ip + ":" + port + "/" + key + "/" + id).setMimeType(mime).setMediaMetadata(md).build();
  }
  List<MediaItem> forCast(List<MediaItem> l) { List<MediaItem> o = new ArrayList<>(); for (MediaItem m : l) o.add(forCast(m)); return o; }

  static String mimeOf(String uri) {
    String s = Uri.decode(uri).toLowerCase(Locale.ROOT); int q = s.indexOf('?'); if (q >= 0) s = s.substring(0, q);
    if (s.endsWith(".flac")) return "audio/flac"; if (s.endsWith(".mp3")) return "audio/mpeg"; if (s.endsWith(".m4a") || s.endsWith(".mp4") || s.endsWith(".aac")) return s.endsWith(".aac") ? "audio/aac" : "audio/mp4"; if (s.endsWith(".opus") || s.endsWith(".ogg") || s.endsWith(".oga")) return "audio/ogg"; if (s.endsWith(".wav")) return "audio/wav";   // v339
    if (s.endsWith(".ogg") || s.endsWith(".oga")) return "audio/ogg"; if (s.endsWith(".opus")) return "audio/ogg"; if (s.endsWith(".wav")) return "audio/wav"; if (s.endsWith(".webm")) return "audio/webm";
    return "audio/mpeg";
  }

  private String wifiIp() {
    try {
      ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      Network n = cm.getActiveNetwork(); LinkProperties lp = n == null ? null : cm.getLinkProperties(n);
      if (lp != null) for (LinkAddress la : lp.getLinkAddresses()) { InetAddress a = la.getAddress(); if (a instanceof Inet4Address && !a.isLoopbackAddress()) return a.getHostAddress(); }
      for (Network nw : cm.getAllNetworks()) { LinkProperties p = cm.getLinkProperties(nw); if (p == null) continue; for (LinkAddress la : p.getLinkAddresses()) { InetAddress a = la.getAddress(); if (a instanceof Inet4Address && !a.isLoopbackAddress() && a.isSiteLocalAddress()) return a.getHostAddress(); } }
    } catch (Throwable ignored) { }
    return null;
  }

  /* ---------- the small web server (only while a cast session is on) ---------- */
  private synchronized void startServer() {
    if (server != null) return;
    try {
      server = new ServerSocket(0); port = server.getLocalPort(); pool = Executors.newFixedThreadPool(4);
      final ServerSocket ss = server;
      new Thread(new Runnable() { @Override public void run() { while (!ss.isClosed()) { try { final Socket s = ss.accept(); pool.execute(new Runnable() { @Override public void run() { serve(s); } }); } catch (Exception e) { break; } } } }, "lf-cast-http").start();
    } catch (Exception e) { Log.w("LiquidNative", "cast server could not start: " + e); server = null; port = 0; }
  }
  private synchronized void stopServer() {
    try { if (server != null) server.close(); } catch (Exception ignored) { }
    server = null; port = 0; if (pool != null) pool.shutdownNow(); pool = null; files.clear();
  }
  private void serve(Socket s) {
    try (Socket sock = s) {
      sock.setSoTimeout(20000);
      BufferedReader r = new BufferedReader(new InputStreamReader(sock.getInputStream(), StandardCharsets.ISO_8859_1));
      String req = r.readLine(); if (req == null) return;
      long from = 0, to = -1; String line; boolean head = req.startsWith("HEAD ");
      while ((line = r.readLine()) != null && !line.isEmpty()) {
        String low = line.toLowerCase(Locale.ROOT);
        if (low.startsWith("range:")) { String v = low.substring(6).trim(); if (v.startsWith("bytes=")) { String[] p = v.substring(6).split("-", 2); try { from = Long.parseLong(p[0].trim()); if (p.length > 1 && !p[1].trim().isEmpty()) to = Long.parseLong(p[1].trim()); } catch (NumberFormatException ignored) { } } }
      }
      String[] parts = req.split(" "); String path = parts.length > 1 ? parts[1] : "";
      OutputStream out = sock.getOutputStream();
      String prefix = "/" + key + "/";
      Uri u = path.startsWith(prefix) ? files.get(path.substring(prefix.length())) : null;
      if (u == null) { out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1)); return; }
      ContentResolver cr = ctx.getContentResolver(); long len = -1;
      try (AssetFileDescriptor fd = cr.openAssetFileDescriptor(u, "r")) { if (fd != null) len = fd.getLength(); } catch (Exception ignored) { }
      try (InputStream in = cr.openInputStream(u)) {
        if (in == null) throw new java.io.IOException("cannot open");
        boolean partial = from > 0 || to >= 0;
        if (len >= 0 && to < 0) to = len - 1;
        long count = (len >= 0) ? to - from + 1 : -1;
        StringBuilder h = new StringBuilder(partial && len >= 0 ? "HTTP/1.1 206 Partial Content\r\n" : "HTTP/1.1 200 OK\r\n");
        h.append("Content-Type: ").append(mimeOf(u.toString())).append("\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n");
        if (count >= 0) h.append("Content-Length: ").append(count).append("\r\n");
        if (partial && len >= 0) h.append("Content-Range: bytes ").append(from).append('-').append(to).append('/').append(len).append("\r\n");
        h.append("\r\n"); out.write(h.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (head) return;
        long skip = from; while (skip > 0) { long k = in.skip(skip); if (k <= 0) break; skip -= k; }
        byte[] buf = new byte[65536]; long left = count; int n;
        while ((left < 0 || left > 0) && (n = in.read(buf, 0, left < 0 ? buf.length : (int) Math.min(buf.length, left))) > 0) { out.write(buf, 0, n); if (left > 0) left -= n; }
        out.flush();
      }
    } catch (Exception ignored) { }
  }

  /** Where the cast player is, as { index, position ms }. */
  static long[] where(Player p) { return new long[] { p.getCurrentMediaItemIndex(), Math.max(0, p.getCurrentPosition()) }; }
}
