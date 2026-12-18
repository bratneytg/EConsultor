import type { ForecastBasis, Overview } from '@econsultor/shared';
import { Link } from 'react-router-dom';
import { categoryLabel } from '../lib/categories';
import { dayShort, money } from '../lib/format';
import { t, tk } from '../lib/i18n';
import { CatTile } from './ui';

const BASIS: Record<ForecastBasis, string> = {
  scheduled: tk('Programado'),
  last_month: tk('Como el mes pasado'),
  pace: tk('A tu ritmo'),
  history: tk('Tu ritmo y meses anteriores'),
  done: tk('Nada más previsto'),
};

/** Desglose de la previsión de fin de mes: totales, tabla por categoría y próximos cargos. */
export function ForecastDetail({ o }: { o: Overview }) {
  const f = o.forecast;
  const cur = o.currency;
  const left = f.daysInMonth - f.daysElapsed;
  const income = f.lines.filter((l) => l.type === 'income');
  const expense = f.lines.filter((l) => l.type === 'expense');
  const sumLeft = (ls: typeof f.lines) => ls.reduce((n, l) => n + l.remainingMinor, 0);
  const row = (l: (typeof f.lines)[number]) => (
    <tr key={`${l.type}-${l.categoryId}`}>
      <td><span className="fc-cat"><CatTile id={l.categoryId} />{categoryLabel(l.categoryId)}</span></td>
      <td>{money(l.spentMinor, cur, 0)}</td>
      <td className={l.remainingMinor > 0 ? 'fc-left' : 'muted'}>{l.remainingMinor > 0 ? `+${money(l.remainingMinor, cur, 0)}` : '—'}</td>
      <td><b>{money(l.spentMinor + l.remainingMinor, cur, 0)}</b></td>
      <td className="fc-basis">{t(BASIS[l.basis])}</td>
    </tr>
  );
  const recurringScheduled = f.upcoming.some((u) => u.source === 'recurring');

  return (
    <div className="fc">
      <div className="fc-kpis">
        <div><span className="key"><i style={{ background: 'var(--income)' }} />{t('Ingresos previstos')}</span><b className="num">{money(f.projectedIncomeMinor, cur, 0)}</b><small className="muted">{t('falta {x}', { x: money(sumLeft(income), cur, 0) })}</small></div>
        <div><span className="key"><i style={{ background: 'var(--expense)' }} />{t('Gastos previstos')}</span><b className="num">{money(f.projectedExpenseMinor, cur, 0)}</b><small className="muted">{t('falta {x}', { x: money(sumLeft(expense), cur, 0) })}</small></div>
        <div><span className="key">{t('Cierre previsto')}</span><b className="num" style={{ color: f.projectedNetMinor < 0 ? 'var(--serious)' : undefined }}>{money(f.projectedNetMinor, cur, 0)}</b><small className="muted">{t('quedan {n} días', { n: left })}</small></div>
      </div>

      <div className="fc-scroll">
        <table className="data-table num fc-table">
          <thead><tr><th>{t('Categoría')}</th><th>{t('Llevas')}</th><th>{t('Falta')}</th><th>{t('Total previsto')}</th><th>{t('Cómo se calcula')}</th></tr></thead>
          {income.length > 0 && <tbody><tr className="fc-group"><td colSpan={5}>{t('Ingresos')}</td></tr>{income.map(row)}</tbody>}
          {expense.length > 0 && <tbody><tr className="fc-group"><td colSpan={5}>{t('Gastos')}</td></tr>{expense.map(row)}</tbody>}
        </table>
      </div>

      <h3 className="fc-h">{t('Próximos cargos y cobros')}</h3>
      {f.upcoming.length === 0 ? <p className="muted">{t('No hay nada programado ni pendiente hasta fin de mes.')}</p> : (
        <ul className="fc-upcoming">
          {f.upcoming.map((u, i) => (
            <li key={i}>
              <span className="fc-date num">{dayShort(u.date)}</span>
              <CatTile id={u.categoryId} />
              <span className="fc-name">{u.name || categoryLabel(u.categoryId)}<small className="muted">{u.source === 'recurring' ? t('Programado') : t('Estimado: llegó el mes pasado')}</small></span>
              <b className="num" style={{ color: u.type === 'income' ? 'var(--income)' : undefined }}>{u.type === 'income' ? '+' : '−'}{money(u.amountMinor, cur, 0)}</b>
            </li>
          ))}
        </ul>
      )}
      <p className="muted fc-note">
        {t('El gasto variable se proyecta a tu ritmo de este mes (al principio, mezclado con tus meses anteriores). Es una estimación, no un compromiso.')}
        {!recurringScheduled && <> <Link to="/ajustes">{t('Añade tus pagos fijos como gastos periódicos (en Ajustes) para que se anoten solos y la previsión sea más fiable.')}</Link></>}
      </p>
    </div>
  );
}
