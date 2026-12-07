import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MARKET_MAX_CHARS, type MarketCompany, type MarketDirection, type MarketHorizon, type MarketJob, type MarketLevel, type MarketStance, type MarketStudy } from '@econsultor/shared';
import { Icon } from '../components/Icon';
import { PremiumNudge } from '../components/Premium';
import { api } from '../lib/api';
import { useUser } from '../lib/auth';
import { locale, t, tk } from '../lib/i18n';
import { useMarketStatus } from '../lib/queries';

const EXAMPLES = [
  tk('Nvidia'),
  tk('Votación de la ONU sobre inteligencia artificial'),
  tk('Resultados trimestrales de los grandes bancos europeos'),
  tk('Aranceles entre Estados Unidos y China'),
];

const DIRECTION: Record<MarketDirection, { label: string; icon: 'trend' | 'trenddown' | 'pulse' | 'right'; tone: string }> = {
  up: { label: tk('Al alza'), icon: 'trend', tone: 'var(--good-text)' },
  down: { label: tk('A la baja'), icon: 'trenddown', tone: 'var(--serious)' },
  mixed: { label: tk('Mixto'), icon: 'pulse', tone: 'var(--warn)' },
  neutral: { label: tk('Sin cambios claros'), icon: 'right', tone: 'var(--ink-3)' },
};
const MAGNITUDE: Record<MarketLevel, string> = { low: tk('Impacto pequeño'), medium: tk('Impacto medio'), high: tk('Impacto grande') };
const CONFIDENCE: Record<MarketLevel, string> = { low: tk('Confianza baja'), medium: tk('Confianza media'), high: tk('Confianza alta') };
const HORIZON: Record<MarketHorizon, string> = { days: tk('En días'), weeks: tk('En semanas'), months: tk('En meses'), long: tk('A largo plazo') };
const STANCE: Record<MarketStance, string> = {
  wait: tk('Esperar al suceso'),
  watch_up: tk('Vigilar al alza'),
  hold: tk('Sin cambios'),
  watch_down: tk('Vigilar a la baja'),
  avoid: tk('Mejor no entrar de momento'),
};
const KIND: Record<string, string> = { event: tk('Suceso'), news: tk('Noticia'), regulation: tk('Regulación'), earnings: tk('Resultados'), macro: tk('Economía general'), other: tk('Otro') };

const ISSUES: Record<string, string> = {
  no_key: tk('El estudio de mercado no está disponible ahora mismo. Inténtalo más tarde.'),
  key: tk('El estudio de mercado no está disponible ahora mismo. Inténtalo más tarde.'),
  model: tk('El estudio de mercado no está disponible ahora mismo. Inténtalo más tarde.'),
  limit: tk('La IA ha llegado a su límite ahora mismo. Inténtalo dentro de un rato.'),
  format: tk('No he conseguido ordenar la respuesta de la IA. Inténtalo de nuevo, quizá con una consulta más concreta.'),
};

export function Disclaimer() {
  return (
    <div className="ai-consent market-disclaimer" role="note">
      <b><Icon name="warn" size={16} /> {t('Solo información, no es asesoramiento financiero')}</b>
      <p>{t('Este estudio lo escribe una IA a partir de noticias públicas y puede equivocarse o estar desfasado. Las estimaciones son orientativas, no conoce tu situación ni tu cartera, y invertir implica riesgo de perder dinero. Contrasta las fuentes y, si vas a decidir algo, consulta a un profesional autorizado.')}</p>
    </div>
  );
}

