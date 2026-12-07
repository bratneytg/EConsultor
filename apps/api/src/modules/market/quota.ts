/** Tope diario de estudios por cuenta (cada uno gasta búsquedas web y por tanto dinero). En memoria, como el de Ian. */
const used = new Map<string, { day: string; n: number }>();

export const remaining = (userId: string, day: string, limit: number): number => {
  const u = used.get(userId);
  return Math.max(0, limit - (u && u.day === day ? u.n : 0));
};

export function take(userId: string, day: string, limit: number): boolean {
  if (remaining(userId, day, limit) <= 0) return false;
  const u = used.get(userId);
  used.set(userId, { day, n: (u && u.day === day ? u.n : 0) + 1 });
  return true;
}

export function give(userId: string, day: string): void {
  const u = used.get(userId);
  if (u && u.day === day && u.n > 0) u.n -= 1;
}

export const _reset = (): void => used.clear();
