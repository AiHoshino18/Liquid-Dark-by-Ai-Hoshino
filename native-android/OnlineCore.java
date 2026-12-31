package com.liquid.flacplayer;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.HostnameVerifier;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSession;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import okhttp3.Credentials;
import okhttp3.HttpUrl;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Online library: the part that talks to servers. Plain Java (OkHttp, smbj, org.json), no Android classes, so tests/online-servers-check.py runs
 * THIS file against real Jellyfin, Navidrome, WebDAV and Samba servers.
 * One Source per connected server. list() gives the songs (API servers: with tags; file servers: only file names, the tags are read from the files),
 * open() gives random access to one song. Passwords and tokens stay in the Source; a song's address never contains them.
 */
final class OnlineCore {
  private OnlineCore() { }

  /** An error with a short code the page turns into a sentence: auth, unreachable, cert, notfound, server, input, proxy. */
  static final class NetError extends IOException {
    final String code;
    NetError(String code, String msg) { super(msg); this.code = code; }
    NetError(String code, String msg, Throwable c) { super(msg, c); this.code = code; }
  }

  /** One song (or picture / lyrics file) on a server. */
  interface RemoteFile { long size() throws IOException; InputStream openAt(long pos) throws IOException; }

  static final class Entry { String path, ref; long size, modified; String key() { return ref == null ? path : ref; } }   // ref: the server's own id of the file (Google Drive)

  interface Source {
    /** Signs in and checks the address. Returns what must be remembered (secrets included); throws NetError. */
    JSONObject login() throws IOException;
    /** API servers: every song as a library record ("id", "ext", "vdir" + the usual tag fields). File servers: null. */
    List<JSONObject> songs(Progress p) throws IOException;
    /** File servers: every file. API servers: null. */
    List<Entry> files(Progress p) throws IOException;
    RemoteFile open(String id) throws IOException;
    byte[] cover(String id) throws IOException;
    /** LRC or plain text; "" = the server has none. */
    String lyrics(String id) throws IOException;
    void close();
  }
  interface Progress { void at(int done, int total) throws IOException; }

  /* ================= proxy ================= */
  static final class ProxyCfg {
    final String type, host, user, pass; final int port;
    ProxyCfg(String type, String host, int port, String user, String pass) { this.type = type; this.host = host; this.port = port; this.user = user == null ? "" : user; this.pass = pass == null ? "" : pass; }
  }
  private static volatile ProxyCfg proxy;
  static void setProxy(ProxyCfg p) {
    proxy = p; BASE.connectionPool().evictAll();   // no kept connection of the old setting is used again
    // Java's SOCKS5 sign-in can only be answered here. It answers the proxy itself and nobody else.
    if (p != null && "socks5".equals(p.type) && !p.user.isEmpty()) java.net.Authenticator.setDefault(new java.net.Authenticator() {
      @Override protected java.net.PasswordAuthentication getPasswordAuthentication() {
        ProxyCfg c = proxy; if (c == null || getRequestingPort() != c.port || !c.host.equalsIgnoreCase(getRequestingHost())) return null;
        return new java.net.PasswordAuthentication(c.user, c.pass.toCharArray());
      }
    });
    else java.net.Authenticator.setDefault(null);
  }

  /* ================= not on the screen ================= */
  /** Android 15 cuts the internet of an app that is not on the screen (and plays nothing). true = that is the case now. Set by OnlineHub. */
  interface Away { boolean cut(); }
  static volatile Away away;
  /** After a failed connection: the app was not on the screen -> waits until it is back (at most 10 minutes), then true = try again. false = it was a real failure. */
  static boolean waitBack() {
    Away a = away; if (a == null || !a.cut()) return false; long end = System.currentTimeMillis() + 10 * 60000L;
    try { while (a.cut()) { if (System.currentTimeMillis() > end) return false; Thread.sleep(400); } Thread.sleep(800); return true; } catch (InterruptedException e) { Thread.currentThread().interrupt(); return false; }
  }

