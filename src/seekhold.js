// v321 (owner: "the knob on the playing line goes crazy when I tap or drag it"): after a seek the Android MediaController can still send a few
// reports of the OLD place (a position update the service sent before it handled the seek), even after a report that was already at the new place.
// Before, the first report near the target ended the hold, so a stale one right after it pulled the knob back, then forward again.
// Now every report far from where the song should be (target + time since the seek) is dropped for 1.5 s, and for up to 4 s while none has
// arrived near the target. Pure function so it can be tested in Node.
export const HOLD_MIN_MS = 1500, HOLD_MAX_MS = 4000, HOLD_NEAR_S = 2;
export const makeHold = (to, now) => ({ to, at: now, near: false });
/** -> { keep: boolean (use this report), hold: the hold to keep (null = finished) } */
export function seekFilter(hold, pos, now, playing = true) {
  if (!hold) return { keep: true, hold: null };
  const age = now - hold.at, expect = hold.to + (playing ? Math.max(0, age) / 1000 : 0);
  const near = Math.abs(pos - expect) <= HOLD_NEAR_S || Math.abs(pos - hold.to) <= HOLD_NEAR_S;
  if (age >= HOLD_MAX_MS || (hold.near && age >= HOLD_MIN_MS)) return { keep: true, hold: null };   // the window is over: every report counts again
  if (!near) return { keep: false, hold };   // a stale report of the old place: dropped, the knob stays where you put it
  return { keep: true, hold: age >= HOLD_MIN_MS ? null : { ...hold, near: true } };
}
