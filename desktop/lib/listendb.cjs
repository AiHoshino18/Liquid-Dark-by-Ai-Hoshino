'use strict';
/* Liquid Dark for Windows: the listening history, the same database as on Android (native-android/ListenDb.java), in SQLite (node:sqlite, built into Electron).
 * Same tables, same version-2 summary tables and triggers, same queries and the same compact rows for the page (i, t, a, al, aa, s, d, f, q, sid, pid, p0, p1, n, tz, l),
 * so Stats, Wrapped, Recently / Most Played, the history import / export and Clear history behave exactly like on the phone.
 * Pure Node: open(path) works with any file (tests use ':memory:'). */
const SEEN_SQL = "SELECT song_id, NULLIF(artist,''), NULLIF(album,''), NULLIF(album_artist,''), NULLIF(title,'') FROM songs_seen WHERE first_ms<?";
const DAYS_SQL = 'SELECT dn FROM listen_days ORDER BY dn DESC';
const SEEN_KEY_NEW = "song_id=NEW.song_id AND artist=COALESCE(NEW.artist,'') AND album=COALESCE(NEW.album,'') AND album_artist=COALESCE(NEW.album_artist,'') AND title=COALESCE(NEW.title,'')";
const SEEN_KEY_OLD = "song_id=OLD.song_id AND artist=COALESCE(OLD.artist,'') AND album=COALESCE(OLD.album,'') AND album_artist=COALESCE(OLD.album_artist,'') AND title=COALESCE(OLD.title,'')";
const SEEN_ADD = "INSERT OR IGNORE INTO songs_seen VALUES(NEW.song_id, COALESCE(NEW.artist,''), COALESCE(NEW.album,''), COALESCE(NEW.album_artist,''), COALESCE(NEW.title,''), NEW.start_ms);"
  + ' UPDATE songs_seen SET first_ms=MIN(first_ms, NEW.start_ms) WHERE ' + SEEN_KEY_NEW + ';';
const DAY_NEW = '((NEW.start_ms/60000 + NEW.tz_off_min)/1440)', DAY_OLD = '((OLD.start_ms/60000 + OLD.tz_off_min)/1440)';
const V1_SQL = [
  'CREATE TABLE IF NOT EXISTS listen_sessions(id TEXT PRIMARY KEY, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS listen_segments(id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, play_id TEXT NOT NULL, seq INTEGER NOT NULL,'
    + ' song_id TEXT NOT NULL, title TEXT, artist TEXT, album TEXT, album_artist TEXT, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL, dur_ms INTEGER NOT NULL,'
    + ' fg INTEGER NOT NULL DEFAULT 0, qualified INTEGER NOT NULL DEFAULT 0, start_pos_ms INTEGER, end_pos_ms INTEGER, track_dur_ms INTEGER, tz_off_min INTEGER NOT NULL DEFAULT 0,'
    + ' open INTEGER NOT NULL DEFAULT 0, UNIQUE(play_id, seq))',
  'CREATE INDEX IF NOT EXISTS idx_seg_start ON listen_segments(start_ms)',
  'CREATE INDEX IF NOT EXISTS idx_seg_song ON listen_segments(song_id, start_ms)',
  'CREATE TABLE IF NOT EXISTS listen_events(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, session_id TEXT, type TEXT NOT NULL)',
];
const V2_SQL = [
  'CREATE TABLE IF NOT EXISTS listen_days(dn INTEGER PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS songs_seen(song_id TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL, album_artist TEXT NOT NULL, title TEXT NOT NULL, first_ms INTEGER NOT NULL, PRIMARY KEY(song_id, artist, album, album_artist, title))',
  'CREATE INDEX IF NOT EXISTS idx_seen_first ON songs_seen(first_ms)',
  'INSERT OR IGNORE INTO listen_days SELECT DISTINCT ((start_ms/60000 + tz_off_min)/1440) FROM listen_segments WHERE dur_ms>=1000',
  "INSERT OR IGNORE INTO songs_seen SELECT song_id, COALESCE(artist,''), COALESCE(album,''), COALESCE(album_artist,''), COALESCE(title,''), MIN(start_ms) FROM listen_segments WHERE dur_ms>0 GROUP BY 1,2,3,4,5",
  'CREATE TRIGGER IF NOT EXISTS lf_days_ins AFTER INSERT ON listen_segments WHEN NEW.dur_ms>=1000 BEGIN INSERT OR IGNORE INTO listen_days VALUES(' + DAY_NEW + '); END',
  'CREATE TRIGGER IF NOT EXISTS lf_days_upd AFTER UPDATE ON listen_segments WHEN NEW.dur_ms>=1000 AND OLD.dur_ms<1000 BEGIN INSERT OR IGNORE INTO listen_days VALUES(' + DAY_NEW + '); END',
  'CREATE TRIGGER IF NOT EXISTS lf_days_del AFTER DELETE ON listen_segments WHEN OLD.dur_ms>=1000 BEGIN DELETE FROM listen_days WHERE dn=' + DAY_OLD + ' AND NOT EXISTS (SELECT 1 FROM listen_segments WHERE start_ms BETWEEN (' + DAY_OLD + '*1440-1000)*60000 AND (' + DAY_OLD + '*1440+2500)*60000 AND dur_ms>=1000 AND ((start_ms/60000 + tz_off_min)/1440)=' + DAY_OLD + '); END',
  'CREATE TRIGGER IF NOT EXISTS lf_seen_ins AFTER INSERT ON listen_segments WHEN NEW.dur_ms>0 BEGIN ' + SEEN_ADD + ' END',
  'CREATE TRIGGER IF NOT EXISTS lf_seen_upd AFTER UPDATE ON listen_segments WHEN NEW.dur_ms>0 AND OLD.dur_ms<=0 BEGIN ' + SEEN_ADD + ' END',
  'CREATE TRIGGER IF NOT EXISTS lf_seen_del AFTER DELETE ON listen_segments WHEN OLD.dur_ms>0 BEGIN'
    + " UPDATE songs_seen SET first_ms=COALESCE((SELECT MIN(start_ms) FROM listen_segments WHERE song_id=OLD.song_id AND dur_ms>0 AND COALESCE(artist,'')=COALESCE(OLD.artist,'') AND COALESCE(album,'')=COALESCE(OLD.album,'') AND COALESCE(album_artist,'')=COALESCE(OLD.album_artist,'') AND COALESCE(title,'')=COALESCE(OLD.title,'')), -1) WHERE " + SEEN_KEY_OLD + ';'
    + ' DELETE FROM songs_seen WHERE ' + SEEN_KEY_OLD + ' AND first_ms=-1; END',
];
const VERSION = 2;

