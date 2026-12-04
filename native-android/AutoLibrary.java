package com.liquid.flacplayer;

import android.content.Context;
import android.net.Uri;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * v324 (owner: Android Auto): what the car screen can browse. The app writes a small copy of the library (songs, playlists, favourites) to
 * filesDir/auto-library.json whenever it changes (setAutoLibrary), so the car can browse even when the app itself is closed.
 * Tree: root -> Songs / Albums / Artists / Playlists / Favourites -> songs. A song's media id is "<list id>|<song id>": tapping it plays the whole list from there.
 */
final class AutoLibrary {
  static final String ROOT = "root", SONGS = "songs", ALBUMS = "albums", ARTISTS = "artists", PLAYLISTS = "playlists", FAVS = "favs";
  static final class Song { String id, uri, title, artist, album, albumArtist; int no, dur; }

  private static final Object LOCK = new Object();
  private static volatile AutoLibrary cached; private static volatile long cachedStamp = -1;

  boolean on = true;
  final List<Song> songs = new ArrayList<>(); final Map<String, Song> byId = new HashMap<>();
  final LinkedHashMap<String, List<Song>> albums = new LinkedHashMap<>(), artists = new LinkedHashMap<>(), playlists = new LinkedHashMap<>();
  final List<Song> favs = new ArrayList<>();

  static File file(Context c) { return new File(c.getFilesDir(), "auto-library.json"); }

  /** Writes the app's copy (temp file + rename). Called on a background thread by the plugin. */
  static void save(Context c, String json) throws Exception {
    File f = file(c), tmp = new File(f.getPath() + ".tmp");
    try (FileOutputStream o = new FileOutputStream(tmp)) { o.write(json.getBytes(StandardCharsets.UTF_8)); }
    if (!tmp.renameTo(f)) { f.delete(); if (!tmp.renameTo(f)) throw new java.io.IOException("could not save the Android Auto library"); }
    synchronized (LOCK) { cached = null; cachedStamp = -1; }
  }

  static AutoLibrary get(Context c) {
    File f = file(c); long st = f.exists() ? f.lastModified() + f.length() : 0;
    synchronized (LOCK) {
      if (cached != null && cachedStamp == st) return cached;
      AutoLibrary a = new AutoLibrary();
      try {
        if (f.exists()) {
          ByteArrayOutputStream bo = new ByteArrayOutputStream(); try (FileInputStream in = new FileInputStream(f)) { byte[] b = new byte[65536]; int n; while ((n = in.read(b)) > 0) bo.write(b, 0, n); }
          a.load(new JSONObject(bo.toString("UTF-8")));
        }
      } catch (Exception e) { a = new AutoLibrary(); }
      cached = a; cachedStamp = st; return a;
    }
  }

  void load(JSONObject o) throws Exception {
    on = o.optBoolean("on", true);
    JSONArray s = o.optJSONArray("songs"); if (s == null) s = new JSONArray();
    for (int i = 0; i < s.length(); i++) {
      JSONObject j = s.optJSONObject(i); if (j == null || j.optString("id").isEmpty() || j.optString("uri").isEmpty()) continue;
      Song x = new Song(); x.id = j.optString("id"); x.uri = j.optString("uri"); x.title = j.optString("title", "Unknown"); x.artist = j.optString("artist", ""); x.album = j.optString("album", "");
      x.albumArtist = j.optString("albumArtist", x.artist); x.no = j.optInt("no", 0); x.dur = j.optInt("dur", 0);
      songs.add(x); byId.put(x.id, x);
      add(albums, x.album + "\u0001" + x.albumArtist, x); for (String ar : x.artist.split("\\s*[;,/&]\\s*|\\s+(?i:feat\\.?|ft\\.?)\\s+")) if (!ar.trim().isEmpty()) add(artists, ar.trim(), x);
    }
    for (List<Song> l : albums.values()) Collections.sort(l, (p, q) -> p.no - q.no);
    Collections.sort(songs, (p, q) -> p.title.compareToIgnoreCase(q.title));
    JSONArray p = o.optJSONArray("playlists"); if (p != null) for (int i = 0; i < p.length(); i++) {
      JSONObject j = p.optJSONObject(i); if (j == null) continue; JSONArray ids = j.optJSONArray("ids"); List<Song> l = new ArrayList<>();
      if (ids != null) for (int k = 0; k < ids.length(); k++) { Song x = byId.get(ids.optString(k)); if (x != null) l.add(x); }
      String name = j.optString("name", "Playlist"); String key = name; int n = 2; while (playlists.containsKey(key)) key = name + " (" + (n++) + ")";
      playlists.put(key, l);
    }
    JSONArray f = o.optJSONArray("favs"); if (f != null) for (int i = 0; i < f.length(); i++) { Song x = byId.get(f.optString(i)); if (x != null) favs.add(x); }
  }
  private static void add(Map<String, List<Song>> m, String k, Song s) { List<Song> l = m.get(k); if (l == null) m.put(k, l = new ArrayList<>()); l.add(s); }

