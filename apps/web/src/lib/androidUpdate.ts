/** ¿La versión `have` es anterior a `latest`? Compara «1.0.12» número a número. */
export function isOlder(have: string, latest: string): boolean {
  const a = have.split('.').map((n) => parseInt(n, 10));
  const b = latest.split('.').map((n) => parseInt(n, 10));
  if (a.some(Number.isNaN) || b.some(Number.isNaN)) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

const KEY = 'ec_apk_later';
const WAIT_MS = 24 * 3_600_000;

/** «Más tarde»: no se vuelve a preguntar por esa versión hasta pasado un día (una versión aún más nueva sí avisa de inmediato). */
export function snoozed(latest: string, now = Date.now()): boolean {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { latest?: string; at?: number } | null;
    return !!v && v.latest === latest && typeof v.at === 'number' && now - v.at < WAIT_MS;
  } catch { return false; }
}
export function snooze(latest: string, now = Date.now()): void {
  try { localStorage.setItem(KEY, JSON.stringify({ latest, at: now })); } catch { /* sin almacenamiento */ }
}