function open(file, DatabaseSync = require('node:sqlite').DatabaseSync) {
  const d = new DatabaseSync(file);
  try { d.exec('PRAGMA journal_mode=WAL'); } catch { }
  const from = Number((d.prepare('PRAGMA user_version').get() || {}).user_version) || 0;
  if (from < 1) V1_SQL.forEach(q => d.exec(q));
  if (from < 2) V2_SQL.forEach(q => d.exec(q));
  if (from < VERSION) d.exec('PRAGMA user_version=' + VERSION);
  const tx = fn => { d.exec('BEGIN'); try { const r = fn(); d.exec('COMMIT'); return r; } catch (e) { try { d.exec('ROLLBACK'); } catch { } throw e; } };
  const api = {
    db: d,
    /** Segments left open by a crash keep their last heartbeat end: close them (tiny ones are dropped). */
    repairOpen() { d.exec('DELETE FROM listen_segments WHERE open=1 AND dur_ms<500'); d.exec('UPDATE listen_segments SET open=0 WHERE open=1'); },
    insertSegment(o) {
      return tx(() => {
        const r = d.prepare('INSERT OR IGNORE INTO listen_segments(session_id,play_id,seq,song_id,title,artist,album,album_artist,start_ms,end_ms,dur_ms,fg,start_pos_ms,end_pos_ms,track_dur_ms,tz_off_min,open) VALUES(?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,1)')
          .run(o.session, o.play, o.seq | 0, String(o.song), o.title || '', o.artist || '', o.album || '', o.albumArtist || '', o.start, o.start, o.fg ? 1 : 0, o.startPos | 0, o.startPos | 0, o.trackDur | 0, o.tz | 0);
        d.prepare('INSERT OR IGNORE INTO listen_sessions(id,start_ms,end_ms) VALUES(?,?,?)').run(o.session, o.start, o.start);
        return r.changes > 0;
      });
    },
    /** Heartbeat or close: rows shorter than 0.5 s are deleted when closing (unless qualified). Returns whether the row existed. */
    updateSegment(o) {
      return tx(() => {
        let found = true;
        if (o.closing && o.dur < 500 && !o.qualified) d.prepare('DELETE FROM listen_segments WHERE play_id=? AND seq=?').run(o.play, o.seq | 0);
        else found = d.prepare('UPDATE listen_segments SET end_ms=?, dur_ms=?, end_pos_ms=?, qualified=?, open=? WHERE play_id=? AND seq=?').run(o.end, o.dur, o.endPos | 0, o.qualified ? 1 : 0, o.closing ? 0 : 1, o.play, o.seq | 0).changes > 0;
        if (found) d.prepare('UPDATE listen_sessions SET end_ms=? WHERE id=? AND end_ms<?').run(o.end, o.session, o.end);
        return found;
      });
    },
    event(ts, session, type) {
      d.prepare('INSERT INTO listen_events(ts,session_id,type) VALUES(?,?,?)').run(ts, session, type);
      d.exec('DELETE FROM listen_events WHERE id < (SELECT MAX(id) FROM listen_events) - 5000');
    },
    query(from, to) {
      return d.prepare('SELECT song_id,title,artist,album,album_artist,start_ms,dur_ms,fg,qualified,session_id,play_id,start_pos_ms,end_pos_ms,seq,tz_off_min,track_dur_ms FROM listen_segments'
        + ' WHERE start_ms<? AND start_ms>? AND end_ms>? AND dur_ms>0 ORDER BY start_ms').all(to, from - 86400000, from)
        .map(r => ({ i: r.song_id, t: r.title, a: r.artist, al: r.album, aa: r.album_artist, s: Number(r.start_ms), d: Number(r.dur_ms), f: r.fg, q: r.qualified, sid: r.session_id, pid: r.play_id,
          p0: Number(r.start_pos_ms || 0), p1: Number(r.end_pos_ms || 0), n: r.seq, tz: r.tz_off_min, l: Number(r.track_dur_ms || 0) }));
    },
    seen(before) { return d.prepare(SEEN_SQL).all(before).map(r => { const v = Object.values(r); return { i: v[0], a: v[1], al: v[2], aa: v[3], t: v[4] }; }); },
    days() { return d.prepare(DAYS_SQL).all().map(r => Number(r.dn)); },
    importRows(rows) {
      const added = [];
      tx(() => {
        for (const r of rows || []) {
          if (!r) continue;
          const s = +r.s || 0, dur = +r.d || 0, sid = String(r.sid || ''), pid = String(r.pid || ''), song = String(r.i || '');
          if (s <= 0 || dur <= 0 || !sid || !pid || !song) continue;
          const res = d.prepare('INSERT OR IGNORE INTO listen_segments(session_id,play_id,seq,song_id,title,artist,album,album_artist,start_ms,end_ms,dur_ms,fg,qualified,start_pos_ms,end_pos_ms,track_dur_ms,tz_off_min,open) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0)')
            .run(sid, pid, r.n | 0, song, r.t || '', r.a || '', r.al || '', r.aa || '', s, s + dur, dur, r.f | 0, r.q | 0, +r.p0 || 0, +r.p1 || 0, +r.dur || 0, r.tz | 0);
          if (!(res.changes > 0)) continue;
          d.prepare('INSERT OR IGNORE INTO listen_sessions(id,start_ms,end_ms) VALUES(?,?,?)').run(sid, s, s + dur);
          d.prepare('UPDATE listen_sessions SET start_ms=MIN(start_ms,?), end_ms=MAX(end_ms,?) WHERE id=?').run(s, s + dur, sid);
          added.push({ i: song, s, q: r.q | 0 });
        }
      });
      return added;
    },
    /** from / to (ms, start in [from, to)) and ids (only those songs) are optional; nothing given = the whole history. */
    clear(from, to, ids) {
      return tx(() => {
        let w = ''; const a = [];
        if (from != null) { w += ' AND start_ms>=?'; a.push(from); }
        if (to != null) { w += ' AND start_ms<?'; a.push(to); }
        let n = 0;
        if (!ids) n += Number(d.prepare('DELETE FROM listen_segments' + (w ? ' WHERE ' + w.slice(5) : '')).run(...a).changes);
        else for (let i = 0; i < ids.length; i += 400) { const part = ids.slice(i, i + 400); n += Number(d.prepare('DELETE FROM listen_segments WHERE song_id IN (' + part.map(() => '?').join(',') + ')' + w).run(...part.map(String), ...a).changes); }
        d.exec('DELETE FROM listen_sessions WHERE id NOT IN (SELECT DISTINCT session_id FROM listen_segments)');
        if (from == null && to == null && !ids) d.exec('DELETE FROM listen_events');
        return n;
      });
    },
    close() { try { d.close(); } catch { } },
  };
  return api;
}
module.exports = { open, VERSION, SEEN_SQL, DAYS_SQL, V2_SQL };
