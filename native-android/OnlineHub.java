package com.liquid.flacplayer;

import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Online library: the servers the person connected, their saved song lists and the songs added from Google Drive / other apps.
 *   filesDir/online/sources.json    the servers. Passwords and tokens are in "sec": encrypted with a key that never leaves the phone's Android Keystore.
 *   filesDir/online/<sid>.json      { at, skipped, failed, tracks: [ library records ] }: the songs stay in the library while the server is off.
 *   filesDir/online/files/          copies of the songs picked from Google Drive etc.
 * A song's address is content://com.liquid.flacplayer.online/<sid>/i/<server id>/track.<ext> or .../<sid>/f/<folders>/<file>. It holds NO password, so queues,
 * playlists, history, exports and the log never contain one.
 */
final class OnlineHub {
  static final String AUTH = "com.liquid.flacplayer.online", FILES = "files";
  private static final String KEY = "liquid_online";
  private static OnlineHub one;
  static synchronized OnlineHub get(Context c) { if (one == null) one = new OnlineHub(c.getApplicationContext()); return one; }

  private final Context ctx; private final File dir; private JSONObject conf; private volatile long rev = 1;
  private final Map<String, OnlineCore.Source> live = new ConcurrentHashMap<>();
  private final Map<String, JSONObject> lists = new ConcurrentHashMap<>();
  private final ConcurrentHashMap<String, String> busy = new ConcurrentHashMap<>();
  private final Map<String, String> errors = new ConcurrentHashMap<>();

  private OnlineHub(Context c) {
    ctx = c; dir = new File(c.getFilesDir(), "online"); dir.mkdirs();
    JSONObject o = read(new File(dir, "sources.json")); conf = o == null ? new JSONObject() : o;
    if (conf.optJSONArray("sources") == null) try { conf.put("sources", new JSONArray()); } catch (Exception ignored) { }
    OnlineCore.away = () -> { android.app.ActivityManager.RunningAppProcessInfo i = new android.app.ActivityManager.RunningAppProcessInfo(); android.app.ActivityManager.getMyMemoryState(i); return i.importance > android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE; };   // playing music or OnlineSyncService count as "here"
    try { applyProxy(); } catch (Throwable t) { Log.w("LiquidNative", "online: proxy not applied: " + t); }
  }

  /** Streaming needs Android 8 (seekable files made by an app). Songs added from Drive work on every Android. */
  static boolean supported() { return Build.VERSION.SDK_INT >= 26; }
  static boolean isOnline(String uri) { return uri != null && uri.startsWith("content://" + AUTH + "/"); }
  static boolean isOnline(Uri u) { return u != null && "content".equals(u.getScheme()) && AUTH.equals(u.getAuthority()); }

