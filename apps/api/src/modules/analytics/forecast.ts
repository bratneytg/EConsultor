import { categoryById, type ForecastLine, type ForecastUpcoming, type Recurring, type Transaction } from '@econsultor/shared';
import { addDays, daysInMonth, monthOf, shiftMonth } from '../../lib/dates.js';

/**
 * Previsión de cierre del mes en curso, desglosada por categoría:
 * - Lo programado (gastos e ingresos periódicos que aún no han llegado este mes) cuenta por su importe y fecha.
 * - Los gastos fijos que el mes pasado sí llegaron y este no se esperan por el mismo importe (y también la nómina).
 * - El gasto variable se proyecta a tu ritmo de este mes; los primeros días se mezcla con el ritmo de los tres meses
 *   anteriores, para que un día raro al principio no dispare la previsión.
 * Los movimientos creados por un gasto periódico no cuentan para el ritmo (si no, se contarían dos veces).
 */

const HISTORY_MONTHS = 3;
/** A partir de estos días el ritmo de este mes pesa del todo. */
const FULL_WEIGHT_DAY = 15;

const chargeDate = (month: string, day: number): string => `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, '0')}`;

export interface ForecastDetail {
  lines: ForecastLine[];
  upcoming: ForecastUpcoming[];
  expenseRemainingMinor: number;
  incomeRemainingMinor: number;
}

export function forecastDetail(all: Transaction[], recurring: Recurring[] | undefined, month: string, today: string): ForecastDetail {
  const dim = daysInMonth(month);
  const daysElapsed = Number(today.slice(8, 10));
  const daysLeft = Math.max(0, dim - daysElapsed);
  const prev = shiftMonth(month, -1);
  const histMonths = Array.from({ length: HISTORY_MONTHS }, (_, i) => shiftMonth(month, -(i + 1)));

  const spent = new Map<string, number>();
  const paceSpent = new Map<string, number>();
  const prevSum = new Map<string, number>();
  const prevLastDay = new Map<string, number>();
  const hist = new Map<string, number>();
  const histActive = new Set<string>();
  const types = new Map<string, Transaction['type']>();
  const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

  for (const t of all) {
    const m = monthOf(t.date);
    if (m === month) {
      add(spent, t.categoryId, t.amountMinor);
      types.set(t.categoryId, t.type);
      if (t.type === 'expense' && !t.recurringId) add(paceSpent, t.categoryId, t.amountMinor);
    }
    if (m === prev) {
      add(prevSum, t.categoryId, t.amountMinor);
      types.set(t.categoryId, t.type);
      prevLastDay.set(t.categoryId, Math.max(prevLastDay.get(t.categoryId) ?? 0, Number(t.date.slice(8, 10))));
    }
    if (histMonths.includes(m)) {
      histActive.add(m);
      if (t.type === 'expense' && !t.recurringId) add(hist, t.categoryId, t.amountMinor);
    }
  }
  const histDays = [...histActive].reduce((n, m) => n + daysInMonth(m), 0);

  // Lo programado que aún no ha llegado este mes.
  const upcoming: ForecastUpcoming[] = [];
  const scheduled = new Map<string, number>();
  if (daysLeft > 0) {
    for (const r of recurring ?? []) {
      if (!r.active || r.startMonth > month || (r.endMonth && r.endMonth < month)) continue;
      if (r.lastGenerated && r.lastGenerated >= month) continue;
      const date = chargeDate(month, r.day);
      if (date <= today) continue;
      add(scheduled, r.categoryId, r.amountMinor);
      types.set(r.categoryId, r.type);
      upcoming.push({ date, name: r.name, categoryId: r.categoryId, type: r.type, amountMinor: r.amountMinor, source: 'recurring' });
    }
  }

  const lines: ForecastLine[] = [];
  const ids = new Set([...spent.keys(), ...prevSum.keys(), ...scheduled.keys(), ...hist.keys()]);
  for (const id of ids) {
    const type = types.get(id) ?? categoryById(id)?.type ?? 'expense';
    const s = spent.get(id) ?? 0;
    const sched = scheduled.get(id) ?? 0;
    const fixed = !!categoryById(id)?.fixed;
    let remaining = 0;
    let basis: ForecastLine['basis'] = 'done';

    // Fijos (y la nómina) que el mes pasado llegaron y este aún no, si no hay nada programado que los cubra.
    const lastMonthGap = (): number => {
      const gap = Math.max(0, (prevSum.get(id) ?? 0) - s);
      if (gap > 0 && daysLeft > 0) {
        const est = chargeDate(month, prevLastDay.get(id) ?? dim);
        const date = est > today ? est : addDays(today, 1) <= `${month}-${String(dim).padStart(2, '0')}` ? addDays(today, 1) : today;
        upcoming.push({ date, name: '', categoryId: id, type, amountMinor: gap, source: 'last_month' });
      }
      return gap;
    };

    if (type === 'income') {
      if (sched > 0) { remaining = sched; basis = 'scheduled'; }
      else if (id === 'salary') { remaining = lastMonthGap(); basis = remaining > 0 ? 'last_month' : 'done'; }
    } else {
      if (sched > 0) { remaining = sched; basis = 'scheduled'; }
      else if (fixed) { remaining = lastMonthGap(); basis = remaining > 0 ? 'last_month' : 'done'; }
      if (!fixed && daysLeft > 0 && daysElapsed > 0) {
        const cur = (paceSpent.get(id) ?? 0) / daysElapsed;
        const h = histDays > 0 ? (hist.get(id) ?? 0) / histDays : 0;
        const w = histDays > 0 ? Math.min(1, daysElapsed / FULL_WEIGHT_DAY) : 1;
        const pace = Math.round((w * cur + (1 - w) * h) * daysLeft);
        if (pace > 0) { remaining += pace; if (basis === 'done') basis = w < 1 ? 'history' : 'pace'; }
      }
    }
    if (s === 0 && remaining === 0) continue;
    lines.push({ type, categoryId: id, spentMinor: s, remainingMinor: remaining, basis });
  }

  lines.sort((a, b) => (a.type === b.type ? b.spentMinor + b.remainingMinor - (a.spentMinor + a.remainingMinor) : a.type === 'income' ? -1 : 1));
  upcoming.sort((a, b) => a.date.localeCompare(b.date) || b.amountMinor - a.amountMinor);
  const total = (type: 'income' | 'expense') => lines.filter((l) => l.type === type).reduce((n, l) => n + l.remainingMinor, 0);
  return { lines, upcoming, expenseRemainingMinor: total('expense'), incomeRemainingMinor: total('income') };
}
