import type { MarketCatalyst, MarketCompany, MarketDirection, MarketHorizon, MarketLevel, MarketSource, MarketStance, MarketStudy } from '@econsultor/shared';

/** Lectura tolerante de la respuesta de la IA: nunca lanza, descarta lo que no encaja y recorta lo excesivo. */

const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (typeof v === 'string' && (allowed as readonly string[]).includes(v.trim().toLowerCase()) ? (v.trim().toLowerCase() as T) : fallback);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const list = (v: unknown, n: number, max: number): string[] => (Array.isArray(v) ? v.map((x) => str(x, max)).filter(Boolean).slice(0, n) : []);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

const DIRECTIONS = ['up', 'down', 'mixed', 'neutral'] as const satisfies readonly MarketDirection[];
const LEVELS = ['low', 'medium', 'high'] as const satisfies readonly MarketLevel[];
const HORIZONS = ['days', 'weeks', 'months', 'long'] as const satisfies readonly MarketHorizon[];
const STANCES = ['wait', 'watch_up', 'hold', 'watch_down', 'avoid'] as const satisfies readonly MarketStance[];
const KINDS = ['event', 'news', 'regulation', 'earnings', 'macro', 'other'] as const satisfies readonly MarketCatalyst['kind'][];

/** Saca el objeto JSON de un texto con valla ```, texto alrededor o cortado al final (se rescata lo que se pueda). */
export function readJsonObject(text: string): Record<string, unknown> | null {
  const a = text.indexOf('{');
  if (a < 0) return null;
  const b = text.lastIndexOf('}');
  if (b > a) {
    try { const v = obj(JSON.parse(text.slice(a, b + 1))); if (v) return v; } catch { /* se intenta reparar */ }
  }
  // Cortado a mitad: se cierran las comillas, corchetes y llaves que falten recortando el último elemento incompleto.
  let t = text.slice(a);
  for (let cut = 0; cut < 40; cut++) {
    const fixed = close(t);
    try { const v = obj(JSON.parse(fixed)); if (v) return v; } catch { /* sigue recortando */ }
    const k = Math.max(t.lastIndexOf(','), t.lastIndexOf('{'), t.lastIndexOf('['));
    if (k <= 0) break;
    t = t.slice(0, t[k] === ',' ? k : k + 1);
  }
  return null;
}

function close(t: string): string {
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (const c of t) {
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if (c === '}' || c === ']') stack.pop();
  }
  return t.replace(/,\s*$/, '') + (inStr ? '"' : '') + stack.reverse().join('');
}

export function readCompany(v: unknown): MarketCompany | null {
  const o = obj(v);
  const name = o ? str(o.name, 80) : '';
  if (!o || !name) return null;
  const ticker = str(o.ticker, 16).toUpperCase();
  const impactRange = str(o.impactRange, 80);
  const horizonText = str(o.horizonText, 80);
  const direction = pick(o.direction, DIRECTIONS, 'neutral');
  return {
    name,
    ...(ticker ? { ticker } : {}),
    direction,
    magnitude: pick(o.magnitude, LEVELS, 'low'),
    ...(impactRange ? { impactRange } : {}),
    horizon: pick(o.horizon, HORIZONS, 'weeks'),
    ...(horizonText ? { horizonText } : {}),
    confidence: pick(o.confidence, LEVELS, 'low'),
    bullish: list(o.bullish, 4, 220),
    bearish: list(o.bearish, 4, 220),
    stance: pick(o.stance, STANCES, direction === 'up' ? 'watch_up' : direction === 'down' ? 'watch_down' : 'hold'),
    rationale: str(o.rationale, 420),
  };
}

export function readCatalyst(v: unknown): MarketCatalyst | null {
  const o = obj(v);
  const title = o ? str(o.title, 120) : '';
  if (!o || !title) return null;
  const when = str(o.when, 60);
  return { title, ...(when ? { when } : {}), kind: pick(o.kind, KINDS, 'other'), note: str(o.note, 300) };
}

const safeUrl = (u: unknown): string | null => {
  if (typeof u !== 'string') return null;
  try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; }
};

export function readSources(v: unknown): MarketSource[] {
  if (!Array.isArray(v)) return [];
  const out: MarketSource[] = [];
  for (const s of v) {
    const o = obj(s);
    const url = o ? safeUrl(o.url) : null;
    if (!o || !url) continue;
    out.push({ title: str(o.title, 140) || new URL(url).hostname, url });
  }
  return out;
}

/** Une fuentes sin repetir URL y con un máximo. */
export function mergeSources(...lists: MarketSource[][]): MarketSource[] {
  const seen = new Set<string>();
  const out: MarketSource[] = [];
  for (const s of lists.flat()) { if (!seen.has(s.url)) { seen.add(s.url); out.push(s); } }
  return out.slice(0, 10);
}

/** Texto de la IA → estudio. Devuelve null si no hay nada aprovechable (ni resumen ni empresas). */
export function readStudy(text: string, query: string, webUsed: boolean, extraSources: MarketSource[] = [], now = new Date()): MarketStudy | null {
  const o = readJsonObject(text);
  if (!o) return null;
  const companies = (Array.isArray(o.companies) ? o.companies : []).map(readCompany).filter((c): c is MarketCompany => !!c).slice(0, 6);
  const catalysts = (Array.isArray(o.catalysts) ? o.catalysts : []).map(readCatalyst).filter((c): c is MarketCatalyst => !!c).slice(0, 6);
  const summary = str(o.summary, 900);
  if (!companies.length && !summary) return null;
  return {
    query,
    generatedAt: now.toISOString(),
    summary,
    catalysts,
    companies,
    caveats: list(o.caveats, 5, 260),
    sources: mergeSources(readSources(o.sources), extraSources),
    webUsed,
  };
}