  /* ---------- files ---------- */
  private static JSONObject read(File f) {
    try (FileInputStream in = new FileInputStream(f)) { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) o.write(b, 0, n); return new JSONObject(o.toString("UTF-8")); }
    catch (Exception e) { return null; }
  }
  private static void write(File f, JSONObject o) throws IOException {
    File t = new File(f.getPath() + ".tmp");
    try (FileOutputStream out = new FileOutputStream(t)) { out.write(o.toString().getBytes(StandardCharsets.UTF_8)); out.getFD().sync(); }
    if (!t.renameTo(f)) { f.delete(); if (!t.renameTo(f)) throw new IOException("could not save " + f.getName()); }
  }
  private void saveConf() throws IOException { write(new File(dir, "sources.json"), conf); rev++; }

  /* ---------- secrets ---------- */
  private static SecretKey key() throws Exception {
    KeyStore ks = KeyStore.getInstance("AndroidKeyStore"); ks.load(null);
    java.security.Key k = ks.getKey(KEY, null); if (k instanceof SecretKey) return (SecretKey) k;
    KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
    g.init(new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
    return g.generateKey();
  }
  private static synchronized String seal(JSONObject o) throws IOException {
    try { Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.ENCRYPT_MODE, key()); byte[] x = c.doFinal(o.toString().getBytes(StandardCharsets.UTF_8)), iv = c.getIV();
      byte[] all = new byte[1 + iv.length + x.length]; all[0] = (byte) iv.length; System.arraycopy(iv, 0, all, 1, iv.length); System.arraycopy(x, 0, all, 1 + iv.length, x.length); return Base64.encodeToString(all, Base64.NO_WRAP); }
    catch (Exception e) { throw new IOException("the phone could not protect the password: " + e.getMessage(), e); }
  }
  /** null = can not be read any more (phone backup put on another phone): the person signs in again. */
  private static synchronized JSONObject unseal(String s) {
    if (s == null || s.isEmpty()) return new JSONObject();
    try { byte[] a = Base64.decode(s, Base64.NO_WRAP); int n = a[0]; Cipher c = Cipher.getInstance("AES/GCM/NoPadding"); c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, a, 1, n)); return new JSONObject(new String(c.doFinal(a, 1 + n, a.length - 1 - n), StandardCharsets.UTF_8)); }
    catch (Exception e) { Log.w("LiquidNative", "online: saved sign-in unreadable: " + e.getClass().getSimpleName()); return null; }
  }

  /* ---------- servers ---------- */
  private synchronized JSONObject find(String sid) { JSONArray a = conf.optJSONArray("sources"); for (int i = 0; i < a.length(); i++) if (sid.equals(a.optJSONObject(i).optString("id"))) return a.optJSONObject(i); return null; }
  private static final List<String> SECRET = Arrays.asList("pass", "token", "salt", "plain", "refresh");

  private synchronized JSONObject full(String sid) throws IOException {
    JSONObject s = find(sid); if (s == null) throw new OnlineCore.NetError("notfound", "This server was removed");
    JSONObject sec = unseal(s.optString("sec")); if (sec == null) throw new OnlineCore.NetError("auth", "Sign in to this server again");
    try { JSONObject o = new JSONObject(s.toString()); o.remove("sec"); for (java.util.Iterator<String> i = sec.keys(); i.hasNext(); ) { String k = i.next(); o.put(k, sec.get(k)); } o.put("device", device()); return o; } catch (org.json.JSONException e) { throw new IOException(e); }
  }
  private synchronized String device() {
    String d = conf.optString("device"); if (!d.isEmpty()) return d;
    byte[] b = new byte[10]; new java.security.SecureRandom().nextBytes(b); d = OnlineCore.hex(b); try { conf.put("device", d); saveConf(); } catch (Exception ignored) { } return d;
  }
  OnlineCore.Source client(String sid) throws IOException {
    OnlineCore.Source s = live.get(sid); if (s != null) return s;
    synchronized (live) { s = live.get(sid); if (s == null) live.put(sid, s = OnlineCore.make(full(sid))); return s; }
  }
  private void drop(String sid) { OnlineCore.Source s = live.remove(sid); if (s != null) try { s.close(); } catch (Exception ignored) { } }

  /** Signs in with what the person typed and, only when that worked, saves the server. Returns its id. */
  String connect(JSONObject in) throws IOException {
    try {
      String id = in.optString("id"); JSONObject old = id.isEmpty() ? null : find(id);
      JSONObject c = new JSONObject(); for (String k : new String[] { "type", "url", "user", "pass", "pin", "refresh" }) c.put(k, in.optString(k)); c.put("url", c.optString("url").trim()); c.put("user", c.optString("user").trim()); c.put("device", device());
      if (old != null) c.put("type", old.optString("type"));
      OnlineCore.Source src = OnlineCore.make(c); JSONObject r; try { r = src.login(); } finally { src.close(); }
      JSONObject s = new JSONObject(), sec = new JSONObject();
      for (String k : new String[] { "type", "url", "user", "pin" }) s.put(k, c.optString(k));
      for (java.util.Iterator<String> i = r.keys(); i.hasNext(); ) { String k = i.next(); (SECRET.contains(k) ? sec : s).put(k, r.get(k)); }
      // the same server + account gives the same id every time, so playlists and favourites fit again after it was removed and added back
      String base = r.optString("serverId"); if (base.isEmpty()) base = r.optString("base").toLowerCase(Locale.ROOT).replaceAll("^[a-z]+://", "").replace('\\', '/').replaceAll("/+$", "");
      if (old == null) id = "s" + OnlineCore.sha256((c.optString("type") + "|" + base + "|" + c.optString("user").toLowerCase(Locale.ROOT)).getBytes(StandardCharsets.UTF_8)).substring(0, 12);
      String name = in.optString("name").trim(); if (name.isEmpty()) { String sv = r.optString("server"); name = c.optString("type").equals("jellyfin") && !sv.isEmpty() ? sv : c.optString("type").equals("jellyfin") ? "Jellyfin" : c.optString("type").equals("subsonic") ? (sv.isEmpty() ? "Music server" : sv.substring(0, 1).toUpperCase(Locale.ROOT) + sv.substring(1)) : sv.isEmpty() ? "Music folder" : sv; }
      s.put("id", id); s.put("name", name); s.put("on", true); s.put("sec", seal(sec));
      synchronized (this) { put(s); saveConf(); }
      drop(id); errors.remove(id); return id;
    } catch (org.json.JSONException e) { throw new IOException(e); }
  }
  private OnlineCore.GoogleLogin google;
  interface Browser { void open(String address) throws Exception; }
  /** "Sign in with Google" in the phone's browser, then the folder is connected like any other server. */
  String connectGoogle(JSONObject in, Browser b) throws Exception {
    OnlineCore.GoogleLogin g = new OnlineCore.GoogleLogin(in.optString("user"), in.optString("pass"));
    synchronized (this) { if (google != null) google.close(); google = g; }
    try { b.open(g.address()); in.put("refresh", g.await()); } finally { g.close(); }
    return connect(in);
  }
  private void put(JSONObject s) throws org.json.JSONException {
    JSONArray a = conf.optJSONArray("sources"), n = new JSONArray(); boolean done = false;
    for (int i = 0; i < a.length(); i++) { JSONObject x = a.getJSONObject(i); if (x.optString("id").equals(s.optString("id"))) { n.put(s); done = true; } else n.put(x); }
    if (!done) n.put(s); conf.put("sources", n);
  }
  synchronized void change(String sid, Boolean on, String name) throws Exception { JSONObject s = find(sid); if (s == null) return; if (on != null) s.put("on", on.booleanValue()); if (name != null && !name.trim().isEmpty()) s.put("name", name.trim()); saveConf(); }
  void remove(String sid) throws Exception {
    synchronized (this) { JSONArray a = conf.optJSONArray("sources"), n = new JSONArray(); for (int i = 0; i < a.length(); i++) if (!a.getJSONObject(i).optString("id").equals(sid)) n.put(a.getJSONObject(i)); conf.put("sources", n); saveConf(); }
    drop(sid); lists.remove(sid); errors.remove(sid); listFile(sid).delete();
    if (FILES.equals(sid)) { File[] f = new File(dir, FILES).listFiles(); if (f != null) for (File x : f) x.delete(); }
  }

  /** What the settings page shows (never a password). */
  synchronized JSONArray view() {
    JSONArray out = new JSONArray(), a = conf.optJSONArray("sources");
    for (int i = 0; i < a.length(); i++) try {
      JSONObject s = a.getJSONObject(i), l = list(s.optString("id")), o = new JSONObject(); String id = s.optString("id");
      for (String k : new String[] { "id", "type", "name", "url", "user" }) o.put(k, s.optString(k));
      o.put("on", s.optBoolean("on", true)); o.put("count", l.optJSONArray("tracks") == null ? 0 : l.optJSONArray("tracks").length()); o.put("at", l.optLong("at", 0)); o.put("skipped", l.optInt("skipped", 0)); o.put("failed", l.optInt("failed", 0));
      o.put("syncing", busy.containsKey(id)); o.put("error", errors.containsKey(id) ? errors.get(id) : ""); o.put("plainHttp", s.optString("base").startsWith("http://") && !local(s.optString("base")));
      out.put(o);
    } catch (Exception ignored) { }
    return out;
  }
  private static boolean local(String u) { okhttp3.HttpUrl h = okhttp3.HttpUrl.parse(u); return h != null && OnlineCore.isLocalHost(h.host()); }

  /* ---------- proxy ---------- */
  private void applyProxy() {
    JSONObject p = conf.optJSONObject("proxy"); if (p == null || !p.optBoolean("on")) { OnlineCore.setProxy(null); return; }
    JSONObject sec = unseal(p.optString("sec")); OnlineCore.setProxy(new OnlineCore.ProxyCfg(p.optString("type", "http"), p.optString("host"), p.optInt("port"), p.optString("user"), sec == null ? "" : sec.optString("pass")));
  }
  synchronized JSONObject proxyView() { JSONObject p = conf.optJSONObject("proxy"), o = new JSONObject(); try { for (String k : new String[] { "on", "type", "host", "port", "user" }) if (p != null && p.has(k)) o.put(k, p.get(k)); o.put("hasPass", p != null && !p.optString("sec").isEmpty()); } catch (Exception ignored) { } return o; }
  /** pass == null keeps the saved password. */
  void setProxy(boolean on, String type, String host, int port, String user, String pass) throws Exception {
    synchronized (this) {
      JSONObject o = conf.optJSONObject("proxy"), p = new JSONObject(); String h = host == null ? "" : host.trim();
      if (on && (h.isEmpty() || port < 1 || port > 65535)) throw new OnlineCore.NetError("input", "Type the proxy's address and port");
      p.put("on", on); p.put("type", "socks5".equals(type) ? "socks5" : "http"); p.put("host", h); p.put("port", port); p.put("user", user == null ? "" : user.trim());
      p.put("sec", pass == null ? (o == null ? "" : o.optString("sec")) : pass.isEmpty() ? "" : seal(new JSONObject().put("pass", pass)));
      conf.put("proxy", p); saveConf(); applyProxy();
    }
    for (String k : new ArrayList<>(live.keySet())) drop(k);
  }
  /** Asks a server through the connection as it is set now: one of the person's own servers, else GitHub (where the app looks for updates). */
  String testProxy() throws IOException {
    String u = "https://api.github.com/zen";
    synchronized (this) { JSONArray a = conf.optJSONArray("sources"); for (int i = 0; i < a.length(); i++) { String b = a.optJSONObject(i).optString("base"); if (b.startsWith("http")) { u = b; break; } } }
    okhttp3.HttpUrl h = okhttp3.HttpUrl.parse(u); try (okhttp3.Response r = new OnlineCore.Http("").call(new okhttp3.Request.Builder().url(h).build())) { if (r.code() == 407) throw new OnlineCore.NetError("proxy", "The proxy wants a user name and password"); }
    catch (OnlineCore.NetError e) { if (!"cert".equals(e.code)) throw e; }   // reached: only the certificate is the server's own
    return h.host();
  }

  /* ---------- song lists ---------- */
  private File listFile(String sid) { return new File(dir, sid + ".json"); }
  private JSONObject list(String sid) { JSONObject l = lists.get(sid); if (l == null) { l = read(listFile(sid)); if (l == null) l = new JSONObject(); lists.put(sid, l); } return l; }
  private void setList(String sid, JSONObject l) throws IOException { if (find(sid) == null) return; write(listFile(sid), l); lists.put(sid, l); rev++; }
  /** Changes whenever the online part of the library does (added to the library cache stamp). */
  String stamp() { return rev + "o"; }
  boolean syncing() { return !busy.isEmpty(); }

  /** Adds every online song to the library list the page gets. */
  void addTo(JSONArray out) {
    JSONArray a; synchronized (this) { a = conf.optJSONArray("sources"); }
    for (int i = 0; i < a.length(); i++) try {
      JSONObject s = a.getJSONObject(i); if (!s.optBoolean("on", true)) continue;
      JSONArray t = list(s.optString("id")).optJSONArray("tracks"); if (t == null) continue;
      for (int k = 0; k < t.length(); k++) { JSONObject x = new JSONObject(t.getJSONObject(k).toString()); for (String d : new String[] { "coverId", "coverTag", "codec", "m", "s", "id", "ext" }) x.remove(d); x.put("src", s.optString("id")); x.put("srcName", s.optString("name")); out.put(x); }
    } catch (Exception e) { Log.w("LiquidNative", "online: list skipped: " + e); }
  }
  /** Every saved list as text: covers named in it are still needed (CoverCleanup). */
  String refText() { StringBuilder b = new StringBuilder(); JSONArray a = conf.optJSONArray("sources"); for (int i = 0; i < a.length(); i++) b.append(list(a.optJSONObject(i).optString("id"))).append('\n'); return b.toString(); }

  static Uri songUri(String sid, String id, String ext) { return new Uri.Builder().scheme("content").authority(AUTH).appendPath(sid).appendPath("i").appendPath(id).appendPath("track." + ext).build(); }
  static Uri fileUri(String sid, String path) { Uri.Builder b = new Uri.Builder().scheme("content").authority(AUTH).appendPath(sid).appendPath("f"); for (String p : path.split("/")) if (!p.isEmpty()) b.appendPath(p); return b.build(); }

  private static Uri uriOf(String sid, OnlineCore.Entry e) { return e.ref == null ? fileUri(sid, e.path) : songUri(sid, e.ref, e.path.substring(e.path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT)); }

  /** The file behind an address. */
  OnlineCore.RemoteFile open(Uri u) throws IOException {
    List<String> p = u.getPathSegments(); if (p.size() < 3) throw new FileNotFoundException("bad address");
    String sid = p.get(0), id = idOf(p);
    if (FILES.equals(sid)) { final File f = localFile(u); return new OnlineCore.RemoteFile() {
      @Override public long size() { return f.length(); }
      @Override public InputStream openAt(long pos) throws IOException { FileInputStream in = new FileInputStream(f); try { in.getChannel().position(pos); } catch (IOException e) { in.close(); throw e; } return in; } }; }
    return client(sid).open(id);
  }
  private static String idOf(List<String> p) { if ("i".equals(p.get(1))) return p.get(2); StringBuilder b = new StringBuilder(); for (int i = 2; i < p.size(); i++) { if (i > 2) b.append('/'); b.append(p.get(i)); } return b.toString(); }
  /** A song copied from Drive; never a file outside that folder. */
  File localFile(Uri u) throws FileNotFoundException { List<String> p = u.getPathSegments(); String n = p.get(p.size() - 1); if (p.size() != 3 || n.contains("/") || n.startsWith(".")) throw new FileNotFoundException("bad address"); File f = new File(new File(dir, FILES), n); if (!f.isFile()) throw new FileNotFoundException("This song was removed"); return f; }

  /** The server's own lyrics; "" = none (then the file is looked at). */
  String lyrics(Uri u) throws IOException { List<String> p = u.getPathSegments(); if (p.size() < 3 || !"i".equals(p.get(1))) return ""; return client(p.get(0)).lyrics(p.get(2)); }
  synchronized String nameOf(Uri u) { List<String> p = u == null ? new ArrayList<String>() : u.getPathSegments(); JSONObject s = p.isEmpty() ? null : find(p.get(0)); return s == null ? "the server" : s.optString("name"); }

  /* ---------- reading a server ---------- */
  /** What only the plugin can do: read a song's tags, save a cover. */
  interface Tools { JSONObject readTrack(Uri u, String name, String dir) throws Exception; String saveCover(byte[] b); String lrcText(String uri); boolean playable(String fmt); }
  interface Tell { void at(String phase, int done, int total); void songsReady(); }

  private static boolean audio(String n) { return n.toLowerCase(Locale.ROOT).matches(".*\\.(flac|mp3|m4a|aac|opus|ogg|oga|wav)$"); }
  private static int picRank(String n) { String l = n.toLowerCase(Locale.ROOT); if (!l.matches(".*\\.(jpe?g|png|webp)$")) return -1; String s = l.substring(0, l.lastIndexOf('.')); int i = Arrays.asList("cover", "folder", "front", "album", "albumart").indexOf(s); return i < 0 ? -1 : i; }

  JSONObject sync(String sid, Tools tools, Tell tell) throws Exception {
    if (FILES.equals(sid)) return new JSONObject();
    if (busy.putIfAbsent(sid, "1") != null) throw new OnlineCore.NetError("busy", "This server is being read already");
    final boolean[] shown = { false, false };   // { notification on, reading over }: a quick check for new songs shows nothing
    new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> { synchronized (shown) { if (!shown[1]) { shown[0] = true; OnlineSyncService.begin(ctx); } } }, 2500);
    try {
      tell.at("list", 0, 0);
      OnlineCore.Source s = client(sid); JSONObject prev = list(sid); Map<String, JSONObject> old = new HashMap<>(); JSONArray pa = prev.optJSONArray("tracks");
      if (pa != null) for (int i = 0; i < pa.length(); i++) old.put(pa.getJSONObject(i).optString("id"), pa.getJSONObject(i));
      OnlineCore.Progress prog = (d, n) -> tell.at("list", d, n);
      List<JSONObject> api = s.songs(prog); JSONObject r = api != null ? readApi(sid, s, api, old, tools, tell) : readFiles(sid, s, s.files(prog), old, tools, tell);
      errors.remove(sid); return r;
    } catch (Exception e) { errors.put(sid, e instanceof OnlineCore.NetError ? ((OnlineCore.NetError) e).code + ": " + e.getMessage() : "server: " + e.getMessage()); throw e; }
    finally { busy.remove(sid); synchronized (shown) { shown[1] = true; if (shown[0]) OnlineSyncService.end(); } }
  }

  private static JSONObject result(JSONArray t, int skipped, int failed) throws Exception { return new JSONObject().put("at", System.currentTimeMillis()).put("skipped", skipped).put("failed", failed).put("tracks", t); }
  private static ExecutorService pool() { return Executors.newFixedThreadPool(6, r -> { Thread t = new Thread(r, "lf-online"); t.setDaemon(true); return t; }); }

  private JSONObject readApi(String sid, OnlineCore.Source s, List<JSONObject> songs, Map<String, JSONObject> old, Tools tools, Tell tell) throws Exception {
    final JSONArray out = new JSONArray(); int skipped = 0, fresh = 0; final Map<String, List<JSONObject>> need = new java.util.LinkedHashMap<>(); final Map<String, String> have = new HashMap<>();
    for (JSONObject t : songs) {
      if (t.optString("fmt").isEmpty() || !tools.playable(t.optString("fmt"))) { skipped++; continue; }   // WMA, APE ...: the phone can not play them
      String id = t.getString("id"); JSONObject o = old.get(id); if (o == null) fresh++;
      t.put("uri", songUri(sid, id, t.optString("ext")).toString());
      if (o != null && t.has("coverTag") && t.optString("coverTag").equals(o.optString("coverTag")) && new File(o.optString("cover", "-")).isFile()) { t.put("cover", o.optString("cover")); have.put(t.optString("vdir"), o.optString("cover")); }
      out.put(t);
    }
    for (int i = 0; i < out.length(); i++) { JSONObject t = out.getJSONObject(i); if (t.has("cover") || !t.has("coverId")) continue; String d = t.optString("vdir"); if (have.containsKey(d)) { t.put("cover", have.get(d)); continue; } List<JSONObject> l = need.get(d); if (l == null) need.put(d, l = new ArrayList<>()); l.add(t); }
    setList(sid, result(new JSONArray(out.toString()), skipped, 0)); tell.songsReady();   // the songs are there at once; the covers follow
    final AtomicInteger done = new AtomicInteger(); final int total = need.size(); ExecutorService ex = pool(); tell.at("covers", 0, total);
    for (final List<JSONObject> l : need.values()) ex.execute(() -> {   // one picture per album, like the phone's own music
      try { String p = tools.saveCover(s.cover(l.get(0).optString("coverId"))); if (p != null) for (JSONObject t : l) synchronized (out) { t.put("cover", p); } }
      catch (Throwable e) { Log.w("LiquidNative", "online: cover not read: " + e); }
      tell.at("covers", done.incrementAndGet(), total);
    });
    ex.shutdown(); ex.awaitTermination(2, TimeUnit.HOURS);
    setList(sid, result(out, skipped, 0)); int gone = 0; java.util.Set<String> now = new java.util.HashSet<>(); for (int i = 0; i < out.length(); i++) now.add(out.getJSONObject(i).getString("id")); for (String k : old.keySet()) if (!now.contains(k)) gone++;
    return new JSONObject().put("count", out.length()).put("added", fresh).put("removed", gone).put("skipped", skipped).put("failed", 0);
  }

  private JSONObject readFiles(String sid, OnlineCore.Source s, List<OnlineCore.Entry> files, Map<String, JSONObject> old, Tools tools, Tell tell) throws Exception {
    final List<OnlineCore.Entry> songs = new ArrayList<>(); final Map<String, OnlineCore.Entry> lrc = new HashMap<>(), pic = new HashMap<>(); int skipped = 0;
    for (OnlineCore.Entry e : files) {
      int sl = e.path.lastIndexOf('/'), dot = e.path.lastIndexOf('.'); String d = sl < 0 ? "" : e.path.substring(0, sl), n = e.path.substring(sl + 1);
      if (audio(n)) songs.add(e); else if (n.toLowerCase(Locale.ROOT).endsWith(".lrc")) lrc.put(e.path.substring(0, dot).toLowerCase(Locale.ROOT), e);
      else if (n.toLowerCase(Locale.ROOT).matches(".*\\.(wma|ape|wv|dsf|dff|tta|mpc|aif|aiff)$")) skipped++;
      else if (picRank(n) >= 0) { OnlineCore.Entry h = pic.get(d); if (h == null || picRank(n) < picRank(h.path.substring(h.path.lastIndexOf('/') + 1))) pic.put(d, e); }
    }
    final int total = songs.size(); final JSONObject[] res = new JSONObject[total]; final AtomicInteger done = new AtomicInteger(), failed = new AtomicInteger(), bad = new AtomicInteger(), fresh = new AtomicInteger(); final Map<String, String> dirPic = new ConcurrentHashMap<>();
    final java.util.concurrent.atomic.AtomicReference<OnlineCore.NetError> lost = new java.util.concurrent.atomic.AtomicReference<>();
    tell.at("songs", 0, total); ExecutorService ex = pool(); final Object partial = new Object(); final long[] last = { System.currentTimeMillis() };
    for (int i = 0; i < total; i++) { final int ix = i; ex.execute(() -> {
      final OnlineCore.Entry e = songs.get(ix); JSONObject o = old.get(e.key());
      try {
        if (find(sid) == null) lost.compareAndSet(null, new OnlineCore.NetError("notfound", "This server was removed"));
        if (lost.get() != null) throw lost.get();   // the server is gone: do not wait for every song
        int sl = e.path.lastIndexOf('/'), dot = e.path.lastIndexOf('.'); String d = sl < 0 ? "" : e.path.substring(0, sl); Uri u = uriOf(sid, e); OnlineCore.Entry l = lrc.get(e.path.substring(0, dot).toLowerCase(Locale.ROOT)); String ls = l == null ? "" : l.modified + ":" + l.size;
        OnlineCore.Entry pc = pic.get(d); String ps = pc == null ? "" : pc.modified + ":" + pc.size;
        if (o != null && o.optLong("m") == e.modified && o.optLong("s") == e.size && d.equals(o.optString("vdir")) && ls.equals(o.optString("coverTag")) && ps.equals(o.optString("codec")) && (!o.has("cover") || new File(o.optString("cover")).isFile())) { res[ix] = o; return; }   // unchanged (coverTag = the .lrc, codec = the folder picture it was read with)
        JSONObject t = tools.readTrack(u, e.path.substring(sl + 1), sid + "/" + d);
        if (t == null) { bad.incrementAndGet(); return; }
        if (!t.has("cover") && pc != null) { String c = dirPic.get(d); if (c == null) { c = tools.saveCover(s.cover(pc.key())); if (c != null) dirPic.put(d, c); } if (c != null) t.put("cover", c); }
        if (l != null) { String lu = uriOf(sid, l).toString(); t.put("lrc", lu); t.put("lyric", LiquidNative.joinLy(t.optString("lyric"), tools.lrcText(lu))); }
        t.put("id", e.key()); t.put("uri", u.toString()); t.put("vdir", d); t.put("m", e.modified); t.put("s", e.size); t.put("size", e.size); t.put("added", e.modified); t.put("coverTag", ls); t.put("codec", ps);
        res[ix] = t; if (o == null) fresh.incrementAndGet();
      } catch (Throwable x) {
        res[ix] = o; failed.incrementAndGet(); Log.w("LiquidNative", "online: " + e.path + " not read: " + x);   // keeps the song it had; the next check tries again
        if (x instanceof Exception && lost.get() == null) try { s.open(e.key()).size(); } catch (OnlineCore.NetError n) { if ("unreachable".equals(n.code) || "auth".equals(n.code) || "proxy".equals(n.code)) lost.set(n); } catch (Exception ignored) { }
      } finally {
        int n = done.incrementAndGet(); tell.at("songs", n, total);
        synchronized (partial) { if (n < total && System.currentTimeMillis() - last[0] > 15000) { last[0] = System.currentTimeMillis(); try { setList(sid, result(soFar(res, songs, old), 0, 0)); tell.songsReady(); } catch (Exception ignored) { } } }   // a big folder: what was read so far is shown, and kept if the app is closed
      }
    }); }
    ex.shutdown(); ex.awaitTermination(12, TimeUnit.HOURS);
    int gone = 0; java.util.Set<String> now = new java.util.HashSet<>(); for (OnlineCore.Entry e : songs) now.add(e.key()); for (String k : old.keySet()) if (!now.contains(k)) gone++;
    JSONArray all = gather(res); setList(sid, result(all, skipped + bad.get(), failed.get()));
    if (lost.get() != null) throw lost.get();
    return new JSONObject().put("count", all.length()).put("added", fresh.get()).put("removed", gone).put("skipped", skipped + bad.get()).put("failed", failed.get());
  }
  private static JSONArray gather(JSONObject[] r) { JSONArray a = new JSONArray(); for (JSONObject o : r) if (o != null) a.put(o); return a; }
  /** While reading: what is done, plus the old record of what is not done yet. */
  private static JSONArray soFar(JSONObject[] r, List<OnlineCore.Entry> songs, Map<String, JSONObject> old) { JSONArray a = new JSONArray(); for (int i = 0; i < r.length; i++) { JSONObject o = r[i] != null ? r[i] : old.get(songs.get(i).key()); if (o != null) a.put(o); } return a; }

  /* ---------- Google Drive and other apps: Android's own file picker, the songs are copied into the app ---------- */
  static final class Picked { Uri uri; String name; }
  JSONObject addFiles(List<Picked> in, Tools tools, Tell tell) throws Exception {
    if (busy.putIfAbsent(FILES, "1") != null) throw new OnlineCore.NetError("busy", "Songs are being added already");
    try {
      File d = new File(dir, FILES); d.mkdirs(); int added = 0, had = 0, failed = 0; JSONArray names = new JSONArray(); JSONObject l = list(FILES); JSONArray t = l.optJSONArray("tracks") == null ? new JSONArray() : new JSONArray(l.optJSONArray("tracks").toString());
      java.util.Set<String> have = new java.util.HashSet<>(); for (int i = 0; i < t.length(); i++) have.add(t.getJSONObject(i).optString("id"));
      synchronized (this) { if (find(FILES) == null) { put(new JSONObject().put("id", FILES).put("type", "files").put("name", "Google Drive & files").put("on", true)); saveConf(); } }
      for (int i = 0; i < in.size(); i++) {
        Picked p = in.get(i); tell.at("copy", i, in.size()); File tmp = new File(d, ".part");
        try {
          String nm = OnlineCore.piece(p.name, "song"); while (nm.startsWith(".")) nm = nm.substring(1); if (!audio(nm)) throw new IOException("not a music file the app plays");
          java.security.MessageDigest h = java.security.MessageDigest.getInstance("SHA-256");
          try (InputStream s = ctx.getContentResolver().openInputStream(p.uri); FileOutputStream o = new FileOutputStream(tmp)) { if (s == null) throw new IOException("could not be opened"); byte[] b = new byte[131072]; int n; while ((n = s.read(b)) > 0) { o.write(b, 0, n); h.update(b, 0, n); } o.getFD().sync(); }
          if (tmp.length() == 0) throw new IOException("the file is empty");
          String id = OnlineCore.hex(h.digest()).substring(0, 10) + " " + (nm.length() > 120 ? nm.substring(nm.length() - 120) : nm); if (have.contains(id)) { had++; continue; }   // the very same file again
          File f = new File(d, id); if (!tmp.renameTo(f)) throw new IOException("could not be saved");
          Uri u = fileUri(FILES, id); JSONObject x = null; try { x = tools.readTrack(u, nm, FILES); } catch (Exception e) { Log.w("LiquidNative", "online: added file not read: " + e); }
          if (x == null) { f.delete(); throw new IOException("the phone can not play it"); }
          x.put("id", id); x.put("uri", u.toString()); x.put("vdir", ""); x.put("size", f.length()); x.put("added", System.currentTimeMillis()); t.put(x); have.add(id); added++;
        } catch (Exception e) { failed++; names.put(p.name + ": " + e.getMessage()); Log.w("LiquidNative", "online: file not added: " + e); }
        finally { tmp.delete(); }
        if (added > 0 && added % 10 == 0) setList(FILES, result(new JSONArray(t.toString()), 0, 0));
      }
      setList(FILES, result(t, 0, 0)); tell.at("copy", in.size(), in.size());
      return new JSONObject().put("added", added).put("had", had).put("failed", failed).put("errors", names).put("count", t.length());
    } finally { busy.remove(FILES); }
  }
  void removeFile(Uri u) throws Exception {
    String id = u.getLastPathSegment(); JSONArray a = list(FILES).optJSONArray("tracks"), n = new JSONArray(); if (a != null) for (int i = 0; i < a.length(); i++) if (!a.getJSONObject(i).optString("id").equals(id)) n.put(a.getJSONObject(i));
    try { localFile(u).delete(); } catch (FileNotFoundException ignored) { } setList(FILES, result(n, 0, 0));
  }
}