  /* ---------- lists by id ---------- */
  List<Song> list(String listId) {
    if (SONGS.equals(listId)) return songs; if (FAVS.equals(listId)) return favs;
    int c = listId.indexOf('/'); if (c < 0) return null;
    String kind = listId.substring(0, c); int i; try { i = Integer.parseInt(listId.substring(c + 1)); } catch (NumberFormatException e) { return null; }
    Map<String, List<Song>> m = ALBUMS.equals(kind) ? albums : ARTISTS.equals(kind) ? artists : PLAYLISTS.equals(kind) ? playlists : null;
    if (m == null || i < 0 || i >= m.size()) return null;
    return new ArrayList<>(m.values()).get(i);
  }

  List<MediaItem> children(String parent) {
    List<MediaItem> out = new ArrayList<>();
    if (ROOT.equals(parent)) {
      out.add(folder(SONGS, "Songs", songs.size() + " songs", MediaMetadata.MEDIA_TYPE_FOLDER_MIXED));
      out.add(folder(ALBUMS, "Albums", albums.size() + " albums", MediaMetadata.MEDIA_TYPE_FOLDER_ALBUMS));
      out.add(folder(ARTISTS, "Artists", artists.size() + " artists", MediaMetadata.MEDIA_TYPE_FOLDER_ARTISTS));
      out.add(folder(PLAYLISTS, "Playlists", playlists.size() + " playlists", MediaMetadata.MEDIA_TYPE_FOLDER_PLAYLISTS));
      out.add(folder(FAVS, "Favourites", favs.size() + " songs", MediaMetadata.MEDIA_TYPE_FOLDER_MIXED));
      return out;
    }
    if (ALBUMS.equals(parent) || ARTISTS.equals(parent) || PLAYLISTS.equals(parent)) {
      Map<String, List<Song>> m = ALBUMS.equals(parent) ? albums : ARTISTS.equals(parent) ? artists : playlists; int i = 0;
      for (Map.Entry<String, List<Song>> e : m.entrySet()) {
        String title = e.getKey(), sub = e.getValue().size() + " songs";
        if (ALBUMS.equals(parent)) { int k = title.indexOf('\u0001'); sub = title.substring(k + 1) + " · " + sub; title = title.substring(0, k); }
        out.add(folder(parent + "/" + (i++), title, sub, ALBUMS.equals(parent) ? MediaMetadata.MEDIA_TYPE_ALBUM : ARTISTS.equals(parent) ? MediaMetadata.MEDIA_TYPE_ARTIST : MediaMetadata.MEDIA_TYPE_PLAYLIST));
      }
      return out;
    }
    List<Song> l = list(parent); if (l == null) return out;
    for (Song s : l) out.add(song(parent, s, false));
    return out;
  }

  /** "<list id>|<song id>" -> the playable item (with its file), or null. */
  MediaItem item(String mediaId) {
    if (mediaId == null) return null;
    int bar = mediaId.lastIndexOf('|'); Song s = byId.get(bar >= 0 ? mediaId.substring(bar + 1) : mediaId); if (s == null) return null;
    return song(bar >= 0 ? mediaId.substring(0, bar) : SONGS, s, true);
  }
  /** Tapping one song plays its whole list from that song: -> { items, start index } or null. */
  Object[] expand(String mediaId) {
    int bar = mediaId == null ? -1 : mediaId.lastIndexOf('|'); if (bar < 0) return null;
    List<Song> l = list(mediaId.substring(0, bar)); if (l == null) return null;
    String sid = mediaId.substring(bar + 1); List<MediaItem> items = new ArrayList<>(); int start = 0;
    for (int i = 0; i < l.size(); i++) { Song s = l.get(i); if (s.id.equals(sid)) start = i; items.add(song(mediaId.substring(0, bar), s, true)); }
    return items.isEmpty() ? null : new Object[] { items, start };
  }

  private static MediaItem folder(String id, String title, String sub, int type) {
    return new MediaItem.Builder().setMediaId(id).setMediaMetadata(new MediaMetadata.Builder().setTitle(title).setSubtitle(sub).setIsBrowsable(true).setIsPlayable(false).setMediaType(type).build()).build();
  }
  private static MediaItem song(String listId, Song s, boolean withUri) {
    MediaMetadata md = new MediaMetadata.Builder().setTitle(s.title).setArtist(s.artist).setAlbumTitle(s.album).setAlbumArtist(s.albumArtist).setTrackNumber(s.no > 0 ? s.no : null)
        .setIsBrowsable(false).setIsPlayable(true).setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC).build();
    MediaItem.Builder b = new MediaItem.Builder().setMediaId(withUri ? s.id : listId + "|" + s.id).setMediaMetadata(md);
    if (withUri) b.setUri(Uri.parse(s.uri));
    return b.build();
  }
  @SuppressWarnings("unused") static String low(String s) { return s.toLowerCase(Locale.ROOT); }
}
