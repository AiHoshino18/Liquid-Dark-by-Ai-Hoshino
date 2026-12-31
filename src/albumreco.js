/* v405h: "Recommended Albums" on Home: a list of whole albums picked for you each day, made only from your own library (no network).
   An album scores higher when its artist and genre are ones you play and heart, when it holds favourites, and when you have not just played it
   (albums played in the last 7 days are pushed back, never-played albums get a small push). A daily random part keeps the row changing every day,
   and no artist gets more than 2 albums in the first 12 cards. With no listening history yet it is simply a different shuffle of your albums each day. */
export function recommendAlbums({ albums = [], tracksOf = () => [], stats = {}, isFav = () => false, artistsOf = t => [t.trackArtist || ''], now = Date.now(), rng = Math.random, limit = 30 } = {}) {
  const day = 864e5, artAff = new Map(), genAff = new Map(), info = new Map();
  const bump = (m, k, n) => { if (k) m.set(k, (m.get(k) || 0) + n); };
  for (const al of albums) {
    let plays = 0, last = 0, fav = 0; const ts = tracksOf(al.id) || [];
    for (const t of ts) {
      const st = stats[t.id], f = isFav(t.id) ? 1 : 0; fav += f;
      const w = (st ? st.plays || 0 : 0) + 3 * f;
      if (st) { plays += st.plays || 0; last = Math.max(last, st.last || 0); }
      if (w) { for (const a of artistsOf(t)) bump(artAff, String(a).toLowerCase(), w); bump(genAff, String(al.genre || '').toLowerCase(), w); }
    }
    bump(artAff, String(al.artist || '').toLowerCase(), 0);
    info.set(al.id, { n: ts.length, plays, last, fav });
  }
  const maxA = Math.max(1, ...artAff.values()), maxG = Math.max(1, ...genAff.values()), any = [...artAff.values()].some(v => v > 0);
  const scored = [];
  for (const al of albums) {
    const i = info.get(al.id); if (!i || !i.n) continue;
    const a = (artAff.get(String(al.artist || '').toLowerCase()) || 0) / maxA, g = (genAff.get(String(al.genre || '').toLowerCase()) || 0) / maxG;
    let s = any ? 2 * Math.sqrt(a) + Math.sqrt(g) + Math.min(1, i.fav / Math.max(1, i.n) * 2) * 0.6 : 0;
    if (i.last && now - i.last < 7 * day) s -= 1.6; else if (!i.plays) s += 0.3;
    scored.push([al, s + rng() * (any ? 1.1 : 1)]);
  }
  scored.sort((x, y) => y[1] - x[1]);
  const out = [], per = new Map(), later = [];
  for (const [al] of scored) { const k = String(al.artist || '').toLowerCase(), n = per.get(k) || 0; if (out.length < 12 && n >= 2) { later.push(al); continue; } per.set(k, n + 1); out.push(al); }
  return out.concat(later).slice(0, limit);
}