  /* ================= HTTP ================= */
  static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x & 0xff)); return s.toString(); }
  static String md5(String s) { try { return hex(MessageDigest.getInstance("MD5").digest(s.getBytes(StandardCharsets.UTF_8))); } catch (Exception e) { throw new IllegalStateException(e); } }
  static String sha256(byte[] b) { try { return hex(MessageDigest.getInstance("SHA-256").digest(b)); } catch (Exception e) { throw new IllegalStateException(e); } }

  /** The phone's normal certificate check. A certificate it refuses is accepted only when its fingerprint is the one the person agreed to for THIS server. */
  private static final class PinTrust implements X509TrustManager {
    final X509TrustManager sys; final String pin; volatile String seen = "";
    PinTrust(String pin) throws Exception {
      TrustManagerFactory f = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()); f.init((java.security.KeyStore) null);
      X509TrustManager x = null; for (TrustManager t : f.getTrustManagers()) if (t instanceof X509TrustManager) { x = (X509TrustManager) t; break; }
      sys = x; this.pin = pin == null ? "" : pin;
    }
    boolean pinned(X509Certificate c) { try { return !pin.isEmpty() && pin.equals(sha256(c.getEncoded())); } catch (Exception e) { return false; } }
    @Override public void checkClientTrusted(X509Certificate[] c, String a) throws CertificateException { throw new CertificateException("not used"); }
    @Override public void checkServerTrusted(X509Certificate[] c, String a) throws CertificateException {
      if (c == null || c.length == 0) throw new CertificateException("no certificate");
      seen = sha256(c[0].getEncoded());
      if (pinned(c[0])) return;
      sys.checkServerTrusted(c, a);
    }
    @Override public X509Certificate[] getAcceptedIssuers() { return sys.getAcceptedIssuers(); }
  }

  private static final OkHttpClient BASE = new OkHttpClient.Builder().connectTimeout(12, TimeUnit.SECONDS).readTimeout(25, TimeUnit.SECONDS).writeTimeout(25, TimeUnit.SECONDS).retryOnConnectionFailure(true).build();

  static final class Http {
    final OkHttpClient c; final PinTrust trust;
    Http(String pin) throws IOException {
      try {
        trust = new PinTrust(pin); SSLContext sc = SSLContext.getInstance("TLS"); sc.init(null, new TrustManager[] { trust }, null);
        OkHttpClient.Builder b = BASE.newBuilder().sslSocketFactory(sc.getSocketFactory(), trust);
        final HostnameVerifier def = BASE.hostnameVerifier();
        b.hostnameVerifier(new HostnameVerifier() { @Override public boolean verify(String host, SSLSession s) {
          if (def.verify(host, s)) return true;
          try { return trust.pinned((X509Certificate) s.getPeerCertificates()[0]); } catch (Exception e) { return false; }
        } });
        final ProxyCfg p = proxy;
        if (p != null) {
          b.proxy(new Proxy("socks5".equals(p.type) ? Proxy.Type.SOCKS : Proxy.Type.HTTP, InetSocketAddress.createUnresolved(p.host, p.port)));
          if (!"socks5".equals(p.type) && !p.user.isEmpty()) b.proxyAuthenticator((route, r) -> {
            if (r.request().header("Proxy-Authorization") != null) return null;
            return r.request().newBuilder().header("Proxy-Authorization", Credentials.basic(p.user, p.pass, StandardCharsets.UTF_8)).build();
          });
        }
        c = b.build();
      } catch (Exception e) { throw new NetError("server", "Secure connections are not available: " + e.getMessage(), e); }
    }
    Response call(Request r) throws IOException {
      for (;;) try { return c.newCall(r).execute(); }
      catch (javax.net.ssl.SSLException e) {
        if (!trust.seen.isEmpty() && (e instanceof javax.net.ssl.SSLHandshakeException || e instanceof javax.net.ssl.SSLPeerUnverifiedException)) throw new NetError("cert", trust.seen, e);
        throw new NetError("unreachable", "The secure connection failed: " + e.getMessage(), e);
      }
      catch (NetError e) { throw e; }
      catch (IOException e) {
        if (waitBack()) continue;
        String m = String.valueOf(e.getMessage()), l = m.toLowerCase(Locale.ROOT);
        if (proxy != null && (l.contains("proxy") || l.contains("socks") || l.contains("407") || l.contains(proxy.host.toLowerCase(Locale.ROOT)))) throw new NetError("proxy", "The proxy did not work: " + m, e);
        if (e instanceof java.net.UnknownHostException) throw new NetError("unreachable", "No server was found at " + r.url().host(), e);
        throw new NetError("unreachable", r.url().host() + " did not answer (" + m + ")", e);
      }
    }
  }

  /** A folder that is forbidden, or was deleted while the list was read. */
  static boolean skippable(NetError e) { return "forbidden".equals(e.code) || "notfound".equals(e.code); }
  private static NetError status(int code, String host) {
    if (code == 401) return new NetError("auth", "The server refused the sign-in (" + code + ")");
    if (code == 403) return new NetError("forbidden", host + " does not allow this (403)");
    if (code == 407) return new NetError("proxy", "The proxy wants a user name and password");
    if (code == 404 || code == 410) return new NetError("notfound", "Not found on " + host);
    return new NetError("server", host + " answered with error " + code);
  }

  private static byte[] all(InputStream in, long max) throws IOException {
    ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[65536]; int n;
    while ((n = in.read(b)) > 0) { o.write(b, 0, n); if (o.size() > max) throw new NetError("server", "The answer was too big"); }
    return o.toByteArray();
  }

  /** Builds the request for one file; asked again for every (re)open so a changed sign-in is always used. */
  interface Req { Request.Builder make() throws IOException; }
  interface Sender { Response send(Request.Builder r) throws IOException; }

  /** A file read over HTTP with byte ranges. A server without ranges still works: the bytes before `pos` are read and dropped. */
  static final class HttpFile implements RemoteFile {
    final Req req; final Sender send; volatile long size;
    HttpFile(Req req, Sender send, long size) { this.req = req; this.send = send; this.size = size; }
    @Override public long size() throws IOException { if (size <= 0) openAt(0).close(); if (size <= 0) throw new NetError("server", "The server did not say how long the file is"); return size; }
    @Override public InputStream openAt(long pos) throws IOException {
      if (size > 0 && pos >= size) return new ByteArrayInputStream(new byte[0]);
      Response r0 = send.send(req.make().header("Range", "bytes=" + pos + "-").header("Accept-Encoding", "identity"));
      if (r0.code() >= 500) { r0.close(); try { Thread.sleep(400); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new java.io.InterruptedIOException(); } r0 = send.send(req.make().header("Range", "bytes=" + pos + "-").header("Accept-Encoding", "identity")); }   // Jellyfin can stumble over its very first songs
      final Response r = r0;
      boolean ok = false;
      try {
        if (r.code() == 416) return new ByteArrayInputStream(new byte[0]);
        if (!r.isSuccessful() || r.body() == null) throw status(r.code(), r.request().url().host());
        String ct = String.valueOf(r.header("Content-Type", "")).toLowerCase(Locale.ROOT);
        if (ct.startsWith("application/json") || ct.startsWith("text/xml") || ct.startsWith("text/html")) throw new NetError("server", "The server sent a message instead of the song");
        InputStream in = r.body().byteStream(); long len = r.body().contentLength();
        if (r.code() == 206) {
          String cr = r.header("Content-Range", ""); int sl = cr.lastIndexOf('/');
          if (sl > 0) try { long t = Long.parseLong(cr.substring(sl + 1).trim()); if (t > 0) size = t; } catch (NumberFormatException ignored) { }
          if (size <= 0 && len > 0) size = pos + len;
        } else {
          if (len > 0) size = len;
          long left = pos; byte[] b = new byte[65536]; while (left > 0) { int n = in.read(b, 0, (int) Math.min(b.length, left)); if (n < 0) throw new EOFException(); left -= n; }
        }
        ok = true;
        return new java.io.FilterInputStream(in) { @Override public void close() { r.close(); } };
      } finally { if (!ok) r.close(); }
    }
  }

  /** Random access on top of openAt(): keeps the stream open while reads go forward, and keeps the last blocks (tag readers jump between the start and the end). */
  static final class Reader implements java.io.Closeable {
    static final int BLOCK = 128 << 10, KEEP = 16;
    private final RemoteFile f; private final long size; private InputStream in; private long at;
    private final LinkedHashMap<Long, byte[]> blocks = new LinkedHashMap<Long, byte[]>(16, .75f, true) { @Override protected boolean removeEldestEntry(Map.Entry<Long, byte[]> e) { return size() > KEEP; } };
    Reader(RemoteFile f) throws IOException { this.f = f; this.size = f.size(); }
    long size() { return size; }
    synchronized int read(long pos, byte[] out, int off, int len) throws IOException {
      int done = 0;
      while (done < len && pos + done < size) {
        long p = pos + done, bn = p / BLOCK; byte[] b = block(bn); int from = (int) (p - bn * BLOCK), n = Math.min(len - done, b.length - from);
        if (n <= 0) break;
        System.arraycopy(b, from, out, off + done, n); done += n;
      }
      return done;
    }
    private byte[] block(long bn) throws IOException {
      byte[] b = blocks.get(bn); if (b != null) return b;
      long start = bn * BLOCK; int want = (int) Math.min(BLOCK, size - start); IOException last = null;
      for (int tryNo = 0; tryNo < 3; tryNo++) {   // a dropped connection (Wi-Fi to mobile data) is opened again at the same place
        try {
          if (in == null || at != start) { closeStream(); in = f.openAt(start); at = start; }
          byte[] x = new byte[want]; int got = 0;
          while (got < want) { int n = in.read(x, got, want - got); if (n < 0) throw new EOFException("the file ended early"); got += n; }
          at = start + want; blocks.put(bn, x); return x;
        } catch (NetError e) { closeStream(); if (!"unreachable".equals(e.code)) throw e; last = e; }
        catch (IOException e) { closeStream(); last = e; }
        try { Thread.sleep(300L * (tryNo + 1)); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new java.io.InterruptedIOException(); }
      }
      throw last;
    }
    private void closeStream() { if (in != null) try { in.close(); } catch (Exception ignored) { } in = null; }
    @Override public synchronized void close() { closeStream(); blocks.clear(); }
  }

  /* ================= addresses ================= */
  /** Private / home-network hosts (no public server can have these). */
  static boolean isLocalHost(String h) {
    h = h.toLowerCase(Locale.ROOT);
    if (h.equals("localhost") || h.endsWith(".local") || h.endsWith(".lan") || h.endsWith(".home") || h.endsWith(".home.arpa") || h.endsWith(".internal")) return true;
    if (h.indexOf(':') >= 0) return h.equals("::1") || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd");
    if (!h.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return h.indexOf('.') < 0;
    String[] p = h.split("\\."); int a = Integer.parseInt(p[0]), b = Integer.parseInt(p[1]);
    return a == 10 || a == 127 || (a == 192 && b == 168) || (a == 172 && b >= 16 && b <= 31) || (a == 169 && b == 254) || (a == 100 && b >= 64 && b <= 127);
  }
  /** What the person typed -> the addresses to try, in order. Without http:// or https://: home network = http first, internet = https ONLY (a password is never sent unprotected over the internet by a guess). */
  static List<HttpUrl> addresses(String typed) throws IOException {
    String s = typed == null ? "" : typed.trim(); while (s.endsWith("/")) s = s.substring(0, s.length() - 1);
    List<HttpUrl> out = new ArrayList<>();
    if (s.isEmpty()) throw new NetError("input", "Type the server address");
    boolean has = s.regionMatches(true, 0, "http://", 0, 7) || s.regionMatches(true, 0, "https://", 0, 8);
    if (!has && s.contains("://")) throw new NetError("input", "The address has to start with http:// or https://");
    if (has) { HttpUrl u = HttpUrl.parse(s); if (u != null) out.add(u); }
    else {
      HttpUrl h = HttpUrl.parse("http://" + s), t = HttpUrl.parse("https://" + s);
      if (h != null && t != null) { if (isLocalHost(h.host())) { out.add(h); out.add(t); } else out.add(t); }
    }
    if (out.isEmpty()) throw new NetError("input", "That is not a server address");
    return out;
  }

  static Source make(JSONObject cfg) throws IOException {
    String t = cfg.optString("type");
    switch (t) {
      case "jellyfin": return new Jellyfin(cfg);
      case "subsonic": return new Subsonic(cfg);
      case "webdav": return new WebDav(cfg);
      case "smb": return new Smb(cfg);
      case "gdrive": return new GDrive(cfg);
      default: throw new NetError("input", "Unknown kind of server: " + t);
    }
  }

  /** Tries every candidate address; a server that answers (even with "wrong password") ends the search. */
  private interface Try { JSONObject on(HttpUrl u) throws IOException; }
  private static JSONObject firstThatAnswers(String typed, Try t) throws IOException {
    NetError last = null;
    for (HttpUrl u : addresses(typed)) {
      try { return t.on(u); }
      catch (NetError e) { if (last == null || !"unreachable".equals(e.code)) last = e; if (!"unreachable".equals(e.code) && !"notfound".equals(e.code) && !"server".equals(e.code)) throw e; }
    }
    throw last;
  }

  static String fmtOf(String codec, String container) {
    String c = (codec == null ? "" : codec).toLowerCase(Locale.ROOT), k = (container == null ? "" : container).toLowerCase(Locale.ROOT);
    if (c.startsWith("pcm")) return k.startsWith("wav") || k.isEmpty() ? "WAV" : "";
    if (c.isEmpty()) c = k;
    switch (c) {
      case "flac": return k.equals("ogg") || k.equals("oga") ? "" : "FLAC"; case "mp3": return "MP3"; case "aac": case "m4a": case "mp4": case "m4b": return "AAC"; case "alac": return "ALAC";
      case "opus": return "Opus"; case "vorbis": case "ogg": case "oga": return "Vorbis"; case "wav": return "WAV"; default: return "";
    }
  }
  static String extOf(String fmt, String container) {
    String k = (container == null ? "" : container).toLowerCase(Locale.ROOT); int c = k.indexOf(','); if (c > 0) k = k.substring(0, c);
    if (k.matches("flac|mp3|m4a|aac|opus|ogg|oga|wav")) return k;
    switch (fmt) { case "FLAC": return "flac"; case "MP3": return "mp3"; case "AAC": case "ALAC": return "m4a"; case "Opus": return "opus"; case "Vorbis": return "ogg"; default: return "wav"; }
  }
  /** One path piece without slashes, so a title like "AC/DC" is one folder. */
  static String piece(String s, String or) { s = s == null ? "" : s.trim().replace('/', '-').replace('\\', '-'); return s.isEmpty() ? or : s; }
  static long isoMs(String s) {
    if (s == null || s.length() < 19) return 0;
    try { java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.ROOT); f.setTimeZone(java.util.TimeZone.getTimeZone("UTC")); return f.parse(s.substring(0, 19)).getTime(); } catch (Exception e) { return 0; }
  }
  private static String join(JSONArray a, String key) {
    StringBuilder b = new StringBuilder(); if (a == null) return "";
    for (int i = 0; i < a.length(); i++) { String v = key == null ? a.optString(i, "") : a.optJSONObject(i) == null ? "" : a.optJSONObject(i).optString(key, ""); if (v.trim().isEmpty() || v.equals("[Unknown Artist]")) continue; if (b.length() > 0) b.append("; "); b.append(v.trim()); }
    return b.toString();
  }
  static String str(JSONObject o, String k) { String v = o.isNull(k) ? "" : o.optString(k, ""); return v.equals("[Unknown Artist]") || v.equals("[Unknown Album]") ? "" : v; }   // Navidrome's names for "no tag"
  static String lrcTime(long ms) { ms = Math.max(0, ms); return String.format(Locale.ROOT, "[%02d:%02d.%02d]", ms / 60000, (ms / 1000) % 60, (ms % 1000) / 10); }

  /* ================= Jellyfin ================= */
  static final class Jellyfin implements Source {
    private final JSONObject cfg; private final Http http; private String token, user; private HttpUrl base;
    Jellyfin(JSONObject cfg) throws IOException { this.cfg = cfg; http = new Http(cfg.optString("pin")); token = cfg.optString("token"); user = cfg.optString("userId"); base = HttpUrl.parse(cfg.optString("base")); }
    private String auth() {
      return "MediaBrowser Client=\"Liquid Dark\", Device=\"Android\", DeviceId=\"" + cfg.optString("device", "liquid-dark") + "\", Version=\"1.0\"" + (token.isEmpty() ? "" : ", Token=\"" + token + "\"");
    }
    private HttpUrl.Builder url(String path) { return base.newBuilder().addPathSegments(path); }
    private JSONObject json(Request.Builder b) throws IOException {
      try (Response r = http.call(b.header("Authorization", auth()).header("Accept", "application/json").build())) {
        if (!r.isSuccessful() || r.body() == null) throw status(r.code(), base.host());
        String s = new String(all(r.body().byteStream(), 64L << 20), StandardCharsets.UTF_8);
        try { return new JSONObject(s); } catch (Exception e) { throw new NetError("server", "This is not a Jellyfin server"); }
      }
    }
    @Override public JSONObject login() throws IOException {
      return firstThatAnswers(cfg.optString("url"), u -> {
        base = u; token = "";
        JSONObject info = json(new Request.Builder().url(url("System/Info/Public").build()));
        if (info.optString("Id").isEmpty() || info.optString("Version").isEmpty()) throw new NetError("server", "This is not a Jellyfin server");
        JSONObject body = new JSONObject(); try { body.put("Username", cfg.optString("user")); body.put("Pw", cfg.optString("pass")); } catch (Exception ignored) { }
        JSONObject a = json(new Request.Builder().url(url("Users/AuthenticateByName").build()).post(RequestBody.create(body.toString().getBytes(StandardCharsets.UTF_8), MediaType.parse("application/json"))));
        token = a.optString("AccessToken"); user = a.optJSONObject("User") == null ? "" : a.optJSONObject("User").optString("Id");
        if (token.isEmpty() || user.isEmpty()) throw new NetError("auth", "The server did not accept the sign-in");
        try { return new JSONObject().put("base", u.toString()).put("token", token).put("userId", user).put("serverId", info.optString("Id")).put("server", str(info, "ServerName")); } catch (org.json.JSONException e) { throw new IOException(e); }
      });
    }
    @Override public List<JSONObject> songs(Progress p) throws IOException {
      List<JSONObject> out = new ArrayList<>(); Set<String> seen = new HashSet<>(); Map<String, String> dirs = new HashMap<>(); int start = 0, total = -1;
      while (total < 0 || start < total) {
        JSONObject r = json(new Request.Builder().url(url("Items").addQueryParameter("userId", user).addQueryParameter("recursive", "true").addQueryParameter("includeItemTypes", "Audio")
            .addQueryParameter("fields", "Genres,DateCreated,MediaSources").addQueryParameter("sortBy", "SortName").addQueryParameter("sortOrder", "Ascending").addQueryParameter("enableTotalRecordCount", "true")
            .addQueryParameter("startIndex", String.valueOf(start)).addQueryParameter("limit", "400").build()));
        JSONArray a = r.optJSONArray("Items"); total = r.optInt("TotalRecordCount", 0);
        if (a == null || a.length() == 0) break;
        for (int i = 0; i < a.length(); i++) { JSONObject it = a.optJSONObject(i); if (it != null && seen.add(it.optString("Id"))) { try { out.add(song(it, dirs)); } catch (org.json.JSONException e) { throw new IOException(e); } } }
        start += a.length(); p.at(Math.min(start, total), total);
      }
      return out;
    }
    private JSONObject song(JSONObject it, Map<String, String> dirs) throws org.json.JSONException {
      JSONArray ms = it.optJSONArray("MediaSources"); JSONObject src = ms == null || ms.length() == 0 ? new JSONObject() : ms.getJSONObject(0), au = new JSONObject();
      JSONArray st = src.optJSONArray("MediaStreams"); if (st != null) for (int i = 0; i < st.length(); i++) if ("Audio".equals(st.getJSONObject(i).optString("Type"))) { au = st.getJSONObject(i); break; }
      String fmt = fmtOf(str(au, "Codec"), str(src, "Container")), artist = join(it.optJSONArray("Artists"), null), aa = str(it, "AlbumArtist"), album = str(it, "Album"), alId = str(it, "AlbumId");
      String dir = dirs.get(alId); if (dir == null || alId.isEmpty()) { dir = piece(aa.isEmpty() ? artist : aa, "Unknown Artist") + "/" + piece(album, "Unknown Album"); dirs.put(alId, dir); }
      int br = au.optInt("BitRate", src.optInt("Bitrate", 0));
      JSONObject t = new JSONObject();
      t.put("id", it.getString("Id")); t.put("ext", extOf(fmt, str(src, "Container"))); t.put("vdir", dir); t.put("size", src.optLong("Size", 0));
      t.put("title", str(it, "Name").isEmpty() ? "Unknown" : str(it, "Name")); t.put("artist", artist.isEmpty() ? (aa.isEmpty() ? "Unknown Artist" : aa) : artist); t.put("albumArtist", aa); t.put("aaTag", !aa.isEmpty());
      t.put("album", album.isEmpty() ? "Unknown Album" : album); t.put("genre", join(it.optJSONArray("Genres"), null)); t.put("label", ""); t.put("composer", "");
      t.put("year", it.optInt("ProductionYear", 0)); t.put("track", it.optInt("IndexNumber", 0)); t.put("disc", it.optInt("ParentIndexNumber", 0));
      t.put("dur", (int) Math.round(it.optLong("RunTimeTicks", 0) / 1e7)); t.put("bits", "FLAC".equals(fmt) || "ALAC".equals(fmt) || "WAV".equals(fmt) ? au.optInt("BitDepth", 0) : 0);
      t.put("khz", Math.round(au.optInt("SampleRate", 0) / 100.0) / 10.0); t.put("fmt", fmt); t.put("codec", str(au, "Codec")); t.put("kbps", (int) Math.round(br / 1000.0)); t.put("lyric", ""); t.put("added", isoMs(str(it, "DateCreated")));
      JSONObject tags = it.optJSONObject("ImageTags"); String own = tags == null ? "" : tags.optString("Primary", ""), alb = str(it, "AlbumPrimaryImageTag");
      if (!alb.isEmpty() && !alId.isEmpty()) { t.put("coverId", alId); t.put("coverTag", alb); } else if (!own.isEmpty()) { t.put("coverId", it.getString("Id")); t.put("coverTag", own); }
      return t;
    }
    @Override public List<Entry> files(Progress p) { return null; }
    @Override public RemoteFile open(final String id) {
      return new HttpFile(() -> new Request.Builder().url(url("Audio").addPathSegment(id).addPathSegment("stream").addQueryParameter("static", "true").build()).header("Authorization", auth()), b -> http.call(b.build()), 0);
    }
    @Override public byte[] cover(String id) throws IOException {
      try (Response r = http.call(new Request.Builder().url(url("Items").addPathSegment(id).addPathSegments("Images/Primary").addQueryParameter("maxWidth", "1000").addQueryParameter("quality", "92").build()).header("Authorization", auth()).build())) {
        if (!r.isSuccessful() || r.body() == null) throw status(r.code(), base.host()); return all(r.body().byteStream(), 40L << 20);
      }
    }
    @Override public String lyrics(String id) throws IOException {
      JSONObject o; try { o = json(new Request.Builder().url(url("Audio").addPathSegment(id).addPathSegment("Lyrics").build())); } catch (NetError e) { if ("notfound".equals(e.code)) return ""; throw e; }
      JSONArray l = o.optJSONArray("Lyrics"); StringBuilder b = new StringBuilder(); if (l == null) return "";
      for (int i = 0; i < l.length(); i++) { JSONObject x = l.optJSONObject(i); if (x == null) continue; if (!x.isNull("Start") && x.has("Start")) b.append(lrcTime(x.optLong("Start") / 10000)); b.append(str(x, "Text")).append('\n'); }
      return b.toString();
    }
    @Override public void close() { }
  }

  /* ================= Subsonic (Navidrome, Airsonic, Gonic, LMS, Nextcloud Music ...) ================= */
  static final class Subsonic implements Source {
    private final JSONObject cfg; private final Http http; private HttpUrl base; private String salt, tok, plain;
    Subsonic(JSONObject cfg) throws IOException { this.cfg = cfg; http = new Http(cfg.optString("pin")); base = HttpUrl.parse(cfg.optString("base")); salt = cfg.optString("salt"); tok = cfg.optString("token"); plain = cfg.optString("plain"); }
    private HttpUrl.Builder url(String m) {
      HttpUrl.Builder b = base.newBuilder().addPathSegment("rest").addPathSegment(m + ".view").addQueryParameter("u", cfg.optString("user")).addQueryParameter("v", "1.16.1").addQueryParameter("c", "LiquidDark").addQueryParameter("f", "json");
      if (!plain.isEmpty()) return b.addQueryParameter("p", "enc:" + hex(plain.getBytes(StandardCharsets.UTF_8)));
      return b.addQueryParameter("t", tok).addQueryParameter("s", salt);
    }
    private JSONObject get(HttpUrl u) throws IOException {
      try (Response r = http.call(new Request.Builder().url(u).build())) {
        if (!r.isSuccessful() || r.body() == null) throw status(r.code(), base.host());
        JSONObject o; try { o = new JSONObject(new String(all(r.body().byteStream(), 64L << 20), StandardCharsets.UTF_8)).getJSONObject("subsonic-response"); } catch (org.json.JSONException e) { throw new NetError("server", "This server does not speak the Subsonic language"); }
        if ("ok".equals(o.optString("status"))) return o;
        JSONObject er = o.optJSONObject("error"); int c = er == null ? 0 : er.optInt("code"); String m = er == null ? "unknown error" : er.optString("message");
        throw new NetError(c == 41 || c == 42 ? "tokenauth" : c == 40 || c == 44 || c == 50 ? "auth" : c == 70 ? "notfound" : "server", m);
      }
    }
    @Override public JSONObject login() throws IOException {
      return firstThatAnswers(cfg.optString("url"), u -> {
        base = u; byte[] s = new byte[8]; new java.security.SecureRandom().nextBytes(s); salt = hex(s); tok = md5(cfg.optString("pass") + salt); plain = "";
        JSONObject r;
        try { r = get(url("ping").build()); }
        catch (NetError e) { if (!"tokenauth".equals(e.code)) throw e; plain = cfg.optString("pass"); r = get(url("ping").build()); }   // a server that can not check tokens (LDAP accounts)
        try { return new JSONObject().put("base", u.toString()).put("salt", salt).put("token", plain.isEmpty() ? tok : "").put("plain", plain).put("server", r.optString("type", "")); } catch (org.json.JSONException e) { throw new IOException(e); }
      });
    }
    @Override public List<JSONObject> songs(Progress p) throws IOException {
      List<JSONObject> out = new ArrayList<>(); Set<String> seen = new HashSet<>(); Map<String, String> dirs = new HashMap<>(); final int page = 500;
      try {
        for (int off = 0; ; off += page) {   // one search for "everything", page by page
          JSONObject r = get(url("search3").addQueryParameter("query", "").addQueryParameter("artistCount", "0").addQueryParameter("albumCount", "0").addQueryParameter("songCount", String.valueOf(page)).addQueryParameter("songOffset", String.valueOf(off)).build());
          JSONObject sr = r.optJSONObject("searchResult3"); JSONArray a = sr == null ? null : sr.optJSONArray("song"); int before = out.size();
          add(a, out, seen, dirs); p.at(out.size(), 0);
          if (a == null || a.length() < page || out.size() == before) break;
        }
      } catch (NetError e) { if ("auth".equals(e.code) || "unreachable".equals(e.code)) throw e; out.clear(); seen.clear(); }
      if (!out.isEmpty()) return out;
      for (int off = 0; ; off += page) {   // servers whose search needs a word: album by album
        JSONObject r = get(url("getAlbumList2").addQueryParameter("type", "alphabeticalByName").addQueryParameter("size", String.valueOf(page)).addQueryParameter("offset", String.valueOf(off)).build());
        JSONObject l = r.optJSONObject("albumList2"); JSONArray al = l == null ? null : l.optJSONArray("album"); if (al == null || al.length() == 0) break;
        for (int i = 0; i < al.length(); i++) { JSONObject one = get(url("getAlbum").addQueryParameter("id", al.optJSONObject(i).optString("id")).build()).optJSONObject("album"); if (one != null) add(one.optJSONArray("song"), out, seen, dirs); p.at(out.size(), 0); }
        if (al.length() < page) break;
      }
      return out;
    }
    private void add(JSONArray a, List<JSONObject> out, Set<String> seen, Map<String, String> dirs) throws IOException {
      if (a == null) return;
      for (int i = 0; i < a.length(); i++) {
        JSONObject it = a.optJSONObject(i); if (it == null || it.optBoolean("isDir") || it.optBoolean("isVideo") || !seen.add(it.optString("id"))) continue;
        try {
          String ct = str(it, "contentType"), suf = str(it, "suffix").toLowerCase(Locale.ROOT), fmt = fmtOf(suf.equals("m4a") && it.optInt("bitDepth", 0) > 0 && it.optInt("bitRate", 0) > 400 ? "alac" : suf, suf);
          String artist = join(it.optJSONArray("artists"), "name"); if (artist.isEmpty()) artist = str(it, "artist");
          String aa = join(it.optJSONArray("albumArtists"), "name"); if (aa.isEmpty()) aa = str(it, "displayAlbumArtist");
          String album = str(it, "album"), alId = str(it, "albumId"), dir = dirs.get(alId);
          if (dir == null || alId.isEmpty()) { dir = piece(aa.isEmpty() ? artist : aa, "Unknown Artist") + "/" + piece(album, "Unknown Album"); dirs.put(alId, dir); }
          String genre = join(it.optJSONArray("genres"), "name"); if (genre.isEmpty()) genre = str(it, "genre");
          JSONObject t = new JSONObject();
          t.put("id", it.getString("id")); t.put("ext", extOf(fmt, suf)); t.put("vdir", dir); t.put("size", it.optLong("size", 0));
          t.put("title", str(it, "title").isEmpty() ? "Unknown" : str(it, "title")); t.put("artist", artist.isEmpty() ? "Unknown Artist" : artist); t.put("albumArtist", aa); t.put("aaTag", !aa.isEmpty());
          t.put("album", album.isEmpty() ? "Unknown Album" : album); t.put("genre", genre); t.put("label", ""); t.put("composer", str(it, "displayComposer"));
          t.put("year", it.optInt("year", 0)); t.put("track", it.optInt("track", 0)); t.put("disc", it.optInt("discNumber", 0)); t.put("dur", it.optInt("duration", 0));
          t.put("bits", "FLAC".equals(fmt) || "ALAC".equals(fmt) || "WAV".equals(fmt) ? it.optInt("bitDepth", 0) : 0); t.put("khz", Math.round(it.optInt("samplingRate", 0) / 100.0) / 10.0);
          t.put("fmt", fmt); t.put("codec", suf.isEmpty() ? ct : suf); t.put("kbps", it.optInt("bitRate", 0)); t.put("lyric", ""); t.put("added", isoMs(str(it, "created")));
          if (!str(it, "coverArt").isEmpty()) { String c = str(it, "coverArt"); t.put("coverId", c); t.put("coverTag", c); }
          out.add(t);
        } catch (org.json.JSONException e) { throw new IOException(e); }
      }
    }
    @Override public List<Entry> files(Progress p) { return null; }
    @Override public RemoteFile open(final String id) { return new HttpFile(() -> new Request.Builder().url(url("stream").addQueryParameter("id", id).addQueryParameter("format", "raw").build()), b -> http.call(b.build()), 0); }
    @Override public byte[] cover(String id) throws IOException {
      try (Response r = http.call(new Request.Builder().url(url("getCoverArt").addQueryParameter("id", id).addQueryParameter("size", "1000").build()).build())) {
        if (!r.isSuccessful() || r.body() == null) throw status(r.code(), base.host());
        if (String.valueOf(r.header("Content-Type", "")).contains("json")) throw new NetError("notfound", "No cover"); return all(r.body().byteStream(), 40L << 20);
      }
    }
    @Override public String lyrics(String id) throws IOException {
      JSONObject r; try { r = get(url("getLyricsBySongId").addQueryParameter("id", id).build()); } catch (NetError e) { if ("unreachable".equals(e.code) || "auth".equals(e.code)) throw e; return ""; }   // older servers do not know the question
      JSONObject l = r.optJSONObject("lyricsList"); JSONArray a = l == null ? null : l.optJSONArray("structuredLyrics"); if (a == null || a.length() == 0) return "";
      JSONObject best = a.optJSONObject(0); for (int i = 0; i < a.length(); i++) if (a.optJSONObject(i).optBoolean("synced")) { best = a.optJSONObject(i); break; }
      StringBuilder b = new StringBuilder(); JSONArray ln = best.optJSONArray("line"); boolean sy = best.optBoolean("synced"); long offs = best.optLong("offset", 0);
      if (ln != null) for (int i = 0; i < ln.length(); i++) { JSONObject x = ln.optJSONObject(i); if (sy) b.append(lrcTime(x.optLong("start") - offs)); b.append(str(x, "value")).append('\n'); }
      return b.toString();
    }
    @Override public void close() { }
  }

  /* ================= WebDAV (Nextcloud, ownCloud, Synology, QNAP, Apache ...) ================= */
  static final class WebDav implements Source {
    private final JSONObject cfg; private final Http http; private HttpUrl base; private volatile String nonce = "", realm = "", opaque, qop = "", algo = ""; private int nc = 0; private volatile boolean digest = false;
    WebDav(JSONObject cfg) throws IOException { this.cfg = cfg; http = new Http(cfg.optString("pin")); base = HttpUrl.parse(cfg.optString("base")); }
    private static String par(String h, String k) { java.util.regex.Matcher m = java.util.regex.Pattern.compile("(?i)(?:^|[\\s,])" + k + "\\s*=\\s*(?:\"([^\"]*)\"|([^\\s,]+))").matcher(h); return m.find() ? (m.group(1) != null ? m.group(1) : m.group(2)) : null; }
    private synchronized String digestHeader(Request r) {
      String uri = r.url().encodedPath() + (r.url().encodedQuery() == null ? "" : "?" + r.url().encodedQuery()), cn = hex(new java.math.BigInteger(64, new java.security.SecureRandom()).toByteArray()), n = String.format(Locale.ROOT, "%08x", ++nc);
      String ha1 = md5(cfg.optString("user") + ":" + realm + ":" + cfg.optString("pass")); if ("md5-sess".equalsIgnoreCase(algo)) ha1 = md5(ha1 + ":" + nonce + ":" + cn);
      String ha2 = md5(r.method() + ":" + uri), resp = qop.isEmpty() ? md5(ha1 + ":" + nonce + ":" + ha2) : md5(ha1 + ":" + nonce + ":" + n + ":" + cn + ":auth:" + ha2);
      return "Digest username=\"" + cfg.optString("user").replace("\\", "\\\\").replace("\"", "\\\"") + "\", realm=\"" + realm + "\", nonce=\"" + nonce + "\", uri=\"" + uri + "\", response=\"" + resp + "\"" + (algo.isEmpty() ? "" : ", algorithm=" + algo) + (opaque == null ? "" : ", opaque=\"" + opaque + "\"") + (qop.isEmpty() ? "" : ", qop=auth, nc=" + n + ", cnonce=\"" + cn + "\"");
    }
    private Response send(Request.Builder b) throws IOException {
      boolean cred = !cfg.optString("user").isEmpty();
      for (int i = 0; ; i++) {
        Request r = b.build();
        if (cred) r = r.newBuilder().header("Authorization", digest ? digestHeader(r) : Credentials.basic(cfg.optString("user"), cfg.optString("pass"), StandardCharsets.UTF_8)).build();
        Response x = http.call(r);
        if (x.code() != 401 || !cred || i >= 1) return x;
        String dg = null; for (String h : x.headers("WWW-Authenticate")) if (h.regionMatches(true, 0, "Digest", 0, 6) && !"SHA-256".equalsIgnoreCase(par(h, "algorithm"))) dg = h;
        if (dg == null) return x;
        x.close();
        synchronized (this) { nonce = String.valueOf(par(dg, "nonce")); realm = par(dg, "realm") == null ? "" : par(dg, "realm"); opaque = par(dg, "opaque"); algo = par(dg, "algorithm") == null ? "" : par(dg, "algorithm"); String q = par(dg, "qop"); qop = q != null && java.util.Arrays.asList(q.toLowerCase(Locale.ROOT).split("\\s*,\\s*")).contains("auth") ? "auth" : ""; nc = 0; digest = true; }
      }
    }
    private static final byte[] ASK = "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>".getBytes(StandardCharsets.UTF_8);
    private HttpUrl at(String path, boolean dir) { HttpUrl.Builder b = base.newBuilder(); for (String s : path.split("/")) if (!s.isEmpty()) b.addPathSegment(s); if (dir) b.addPathSegment(""); return b.build(); }
    private static String plainPath(HttpUrl u) { StringBuilder b = new StringBuilder(); for (String s : u.pathSegments()) if (!s.isEmpty()) b.append('/').append(s); return b.toString(); }
    /** One folder: files go to `out`, sub-folders to `dirs`. */
    private void folder(String path, List<Entry> out, Deque<String> dirs) throws IOException {
      HttpUrl u = at(path, true); byte[] xml;
      try (Response r = send(new Request.Builder().url(u).method("PROPFIND", RequestBody.create(ASK, MediaType.parse("application/xml"))).header("Depth", "1"))) {
        if (r.code() == 405 || r.code() == 501 || (r.isSuccessful() && r.code() != 207)) throw new NetError("server", "This address is not a WebDAV folder");
        if (r.code() != 207 || r.body() == null) throw status(r.code(), u.host());
        u = r.request().url(); xml = all(r.body().byteStream(), 64L << 20);
      }
      String self = plainPath(u);
      try {
        javax.xml.parsers.DocumentBuilderFactory f = javax.xml.parsers.DocumentBuilderFactory.newInstance(); f.setNamespaceAware(true);
        try { f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true); } catch (Exception ignored) { }   // Android's own parser never loads outside entities
        org.w3c.dom.NodeList rs = f.newDocumentBuilder().parse(new ByteArrayInputStream(xml)).getElementsByTagNameNS("DAV:", "response");
        for (int i = 0; i < rs.getLength(); i++) {
          org.w3c.dom.Element e = (org.w3c.dom.Element) rs.item(i); org.w3c.dom.NodeList h = e.getElementsByTagNameNS("DAV:", "href"); if (h.getLength() == 0) continue;
          HttpUrl hu = u.resolve(h.item(0).getTextContent().trim().replace(" ", "%20")); if (hu == null) continue;
          String p = plainPath(hu); if (p.equals(self) || !p.startsWith(self + "/")) continue;
          String name = p.substring(self.length() + 1); if (name.indexOf('/') >= 0) continue;
          String rel = path.isEmpty() ? name : path + "/" + name;
          if (e.getElementsByTagNameNS("DAV:", "collection").getLength() > 0) { dirs.add(rel); continue; }
          Entry x = new Entry(); x.path = rel; org.w3c.dom.NodeList l = e.getElementsByTagNameNS("DAV:", "getcontentlength"), m = e.getElementsByTagNameNS("DAV:", "getlastmodified");
          if (l.getLength() > 0) try { x.size = Long.parseLong(l.item(0).getTextContent().trim()); } catch (NumberFormatException ignored) { }
          if (m.getLength() > 0) try { java.text.SimpleDateFormat df = new java.text.SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss zzz", Locale.US); x.modified = df.parse(m.item(0).getTextContent().trim()).getTime(); } catch (java.text.ParseException ignored) { }
          out.add(x);
        }
      } catch (IOException e) { throw e; } catch (Exception e) { throw new NetError("server", "The folder list could not be read: " + e.getMessage(), e); }
    }
    @Override public JSONObject login() throws IOException {
      return firstThatAnswers(cfg.optString("url"), u -> {
        base = u; digest = false; folder("", new ArrayList<Entry>(), new ArrayDeque<String>());
        try { return new JSONObject().put("base", u.toString()).put("pass", cfg.optString("pass")).put("server", u.host()); } catch (org.json.JSONException e) { throw new IOException(e); }
      });
    }
    @Override public List<JSONObject> songs(Progress p) { return null; }
    @Override public List<Entry> files(Progress p) throws IOException {
      List<Entry> out = new ArrayList<>(); ArrayDeque<String> dirs = new ArrayDeque<>(); Set<String> seen = new HashSet<>(); dirs.add("");
      while (!dirs.isEmpty()) { String d = dirs.poll(); if (!seen.add(d)) continue; if (d.startsWith(".") || d.contains("/.") || d.contains("@eaDir")) continue; try { folder(d, out, dirs); } catch (NetError e) { if (d.isEmpty() || !skippable(e)) throw e; } p.at(out.size(), 0); }
      return out;
    }
    @Override public RemoteFile open(final String id) { return new HttpFile(() -> new Request.Builder().url(at(id, false)), this::send, 0); }
    @Override public byte[] cover(String id) throws IOException { try (InputStream in = open(id).openAt(0)) { return all(in, 40L << 20); } }
    @Override public String lyrics(String id) { return ""; }
    @Override public void close() { }
  }

  /* ================= Google Drive (a folder, with all its sub-folders) =================
   * Two ways in: a folder shared as "anyone with the link" + a free API key ("pass"), or the person's own Google sign-in ("refresh"; user = client id, pass = client secret).
   * Read-only. Entries carry the Drive file id in `ref`, so a song keeps its address when it is renamed or moved. */
  static String driveApi = "https://www.googleapis.com", googleToken = "https://oauth2.googleapis.com/token";   // changed only by the test
  static final class GDrive implements Source {
    private final JSONObject cfg; private final Http http; private final String root, resKey; private String access = ""; private long until = 0;
    GDrive(JSONObject cfg) throws IOException {
      this.cfg = cfg; http = new Http(""); String u = cfg.optString("url").trim(), id = "";
      java.util.regex.Matcher m = java.util.regex.Pattern.compile("(?:/folders/|[?&]id=)([A-Za-z0-9_-]{10,})").matcher(u);
      if (m.find()) id = m.group(1); else if (u.matches("[A-Za-z0-9_-]{10,}")) id = u; else if (u.isEmpty() && oauth()) id = "root";
      if (id.isEmpty()) throw new NetError("input", "Paste the link of a Google Drive folder. It looks like drive.google.com/drive/folders/...");
      root = id; m = java.util.regex.Pattern.compile("[?&]resourcekey=([A-Za-z0-9_-]+)").matcher(u); resKey = m.find() ? m.group(1) : "";
    }
    private boolean oauth() { return !cfg.optString("refresh").isEmpty(); }
    private synchronized String token(boolean fresh) throws IOException {
      if (!fresh && !access.isEmpty() && System.currentTimeMillis() < until) return access;
      JSONObject o = tokenCall(http, new okhttp3.FormBody.Builder().add("grant_type", "refresh_token").add("refresh_token", cfg.optString("refresh")).add("client_id", cfg.optString("user")).add("client_secret", cfg.optString("pass")).build());
      access = o.optString("access_token"); until = System.currentTimeMillis() + Math.max(60, o.optLong("expires_in", 3600) - 120) * 1000; return access;
    }
    static JSONObject tokenCall(Http http, RequestBody b) throws IOException {
      try (Response r = http.call(new Request.Builder().url(googleToken).post(b).build())) {
        JSONObject o; try { o = new JSONObject(new String(all(r.body().byteStream(), 1 << 20), StandardCharsets.UTF_8)); } catch (org.json.JSONException e) { throw new NetError("server", "Google answered with error " + r.code()); }
        if (r.isSuccessful() && !o.optString("access_token").isEmpty()) return o;
        String e = o.optString("error"); throw new NetError("input", e.equals("invalid_grant") ? "Google signed this app out. Sign in with Google again. (A project in Testing is signed out every 7 days: the last step of the guide stops that.)" : e.startsWith("invalid_client") || e.equals("unauthorized_client") ? "Google does not know this client ID and secret. Copy both again." : "Google said: " + o.optString("error_description", e));
      }
    }
    private Request.Builder sign(Request.Builder b, boolean fresh) throws IOException {
      if (!resKey.isEmpty()) b.header("X-Goog-Drive-Resource-Keys", root + "/" + resKey);
      return oauth() ? b.header("Authorization", "Bearer " + token(fresh)) : b.header("X-Goog-Api-Key", cfg.optString("pass").trim());   // in a header, so the key is never part of an address
    }
    /** Sends; an expired sign-in is renewed once, "too fast" is waited out. */
    private Response send(Request.Builder b) throws IOException {
      for (int i = 0; ; i++) {
        Response r = http.call(sign(b, i > 0 && oauth()).build()); if (r.isSuccessful() || r.code() == 416) return r;
        int c = r.code(); String why = "", msg = "";
        try { JSONObject e = new JSONObject(new String(all(r.body().byteStream(), 1 << 20), StandardCharsets.UTF_8)).getJSONObject("error"); msg = e.optString("message"); JSONArray a = e.optJSONArray("errors"); if (a != null && a.length() > 0) why = a.getJSONObject(0).optString("reason"); } catch (Exception ignored) { } finally { r.close(); }
        if (c == 401 && oauth() && i == 0) continue;
        if ((c == 429 || c >= 500 || why.contains("ateLimitExceeded")) && i < 5) { try { Thread.sleep(700L << i); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new java.io.InterruptedIOException(); } continue; }
        if (c == 404) throw new NetError("notfound", oauth() ? "Google Drive has no such folder or file for this account" : "Google Drive can not open this folder. Share it as \"Anyone with the link\" and copy the link again.");
        if (msg.contains("API key not valid") || why.equals("keyInvalid")) throw new NetError("input", "Google does not know this API key. Copy it again.");
        if (why.equals("accessNotConfigured") || msg.contains("has not been used in project")) throw new NetError("input", "The Google Drive API is not switched on in your Google Cloud project yet. Switch it on, wait a few minutes and try again.");
        if (why.equals("downloadQuotaExceeded")) throw new NetError("server", "Google limits this file for now because it was opened too often. Try again later.");
        throw new NetError(c == 401 ? "input" : "server", "Google Drive said: " + (msg.isEmpty() ? "error " + c : msg));
      }
    }
    private JSONObject json(HttpUrl u) throws IOException { try (Response r = send(new Request.Builder().url(u))) { return new JSONObject(new String(all(r.body().byteStream(), 64L << 20), StandardCharsets.UTF_8)); } catch (org.json.JSONException e) { throw new NetError("server", "Google Drive sent something unreadable"); } }
    private HttpUrl.Builder api(String id) { HttpUrl.Builder b = HttpUrl.parse(driveApi).newBuilder().addPathSegments("drive/v3/files"); if (!id.isEmpty()) b.addPathSegment(id); return b.addQueryParameter("supportsAllDrives", "true"); }
    @Override public JSONObject login() throws IOException {
      if (!oauth() && cfg.optString("pass").trim().isEmpty()) throw new NetError("input", "Paste your Google API key");
      JSONObject f = json(api(root).addQueryParameter("fields", "id,name,mimeType").build());
      if (!FOLDER.equals(f.optString("mimeType"))) throw new NetError("input", "That link is a file, not a folder");
      try { return new JSONObject().put("base", "drive:" + f.optString("id")).put("serverId", f.optString("id")).put("pass", cfg.optString("pass")).put("refresh", cfg.optString("refresh")).put("server", root.equals("root") ? "Google Drive" : f.optString("name")); } catch (org.json.JSONException e) { throw new IOException(e); }
    }
    private static final String FOLDER = "application/vnd.google-apps.folder";
    @Override public List<JSONObject> songs(Progress p) { return null; }
    @Override public List<Entry> files(Progress p) throws IOException {
      List<Entry> out = new ArrayList<>(); ArrayDeque<String[]> dirs = new ArrayDeque<>(); Set<String> seen = new HashSet<>(), ids = new HashSet<>(); dirs.add(new String[] { root, "" });
      while (!dirs.isEmpty()) {
        String[] d = dirs.poll(); if (!seen.add(d[0])) continue; String page = "";
        do {
          HttpUrl.Builder b = api("").addQueryParameter("includeItemsFromAllDrives", "true").addQueryParameter("q", "'" + d[0] + "' in parents and trashed = false").addQueryParameter("pageSize", "1000").addQueryParameter("orderBy", "name")
              .addQueryParameter("fields", "nextPageToken,files(id,name,mimeType,size,modifiedTime,shortcutDetails(targetId,targetMimeType))");
          if (!page.isEmpty()) b.addQueryParameter("pageToken", page);
          JSONObject r = json(b.build()); JSONArray a = r.optJSONArray("files"); page = r.optString("nextPageToken");
          if (a != null) for (int i = 0; i < a.length(); i++) {
            JSONObject f = a.optJSONObject(i), sc = f.optJSONObject("shortcutDetails"); String id = sc == null ? f.optString("id") : sc.optString("targetId"), mt = sc == null ? f.optString("mimeType") : sc.optString("targetMimeType"), n = piece(f.optString("name"), "file"), rel = d[1].isEmpty() ? n : d[1] + "/" + n;
            if (FOLDER.equals(mt)) { dirs.add(new String[] { id, rel }); continue; }
            if (mt.startsWith("application/vnd.google-apps") || !ids.add(id)) continue;
            Entry e = new Entry(); e.path = rel; e.ref = id; e.size = f.optLong("size", 0); e.modified = isoMs(f.optString("modifiedTime")); out.add(e);
          }
          p.at(out.size(), 0);
        } while (!page.isEmpty());
      }
      return out;
    }
    @Override public RemoteFile open(final String id) { return new HttpFile(() -> new Request.Builder().url(api(id).addQueryParameter("alt", "media").build()), this::send, 0); }
    @Override public byte[] cover(String id) throws IOException { try (InputStream in = open(id).openAt(0)) { return all(in, 40L << 20); } }
    @Override public String lyrics(String id) { return ""; }
    @Override public void close() { }
  }

  /** "Sign in with Google": the browser comes back to a small address on this phone (127.0.0.1) with a one-time code. PKCE + state: nobody else can use it. */
  static final class GoogleLogin implements java.io.Closeable {
    static String page = "https://accounts.google.com/o/oauth2/v2/auth";
    private final java.net.ServerSocket srv; private final String id, secret, verifier, state;
    GoogleLogin(String id, String secret) throws IOException {
      this.id = id.trim(); this.secret = secret.trim(); if (this.id.isEmpty() || this.secret.isEmpty()) throw new NetError("input", "Paste the client ID and the client secret");
      byte[] a = new byte[32], b = new byte[16]; java.security.SecureRandom r = new java.security.SecureRandom(); r.nextBytes(a); r.nextBytes(b); verifier = hex(a); state = hex(b);
      srv = new java.net.ServerSocket(0, 8, java.net.InetAddress.getByAddress(new byte[] { 127, 0, 0, 1 })); srv.setSoTimeout(10 * 60000);
    }
    private String back() { return "http://127.0.0.1:" + srv.getLocalPort(); }
    String address() {
      byte[] h; try { h = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)); } catch (Exception e) { throw new IllegalStateException(e); }
      return HttpUrl.parse(page).newBuilder().addQueryParameter("client_id", id).addQueryParameter("redirect_uri", back()).addQueryParameter("response_type", "code").addQueryParameter("scope", "https://www.googleapis.com/auth/drive.readonly")
          .addQueryParameter("code_challenge", okio.ByteString.of(h).base64Url().replace("=", "")).addQueryParameter("code_challenge_method", "S256").addQueryParameter("access_type", "offline").addQueryParameter("prompt", "consent").addQueryParameter("state", state).build().toString();
    }
    /** Waits for the browser, then returns the refresh token. */
    String await() throws IOException {
      while (true) {
        String line; try (java.net.Socket s = srv.accept()) {
          s.setSoTimeout(3000); java.io.BufferedReader r = new java.io.BufferedReader(new java.io.InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8)); try { line = r.readLine(); } catch (IOException e) { continue; }   // a spare connection the browser opened and does not use
          HttpUrl u = line == null || !line.startsWith("GET /") ? null : HttpUrl.parse("http://127.0.0.1" + line.split(" ")[1]); boolean ours = u != null && state.equals(u.queryParameter("state")); String err = ours ? u.queryParameter("error") : null, code = ours ? u.queryParameter("code") : null;
          byte[] body = ("<!doctype html><meta name=viewport content='width=device-width'><body style='background:#000;color:#fff;font:18px sans-serif;padding:2em'>" + (code != null ? "Signed in. Go back to Liquid Dark." : ours ? "Not signed in. Go back to Liquid Dark." : "Nothing here.")).getBytes(StandardCharsets.UTF_8);
          s.getOutputStream().write(("HTTP/1.1 " + (ours ? "200 OK" : "404 Not Found") + "\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\nContent-Length: " + body.length + "\r\n\r\n").getBytes(StandardCharsets.US_ASCII)); s.getOutputStream().write(body); s.getOutputStream().flush();
          if (err != null) throw new NetError("input", err.equals("access_denied") ? "Google sign-in was cancelled" : "Google said: " + err);
          if (code == null) continue;   // the browser asking for an icon
          String t = GDrive.tokenCall(new Http(""), new okhttp3.FormBody.Builder().add("grant_type", "authorization_code").add("code", code).add("client_id", id).add("client_secret", secret).add("redirect_uri", back()).add("code_verifier", verifier).build()).optString("refresh_token");
          if (t.isEmpty()) throw new NetError("server", "Google did not allow a lasting sign-in. Try again."); return t;
        } catch (java.net.SocketTimeoutException e) { throw new NetError("input", "Google sign-in took too long. Try again."); }
        catch (java.net.SocketException e) { if (srv.isClosed()) throw new NetError("input", "Google sign-in was cancelled"); }
      }
    }
    @Override public void close() { try { srv.close(); } catch (IOException ignored) { } }
  }

  /* ================= SMB (Windows share, NAS) ================= */
  static final class Smb implements Source {
    private final JSONObject cfg; private String host = "", share = "", root = ""; private int port = 445;
    private com.hierynomus.smbj.SMBClient client; private com.hierynomus.smbj.connection.Connection con; private com.hierynomus.smbj.session.Session ses; private com.hierynomus.smbj.share.DiskShare disk;
    Smb(JSONObject cfg) throws IOException {
      this.cfg = cfg; String s = cfg.optString("url").trim().replace('\\', '/'); if (s.regionMatches(true, 0, "smb:", 0, 4)) s = s.substring(4);
      List<String> p = new ArrayList<>(); for (String x : s.split("/")) if (!x.trim().isEmpty()) p.add(x.trim());
      if (p.isEmpty()) throw new NetError("input", "Type the address of the PC or NAS"); 
      if (p.size() < 2) throw new NetError("input", "Add the name of the shared folder, like 192.168.1.5/Music");
      host = p.get(0); int c = host.lastIndexOf(':'); if (c > 0 && host.indexOf(':') == c) { try { port = Integer.parseInt(host.substring(c + 1)); } catch (NumberFormatException e) { throw new NetError("input", "The port is not a number"); } host = host.substring(0, c); }
      share = p.get(1); StringBuilder r = new StringBuilder(); for (int i = 2; i < p.size(); i++) { if (r.length() > 0) r.append('/'); r.append(p.get(i)); } root = r.toString();
    }
    private static NetError err(Exception e, String host, String share) {
      if (e instanceof NetError) return (NetError) e;
      for (Throwable t = e; t != null; t = t.getCause()) if (t instanceof com.hierynomus.mssmb2.SMBApiException) {
        com.hierynomus.mserref.NtStatus s = ((com.hierynomus.mssmb2.SMBApiException) t).getStatus(); String n = String.valueOf(s);
        if (n.contains("LOGON") || n.contains("ACCOUNT") || n.contains("PASSWORD") || n.contains("WRONG")) return new NetError("auth", "The PC or NAS refused the sign-in", e);
        if (n.contains("ACCESS_DENIED")) return new NetError("forbidden", "This account may not open it", e);
        if (n.contains("BAD_NETWORK_NAME")) return new NetError("notfound", "There is no shared folder called " + share, e);
        if (n.contains("NOT_FOUND") || n.contains("NO_SUCH")) return new NetError("notfound", "That folder or file is not on the server", e);
        return new NetError("server", host + " answered: " + n, e);
      }
      return new NetError("unreachable", host + " did not answer (" + e.getMessage() + ")", e);
    }
    private com.hierynomus.smbj.share.DiskShare disk() throws IOException {
      for (;;) try { return connected(); } catch (NetError e) { if (!"unreachable".equals(e.code) || !waitBack()) throw e; }
    }
    private synchronized com.hierynomus.smbj.share.DiskShare connected() throws IOException {
      if (disk != null && con != null && con.isConnected() && disk.isConnected()) return disk;
      closeAll();
      try {
        com.hierynomus.smbj.SmbConfig sc = com.hierynomus.smbj.SmbConfig.builder().withTimeout(20, TimeUnit.SECONDS).withSoTimeout(0, TimeUnit.SECONDS).withMultiProtocolNegotiate(true)
            .withSecurityProvider(new com.hierynomus.security.bc.BCSecurityProvider()).withSocketFactory(new com.hierynomus.protocol.commons.socket.ProxySocketFactory(Proxy.NO_PROXY, 10000)).build();
        client = new com.hierynomus.smbj.SMBClient(sc); con = client.connect(host, port);
        String u = cfg.optString("user"), dom = null; int b = u.replace('\\', '/').indexOf('/'); if (b > 0) { dom = u.substring(0, b); u = u.substring(b + 1); }
        ses = con.authenticate(u.isEmpty() ? com.hierynomus.smbj.auth.AuthenticationContext.guest() : new com.hierynomus.smbj.auth.AuthenticationContext(u, cfg.optString("pass").toCharArray(), dom));
        com.hierynomus.smbj.share.Share sh = ses.connectShare(share);
        if (!(sh instanceof com.hierynomus.smbj.share.DiskShare)) throw new NetError("notfound", share + " is not a shared folder");
        disk = (com.hierynomus.smbj.share.DiskShare) sh; return disk;
      } catch (Exception e) { closeAll(); throw err(e, host, share); }
    }
    private void closeAll() {
      try { if (disk != null) disk.close(); } catch (Exception ignored) { } try { if (ses != null) ses.close(); } catch (Exception ignored) { }
      try { if (con != null) con.close(true); } catch (Exception ignored) { } try { if (client != null) client.close(); } catch (Exception ignored) { }
      disk = null; ses = null; con = null; client = null;
    }
    private String win(String p) { return (root.isEmpty() ? p : p.isEmpty() ? root : root + "/" + p).replace('/', '\\'); }
    @Override public JSONObject login() throws IOException {
      try { if (!root.isEmpty() && !disk().folderExists(win(""))) throw new NetError("notfound", "There is no folder " + root + " in " + share); disk().list(win("")); } catch (Exception e) { throw err(e, host, share); }
      try { return new JSONObject().put("base", cfg.optString("url")).put("pass", cfg.optString("pass")).put("server", host); } catch (org.json.JSONException e) { throw new IOException(e); }
    }
    @Override public List<JSONObject> songs(Progress p) { return null; }
    @Override public List<Entry> files(Progress p) throws IOException {
      List<Entry> out = new ArrayList<>(); ArrayDeque<String> dirs = new ArrayDeque<>(); dirs.add("");
      try {
        while (!dirs.isEmpty()) {
          String d = dirs.poll();
          List<com.hierynomus.msfscc.fileinformation.FileIdBothDirectoryInformation> in;
          try { in = disk().list(win(d)); } catch (Exception e) { NetError n = err(e, host, share); if (!d.isEmpty() && skippable(n)) continue; throw n; }   // one folder this account may not open: the others are still read
          for (com.hierynomus.msfscc.fileinformation.FileIdBothDirectoryInformation i : in) {
            String n = i.getFileName(); if (n.startsWith(".") || n.equals("@eaDir") || n.equals("$RECYCLE.BIN") || n.equals("System Volume Information")) continue; String rel = d.isEmpty() ? n : d + "/" + n;
            if ((i.getFileAttributes() & com.hierynomus.msfscc.FileAttributes.FILE_ATTRIBUTE_DIRECTORY.getValue()) != 0) { if ((i.getFileAttributes() & com.hierynomus.msfscc.FileAttributes.FILE_ATTRIBUTE_REPARSE_POINT.getValue()) == 0) dirs.add(rel); continue; }
            Entry x = new Entry(); x.path = rel; x.size = i.getEndOfFile(); x.modified = i.getLastWriteTime().toEpochMillis(); out.add(x);
          }
          p.at(out.size(), 0);
        }
      } catch (Exception e) { throw err(e, host, share); }
      return out;
    }
    private com.hierynomus.smbj.share.File openFile(String id) throws IOException {
      for (int i = 0; ; i++) {
        try {
          return disk().openFile(win(id), java.util.EnumSet.of(com.hierynomus.msdtyp.AccessMask.GENERIC_READ), null, com.hierynomus.mssmb2.SMB2ShareAccess.ALL, com.hierynomus.mssmb2.SMB2CreateDisposition.FILE_OPEN, null);
        } catch (Exception e) { NetError n = err(e, host, share); if (i > 0 || "notfound".equals(n.code) || "auth".equals(n.code) || "forbidden".equals(n.code)) throw n; synchronized (this) { closeAll(); } }   // the NAS dropped an idle connection: once more
      }
    }
    @Override public RemoteFile open(final String id) {
      return new RemoteFile() {
        private volatile long size = -1;
        @Override public long size() throws IOException { if (size < 0) openAt(0).close(); return size; }
        @Override public InputStream openAt(final long pos) throws IOException {
          final com.hierynomus.smbj.share.File f = openFile(id);
          try { size = f.getFileInformation(com.hierynomus.msfscc.fileinformation.FileStandardInformation.class).getEndOfFile(); } catch (Exception e) { try { f.close(); } catch (Exception ignored) { } throw err(e, host, share); }
          return new InputStream() {
            long at = pos; final byte[] buf = new byte[256 << 10]; int have = 0, off = 0;
            @Override public int read() throws IOException { byte[] b = new byte[1]; return read(b, 0, 1) < 1 ? -1 : b[0] & 0xff; }
            @Override public int read(byte[] b, int o, int len) throws IOException {
              if (len == 0) return 0;
              if (off >= have) { if (at >= size) return -1; try { have = f.read(buf, at); } catch (Exception e) { throw err(e, host, share); } off = 0; if (have <= 0) { have = 0; return -1; } at += have; }
              int n = Math.min(len, have - off); System.arraycopy(buf, off, b, o, n); off += n; return n;
            }
            @Override public void close() { try { f.close(); } catch (Exception ignored) { } }
          };
        }
      };
    }
    @Override public byte[] cover(String id) throws IOException { try (InputStream in = open(id).openAt(0)) { return all(in, 40L << 20); } }
    @Override public String lyrics(String id) { return ""; }
    @Override public synchronized void close() { closeAll(); }
  }
}
