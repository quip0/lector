export const CPS = 15;       // letters read a second, for parts with no audio to measure

// Which sentence is being spoken at time t, given when each one starts.
export function sentenceAt(starts, t) { let k = 0; while (k + 1 < starts.length && starts[k + 1] <= t + .02) k++; return k; }

// Seconds of listening left from a place, measured where there is audio.
export function left(passages, made, { i, t }, wanted = () => true, end = passages.length) {
  let sum = -t;
  for (let n = i; n < end; n++) if (n === i && t || wanted(n)) sum += made[n]?.d ?? passages[n].s.join(' ').length / CPS + passages[n].pause;
  return Math.max(0, sum);
}

export function hours(s) {
  const m = Math.round(s / 60);
  if (s < 45) return 'under a minute';
  if (m < 60) return `${Math.max(1, m)} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}
