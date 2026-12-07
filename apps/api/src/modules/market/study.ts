import type { AiIssue, MarketSource, MarketStudy } from '@econsultor/shared';
import type { Config } from '../../config.js';
import { LANG_NAME_ES, curLang } from '../../lib/i18n.js';
import { issueOf } from '../advice/claude.js';
import { readStudy } from './parse.js';

/**
 * Estudio de mercado INFORMATIVO. Claude busca noticias recientes en internet sobre una empresa, un sector o un
 * suceso (una votación, unas elecciones, resultados trimestrales, una norma…) y estima, con cautela, qué empresas
 * podrían subir o bajar, cuánto, en cuánto tiempo y con qué confianza. No es asesoramiento financiero: no conoce a la
 * persona, no ve su cartera ni su situación, y el texto que devuelve se presenta siempre como orientación general.
 */

const SYSTEM = (today: string): string => `Eres un analista de mercados que redacta estudios INFORMATIVOS en ${LANG_NAME_ES[curLang()]}. Hoy es ${today}.

Tu trabajo: a partir de una consulta (una empresa, un sector, un tema o un suceso próximo) busca en internet las noticias y los hechos más recientes y evalúa qué factores podrían subir o bajar el valor en bolsa de las empresas implicadas.

Reglas:
- Busca antes de contestar y usa las fechas reales. Si hay un suceso con fecha (votación, junta, resultados, decisión regulatoria), sitúalo respecto a hoy.
- Distingue hechos comprobados (con fuente) de escenarios hipotéticos. No inventes cifras, cotizaciones, fechas ni citas. Si no sabes algo, dilo en "caveats".
- Elige como máximo 5 empresas (cotizadas, con ticker si lo conoces) realmente afectadas, y para cada una da factores a favor y en contra.
- La estimación de impacto es una horquilla orientativa y prudente (por ejemplo "entre −2 % y −6 %"), sobre el precio de la acción por el efecto de este factor, no una predicción de cotización. Si no se puede acotar, omite impactRange y baja la confianza.
- La confianza ("confidence") debe ser baja salvo que haya evidencia sólida y un calendario claro. Ante un resultado incierto (p. ej. una votación) refleja ambos escenarios.
- "stance" es una lectura orientativa, nunca una orden: wait (esperar al suceso), watch_up (vigilar al alza), hold (sin cambios), watch_down (vigilar a la baja), avoid (mejor no entrar de momento).
- No recomiendes productos apalancados, derivados, opciones ni criptomonedas, ni digas cuánto invertir. No conoces la situación de quien lee.
- Responde SOLO con un objeto JSON válido, sin texto antes ni después ni valla de código, con esta forma:
{"summary":"2-4 frases con la idea principal y el calendario","catalysts":[{"title":"","when":"","kind":"event|news|regulation|earnings|macro|other","note":""}],"companies":[{"name":"","ticker":"","direction":"up|down|mixed|neutral","magnitude":"low|medium|high","impactRange":"","horizon":"days|weeks|months|long","horizonText":"","confidence":"low|medium|high","bullish":[""],"bearish":[""],"stance":"wait|watch_up|hold|watch_down|avoid","rationale":""}],"caveats":[""],"sources":[{"title":"","url":""}]}
Los valores de direction, magnitude, horizon, confidence, stance y kind van EXACTAMENTE como se muestran (en inglés); el resto del texto en ${LANG_NAME_ES[curLang()]}. Sé conciso: frases cortas.`;

interface Block { type: string; text?: string; content?: unknown; citations?: { url?: string; title?: string }[] }
type Raw = { ok: true; blocks: Block[]; stop: string } | { ok: false; status: number; message: string };

async function call(cfg: Config, body: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<Raw> {
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': cfg.anthropicApiKey ?? '', 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: cfg.anthropicModelMarket, ...body }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      let message = '';
      try { message = ((await res.json()) as { error?: { message?: string } }).error?.message ?? ''; } catch { /* sin cuerpo */ }
      return { ok: false, status: res.status, message };
    }
    const data = (await res.json()) as { content?: Block[]; stop_reason?: string };
    return { ok: true, blocks: data.content ?? [], stop: data.stop_reason ?? 'end_turn' };
  } catch {
    return { ok: false, status: 0, message: 'network' };
  }
}

/** Fuentes que la búsqueda ha devuelto o que el texto cita. */
export function sourcesOf(blocks: Block[]): MarketSource[] {
  const out: MarketSource[] = [];
  for (const b of blocks) {
    if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
      for (const r of b.content as { url?: string; title?: string }[]) if (r?.url) out.push({ title: r.title ?? '', url: r.url });
    }
    for (const c of b.citations ?? []) if (c?.url) out.push({ title: c.title ?? '', url: c.url });
  }
  return out;
}

const textOf = (blocks: Block[]): string => blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');

/** Un fallo de la herramienta de búsqueda (no disponible en el modelo o en la cuenta) no debe tumbar el estudio. */
const webToolProblem = (status: number, message: string): boolean => (status === 400 || status === 403 || status === 404) && /web_search|tool/i.test(message);

export type StudyResult = { study: MarketStudy } | { issue: AiIssue | 'empty' };

export async function runStudy(cfg: Config, query: string, today: string, signal?: AbortSignal): Promise<StudyResult> {
  const user = `Consulta: ${query}`;
  let web = true;
  const messages: { role: string; content: unknown }[] = [{ role: 'user', content: user }];
  const found: MarketSource[] = [];

  for (let turn = 0; turn < 5; turn++) {
    const r = await call(cfg, {
      max_tokens: 4000,
      system: SYSTEM(today),
      messages,
      ...(web ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 6 }] } : {}),
    }, 150_000, signal);

    if (!r.ok) {
      if (web && webToolProblem(r.status, r.message)) { web = false; found.length = 0; messages.splice(1); console.error(`[Mercado] búsqueda web no disponible (${r.status}): se estudia sin ella`); continue; }
      if (r.status === 0) return { issue: 'network' };
      const issue = issueOf(r.status, r.message);
      console.error(`[Mercado] la IA no ha respondido: ${issue} (${r.status} ${r.message.slice(0, 160)}) · modelo ${cfg.anthropicModelMarket}`);
      return { issue };
    }
    found.push(...sourcesOf(r.blocks));
    if (r.stop === 'pause_turn') { messages.push({ role: 'assistant', content: r.blocks }); continue; }

    const study = readStudy(textOf(r.blocks), query, web && found.length > 0, found);
    if (study) return { study };
    return { issue: r.stop === 'max_tokens' ? 'busy' : 'format' };
  }
  return { issue: 'busy' };
}