function CompanyCard({ c }: { c: MarketCompany }) {
  const d = DIRECTION[c.direction];
  return (
    <article className="card market-company" aria-label={c.name}>
      <header className="market-company-head">
        <div>
          <h3>{c.name}{c.ticker && <span className="market-ticker"> {c.ticker}</span>}</h3>
          <p className="market-dir" style={{ color: d.tone }}><Icon name={d.icon} size={16} /> {t(d.label)}{c.impactRange ? ` · ${c.impactRange}` : ''}</p>
        </div>
        <span className="badge">{t(STANCE[c.stance])}</span>
      </header>
      <div className="market-tags">
        <span className="badge">{t(MAGNITUDE[c.magnitude])}</span>
        <span className="badge">{t(HORIZON[c.horizon])}{c.horizonText ? ` · ${c.horizonText}` : ''}</span>
        <span className="badge">{t(CONFIDENCE[c.confidence])}</span>
      </div>
      {c.rationale && <p className="market-why">{c.rationale}</p>}
      {(c.bullish.length > 0 || c.bearish.length > 0) && (
        <div className="market-cols">
          {c.bullish.length > 0 && <div><h4 style={{ color: 'var(--good-text)' }}>{t('Puede impulsarla')}</h4><ul>{c.bullish.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          {c.bearish.length > 0 && <div><h4 style={{ color: 'var(--serious)' }}>{t('Puede lastrarla')}</h4><ul>{c.bearish.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        </div>
      )}
    </article>
  );
}

function Study({ s }: { s: MarketStudy }) {
  const when = new Date(s.generatedAt).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <>
      <section className="card" aria-labelledby="mk-sum">
        <div className="card-head"><div><h2 id="mk-sum">{t('Resumen')}</h2><p>{s.query} · {when}</p></div></div>
        <p className="market-why">{s.summary}</p>
        {!s.webUsed && <p className="error" role="status" style={{ marginTop: 10 }}>{t('No he podido consultar noticias recientes: este estudio se basa solo en lo que la IA ya sabía y puede estar desfasado.')}</p>}
      </section>

      {s.catalysts.length > 0 && (
        <section className="card" aria-labelledby="mk-cat">
          <div className="card-head"><div><h2 id="mk-cat">{t('Qué puede mover el mercado')}</h2><p>{t('Sucesos y noticias que importan, con su fecha si se conoce.')}</p></div></div>
          <ul className="market-cats">
            {s.catalysts.map((c, i) => (
              <li key={i}>
                <div className="market-cat-top"><b>{c.title}</b><span className="badge">{t(KIND[c.kind] ?? KIND.other!)}</span>{c.when && <span className="muted">{c.when}</span>}</div>
                {c.note && <p className="sub">{c.note}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {s.companies.length > 0 && <h2 className="market-h">{t('Empresas que pueden verse afectadas')}</h2>}
      {s.companies.map((c, i) => <CompanyCard key={`${c.name}-${i}`} c={c} />)}

      {s.caveats.length > 0 && (
        <section className="card" aria-labelledby="mk-cav">
          <div className="card-head"><div><h2 id="mk-cav">{t('Incertidumbres')}</h2></div></div>
          <ul className="market-list">{s.caveats.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </section>
      )}

      {s.sources.length > 0 && (
        <section className="card" aria-labelledby="mk-src">
          <div className="card-head"><div><h2 id="mk-src">{t('Fuentes')}</h2><p>{t('Compruébalas tú: la IA puede resumir mal.')}</p></div></div>
          <ul className="market-list">{s.sources.map((x) => <li key={x.url}><a href={x.url} target="_blank" rel="noopener noreferrer nofollow">{x.title}</a></li>)}</ul>
        </section>
      )}
    </>
  );
}

export function Market() {
  const user = useUser();
  const nav = useNavigate();
  const qc = useQueryClient();
  const premium = user.plan === 'premium';
  const { data: status } = useMarketStatus();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [study, setStudy] = useState<MarketStudy | null>(null);
  const [err, setErr] = useState('');
  const [left, setLeft] = useState<number | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const finish = (j: MarketJob) => {
    if (!alive.current) return;
    if (j.status === 'done') { setStudy(j.study); setLeft(j.remaining); }
    else if (j.status === 'error') { setErr(t(ISSUES[j.issue] ?? 'La IA no ha podido hacer el estudio ahora. Inténtalo de nuevo en un momento.')); setLeft(j.remaining); }
    setBusy(false);
    void qc.invalidateQueries({ queryKey: ['market'] });
  };

  const run = async (query: string) => {
    const text = query.trim().slice(0, MARKET_MAX_CHARS);
    if (text.length < 2 || busy) return;
    setBusy(true); setErr(''); setStudy(null);
    try {
      let job = await api<MarketJob>('/market/study', { method: 'POST', json: { query: text } });
      // El estudio corre en el servidor: se pregunta cada pocos segundos (hasta ~4 minutos).
      for (let i = 0; i < 80 && job.status === 'running' && alive.current; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        job = await api<MarketJob>(`/market/study/${job.id}`);
      }
      if (job.status === 'running') { if (alive.current) { setErr(t('El estudio está tardando más de lo normal. Vuelve a lanzarlo en un momento.')); setBusy(false); } return; }
      finish(job);
    } catch (e) {
      if (!alive.current) return;
      setErr((e as Error).message || t('La IA no ha podido hacer el estudio ahora. Inténtalo de nuevo en un momento.'));
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ['market'] });
    }
  };

  const remaining = left ?? status?.remaining ?? null;
  const noneLeft = remaining !== null && remaining <= 0;

  const head = (
    <header className="page-head subpage-head">
      <button className="icon-btn" aria-label={t('Volver')} onClick={() => (window.history.length > 1 ? nav(-1) : nav('/consejos'))}><Icon name="left" size={20} /></button>
      <div className="ian-title">
        <h1>{t('Mercado')}</h1>
        <p className="muted">{t('Estudio informativo con noticias recientes')}</p>
      </div>
    </header>
  );

  if (!premium) {
    return (
      <div className="ian-page">
        {head}
        <section className="card ian-intro">
          <Icon name="trend" size={34} />
          <div>
            <h2>{t('El estudio de mercado es parte de Premium')}</h2>
            <p className="sub">{t('Escribe una empresa, un sector o un suceso (por ejemplo, una votación de la ONU sobre IA) y la IA repasa las noticias recientes, qué empresas pueden subir o bajar, cuánto, en cuánto tiempo y con qué confianza.')}</p>
          </div>
        </section>
        <PremiumNudge variant="panel" title={t('Estudia el mercado con Premium')} text={t('Incluye también a Ian y los consejos escritos por IA.')} />
        <Disclaimer />
      </div>
    );
  }

  if (status && !status.available) {
    return (
      <div className="ian-page">
        {head}
        <div className="ai-consent" role="status">
          <b><Icon name="warn" size={16} /> {t('El estudio de mercado no está disponible')}</b>
          <p>{t('La IA no está activada en tu servidor: falta la clave de Anthropic. En el servidor ejecuta «bash scripts/servidor.sh ia» y pega la clave cuando te la pida.')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="ian-page market-page">
      {head}
      <Disclaimer />

      <form className="card market-form" onSubmit={(e) => { e.preventDefault(); void run(q); }}>
        <div className="field" style={{ marginBottom: 10 }}>
          <label htmlFor="mk-q">{t('¿Qué quieres estudiar?')}</label>
          <input id="mk-q" className="input" value={q} maxLength={MARKET_MAX_CHARS} disabled={busy || noneLeft} onChange={(e) => setQ(e.target.value)}
            placeholder={noneLeft ? t('Has llegado al límite de estudios de hoy.') : t('Una empresa, un sector o un suceso con fecha')} />
        </div>
        <div className="ian-suggestions">
          {EXAMPLES.map((x) => <button key={x} type="button" className="chip-btn" disabled={busy || noneLeft} onClick={() => setQ(t(x))}>{t(x)}</button>)}
        </div>
        <button className="btn btn-primary" type="submit" disabled={busy || noneLeft || q.trim().length < 2} style={{ marginTop: 12 }}>
          <Icon name="trend" size={18} /> {busy ? t('Estudiando…') : t('Hacer el estudio')}
        </button>
        {busy && <p className="sub" role="status" style={{ marginTop: 10 }}>{t('Buscando noticias y analizando. Puede tardar uno o dos minutos; puedes esperar aquí.')}</p>}
      </form>

      {err && <p className="error" role="alert">{err}</p>}
      {study && <Study s={study} />}

      <p className="ian-fine">
        {t('La IA (Claude, de Anthropic) busca en internet con lo que escribes aquí; no se envía ninguno de tus movimientos ni datos personales. Estudios idénticos recientes se reutilizan para ahorrar búsquedas.')}
        {remaining !== null && <> <span className="ian-left">{t('Estudios que te quedan hoy: {n}', { n: remaining })}</span></>}
      </p>
      <p className="ian-fine"><Link to="/ayuda?a=mercado">{t('Más sobre el estudio de mercado en la Ayuda')}</Link></p>
    </div>
  );
}
