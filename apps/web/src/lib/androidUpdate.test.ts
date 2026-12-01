import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOlder, snooze, snoozed } from './androidUpdate';

describe('versión de la app de Android', () => {
  it('compara número a número, no como texto', () => {
    expect(isOlder('1.0.9', '1.0.10')).toBe(true);
    expect(isOlder('1.0.10', '1.0.9')).toBe(false);
    expect(isOlder('1.0.12', '1.0.12')).toBe(false);
    expect(isOlder('1.0.0', '1.0.1')).toBe(true);
    expect(isOlder('1.1', '1.0.5')).toBe(false);
    expect(isOlder('web', '1.0.5')).toBe(false);
  });
  describe('«más tarde»', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    afterEach(() => store.clear());
    it('calla un día esa versión, pero avisa al instante de una más nueva', () => {
      const t0 = Date.parse('2026-12-01T10:00:00Z');
      expect(snoozed('1.0.20', t0)).toBe(false);
      snooze('1.0.20', t0);
      expect(snoozed('1.0.20', t0 + 3_600_000)).toBe(true);
      expect(snoozed('1.0.21', t0 + 3_600_000)).toBe(false);
      expect(snoozed('1.0.20', t0 + 25 * 3_600_000)).toBe(false);
    });
  });
});
