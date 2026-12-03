import type { Config } from '../config.js';
import type { AiOverride, Store } from '../store/types.js';

/** Modelos que el panel ofrece en la lista. Se puede escribir otro identificador a mano. */
export const KNOWN_MODELS = [
  { id: 'claude-haiku-5-5', nombre: 'Claude Haiku 5.5 — más rápido y barato' },
  { id: 'claude-sonnet-5-5', nombre: 'Claude Sonnet 5.5 — equilibrado' },
  { id: 'claude-opus-5-5', nombre: 'Claude Opus 5.5 — más potente y más caro' },
  { id: 'claude-fable-5-2', nombre: 'Claude Fable 5.2 — máxima capacidad' },
] as const;

export const MODEL_RE = /^[a-z0-9][a-z0-9._-]{2,79}$/;
export const KEY_RE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

/** Lo que dice el .env: a esto se vuelve al quitar un ajuste del panel. */
const entorno = new WeakMap<Config, { apiKey?: string; model: string; detailed: string }>();
const base = (cfg: Config) => {
  if (!entorno.has(cfg)) entorno.set(cfg, { apiKey: cfg.anthropicApiKey, model: cfg.anthropicModel, detailed: cfg.anthropicModelDetailed });
  return entorno.get(cfg)!;
};

/** Pone en la configuración viva lo fijado desde el panel; el resto de la app la lee en cada llamada, así que el cambio es inmediato. */
export function applyAi(cfg: Config, o: AiOverride | undefined): void {
  const d = base(cfg);
  cfg.anthropicApiKey = o?.apiKey || d.apiKey;
  cfg.anthropicModel = o?.model || d.model;
  cfg.anthropicModelDetailed = o?.detailedModel || d.detailed;
}

export async function loadAiOverride(cfg: Config, store: Store): Promise<void> {
  base(cfg);
  applyAi(cfg, await store.settings.ai());
}

/** Solo el principio y el final: la clave entera no sale nunca del servidor. */
export const maskKey = (k: string): string => `${k.slice(0, 7)}…${k.slice(-4)}`;

export async function describeAi(cfg: Config, store: Store) {
  const o = await store.settings.ai();
  const d = base(cfg);
  return {
    modelo: cfg.anthropicModel,
    modeloEntorno: d.model,
    modeloDelPanel: !!o?.model,
    modeloDetallado: cfg.anthropicModelDetailed,
    modeloDetalladoEntorno: d.detailed,
    modeloDetalladoDelPanel: !!o?.detailedModel,
    clave: cfg.anthropicApiKey ? maskKey(cfg.anthropicApiKey) : null,
    origenClave: o?.apiKey ? 'panel' : d.apiKey ? 'entorno' : 'ninguna',
    modelos: KNOWN_MODELS,
    cambiadoEn: o?.updatedAt ?? null,
  };
}

export interface AiTest { ok: boolean; motivo?: 'clave' | 'modelo' | 'cuota' | 'red' | 'otro'; estado?: number; ms: number; detalle?: string }

/** Una llamada mínima a Anthropic para comprobar que la clave y el modelo funcionan. Cuesta una fracción de céntimo. */
export async function testAi(model: string, apiKey: string | undefined): Promise<AiTest> {
  const t0 = Date.now();
  if (!apiKey) return { ok: false, motivo: 'clave', ms: 0, detalle: 'No hay ninguna clave configurada.' };
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 8, messages: [{ role: 'user', content: 'Responde solo: ok' }] }),
      signal: AbortSignal.timeout(20_000),
    });
    const ms = Date.now() - t0;
    if (res.ok) return { ok: true, ms };
    const body = (await res.json().catch(() => null)) as { error?: { type?: string; message?: string } } | null;
    const msg = (body?.error?.message ?? '').slice(0, 200);
    const motivo = res.status === 401 || res.status === 403 ? 'clave'
      : res.status === 404 || (res.status === 400 && /model/i.test(msg)) ? 'modelo'
      : res.status === 429 || (res.status === 400 && /credit|balance|billing/i.test(msg)) ? 'cuota' : 'otro';
    return { ok: false, motivo, estado: res.status, ms, detalle: msg };
  } catch (e) {
    return { ok: false, motivo: 'red', ms: Date.now() - t0, detalle: e instanceof Error ? e.message : 'error' };
  }
}
