import { describe, expect, it } from 'vitest';
import type { Recurring, Transaction } from '@econsultor/shared';
import { buildOverview } from '../src/modules/analytics/analytics.js';
import { forecastDetail } from '../src/modules/analytics/forecast.js';

let n = 0;
const tx = (date: string, categoryId: string, amountMinor: number, type: 'income' | 'expense' = 'expense', extra: Partial<Transaction> = {}): Transaction => ({
  id: `t${++n}`, type, amountMinor, currency: 'EUR', categoryId, note: '', date, createdAt: date, updatedAt: date, ...extra,
});
const rec = (p: Partial<Recurring>): Recurring => ({
  id: `r${++n}`, type: 'expense', amountMinor: 1000, categoryId: 'subscriptions', name: 'Algo', day: 1, startMonth: '2026-01', active: true, createdAt: '2026-01-01', ...p,
});

const TODAY = '2026-12-18';
const base: Transaction[] = [
  // Mes pasado: alquiler el 1, nómina el 28, súper repartido.
  tx('2026-11-01', 'housing', 70000), tx('2026-11-28', 'salary', 200000, 'income'),
  tx('2026-11-05', 'groceries', 15000), tx('2026-11-20', 'groceries', 15000),
  // Este mes: alquiler ya pagado, súper 18 días a 1.000 €/día.
  tx('2026-12-01', 'housing', 70000),
  ...Array.from({ length: 18 }, (_, i) => tx(`2026-12-${String(i + 1).padStart(2, '0')}`, 'groceries', 1000)),
];

describe('previsión de fin de mes detallada', () => {
  it('espera la nómina del mes pasado, proyecta el variable y no repite el fijo ya pagado', () => {
    const d = forecastDetail(base, [], '2026-12', TODAY);
    const line = (id: string) => d.lines.find((l) => l.categoryId === id)!;
    expect(line('salary')).toMatchObject({ type: 'income', spentMinor: 0, remainingMinor: 200000, basis: 'last_month' });
    expect(line('housing')).toMatchObject({ spentMinor: 70000, remainingMinor: 0, basis: 'done' });
    // Día 18 de 31: el ritmo de este mes ya pesa del todo → 13 días × 10 €.
    expect(line('groceries')).toMatchObject({ spentMinor: 18000, remainingMinor: 13000, basis: 'pace' });
    expect(d.upcoming).toEqual([expect.objectContaining({ date: '2026-12-28', categoryId: 'salary', source: 'last_month', amountMinor: 200000 })]);
    expect(d.lines[0]!.type).toBe('income');
  });

  it('lo programado manda: suma su importe con fecha y no proyecta dos veces lo ya generado', () => {
    const recurring = [
      rec({ name: 'Netflix', categoryId: 'subscriptions', amountMinor: 1299, day: 22 }),
      rec({ name: 'Nómina', type: 'income', categoryId: 'salary', amountMinor: 210000, day: 28 }),
      rec({ name: 'Bono transporte', categoryId: 'transport', amountMinor: 4900, day: 2, lastGenerated: '2026-12' }),
      rec({ name: 'Ya terminó', amountMinor: 5000, day: 25, endMonth: '2026-11' }),
    ];
    const txs = [...base, tx('2026-12-02', 'transport', 4900, 'expense', { recurringId: 'x' })];
    const d = forecastDetail(txs, recurring, '2026-12', TODAY);
    expect(d.upcoming.map((u) => [u.date, u.name])).toEqual([['2026-12-22', 'Netflix'], ['2026-12-28', 'Nómina']]);
    expect(d.lines.find((l) => l.categoryId === 'salary')).toMatchObject({ remainingMinor: 210000, basis: 'scheduled' });
    // El bono ya se cobró y era de un periódico: no se extrapola como gasto diario.
    expect(d.lines.find((l) => l.categoryId === 'transport')).toMatchObject({ spentMinor: 4900, remainingMinor: 0 });
  });

  it('a principio de mes mezcla el ritmo con los meses anteriores', () => {
    const txs = [tx('2026-11-10', 'restaurants', 30000), tx('2026-12-01', 'restaurants', 10000)];
    const d = forecastDetail(txs, [], '2026-12', '2026-12-02');
    const l = d.lines.find((x) => x.categoryId === 'restaurants')!;
    expect(l.basis).toBe('history');
    // Solo a ritmo de este mes serían 29 × 50 € = 1.450 €; la historia lo modera mucho.
    expect(l.remainingMinor).toBeLessThan(145000);
    expect(l.remainingMinor).toBeGreaterThan(29 * 1000);
  });

  it('el cierre previsto de la portada es la suma del desglose', () => {
    const o = buildOverview(base, { month: '2026-12', today: TODAY, currency: 'EUR' });
    const exp = o.forecast.lines.filter((l) => l.type === 'expense').reduce((s, l) => s + l.spentMinor + l.remainingMinor, 0);
    const inc = o.forecast.lines.filter((l) => l.type === 'income').reduce((s, l) => s + l.spentMinor + l.remainingMinor, 0);
    expect(o.forecast.projectedExpenseMinor).toBe(exp);
    expect(o.forecast.projectedIncomeMinor).toBe(inc);
    expect(o.forecast.projectedNetMinor).toBe(inc - exp);
    const past = buildOverview(base, { month: '2026-11', today: TODAY, currency: 'EUR' });
    expect(past.forecast.lines).toEqual([]);
    expect(past.forecast.upcoming).toEqual([]);
  });
});
