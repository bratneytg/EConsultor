import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MarketJob } from '@econsultor/shared';
import { loadConfig } from '../src/config.js';
import { _reset as resetJobs } from '../src/modules/market/jobs.js';
import { readJsonObject, readStudy } from '../src/modules/market/parse.js';
import { _reset as resetQuota } from '../src/modules/market/quota.js';
import { sourcesOf } from '../src/modules/market/study.js';
import { buildApp } from '../src/server.js';
import { FileStore } from '../src/store/file-store.js';

const PASS = 'Xk9-mango-lluvia-77';
const ADMIN = 'a'.repeat(64);
const ENV = { NODE_ENV: 'test', ANTHROPIC_API_KEY: 'sk-ant-test', MARKET_DAILY_LIMIT: '2', ADMIN_TOKEN: ADMIN };

const STUDY = {
  summary: 'La ONU vota el sábado una resolución sobre IA; podría endurecer requisitos a los grandes modelos.',
  catalysts: [{ title: 'Votación de la ONU sobre IA', when: 'sábado', kind: 'regulation', note: 'Si sale adelante, más exigencias de transparencia.' }],
  companies: [
    { name: 'Alpha Tech', ticker: 'alph', direction: 'down', magnitude: 'medium', impactRange: 'entre −2 % y −6 %', horizon: 'weeks', horizonText: '2-4 semanas', confidence: 'low', bullish: ['Ya cumple la mayoría de requisitos'], bearish: ['Costes de cumplimiento'], stance: 'watch_down', rationale: 'Más exposición regulatoria.' },
    { name: 'Beta Chips', direction: 'sideways', magnitude: 'enorme', horizon: 'ayer', confidence: 'seguro', stance: 'comprar ya', bullish: [], bearish: [] },
    { ticker: 'SINNOMBRE' },
  ],
  caveats: ['El resultado de la votación es incierto'],
  sources: [{ title: 'Agencia', url: 'https://example.com/onu-ia' }, { title: 'Mala', url: 'javascript:alert(1)' }],
};

const crear = async () => {
  const store = new FileStore({ file: null });
  return buildApp(loadConfig(ENV as NodeJS.ProcessEnv), store);
};
const registrar = async (app: FastifyInstance, premium = true) => {
  const email = `mkt${Date.now()}${Math.floor(Math.random() * 1e6)}@example.com`;
  const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: PASS, displayName: 'Mercado Prueba' } });
  const { accessToken } = r.json() as { accessToken: string };
  if (premium) await app.inject({ method: 'POST', url: '/api/admin/plan', headers: { 'x-admin-token': ADMIN }, payload: { email, plan: 'premium' } });
  return { authorization: `Bearer ${accessToken}` };
};
const respuesta = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const conBusqueda = (json: unknown) => ({
  content: [
    { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'ONU IA votación' } },
    { type: 'web_search_tool_result', tool_use_id: 's1', content: [{ type: 'web_search_result', url: 'https://example.com/noticia', title: 'Noticia' }] },
    { type: 'text', text: JSON.stringify(json) },
  ],
  stop_reason: 'end_turn',
});
const esperar = async (app: FastifyInstance, h: Record<string, string>, id: string): Promise<MarketJob> => {
  for (let i = 0; i < 50; i++) {
    const r = await app.inject({ method: 'GET', url: `/api/market/study/${id}`, headers: h });
    const j = r.json() as MarketJob;
    if (j.status !== 'running') return j;
    await new Promise((res) => setTimeout(res, 10));
  }
  throw new Error('el estudio no terminó');
};

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); resetJobs(); resetQuota(); });

describe('estudio de mercado: lectura de la respuesta', () => {
  it('normaliza valores raros, descarta lo inservible y filtra URLs peligrosas', () => {
    const s = readStudy(JSON.stringify(STUDY), 'ONU IA', true)!;
    expect(s.companies).toHaveLength(2);
    expect(s.companies[0]).toMatchObject({ name: 'Alpha Tech', ticker: 'ALPH', direction: 'down', stance: 'watch_down', horizon: 'weeks' });
    // Valores fuera de lo permitido: se sustituyen por los prudentes, nunca por «comprar».
    expect(s.companies[1]).toMatchObject({ direction: 'neutral', magnitude: 'low', horizon: 'weeks', confidence: 'low', stance: 'hold' });
    expect(s.sources.map((x) => x.url)).toEqual(['https://example.com/onu-ia']);
    expect(s.catalysts[0]!.kind).toBe('regulation');
  });

  it('rescata un JSON con texto alrededor, con valla o cortado a mitad', () => {
    expect(readJsonObject('Aquí va:\n```json\n{"summary":"hola"}\n```')).toEqual({ summary: 'hola' });
    const cortado = '{"summary":"Resumen","companies":[{"name":"A","direction":"up"},{"name":"B","direction":"do';
    const s = readStudy(cortado, 'q', false)!;
    expect(s.summary).toBe('Resumen');
    expect(s.companies.map((c) => c.name)).toContain('A');
  });

  it('sin resumen ni empresas no hay estudio', () => {
    expect(readStudy('{"companies":[]}', 'q', false)).toBeNull();
    expect(readStudy('no es json', 'q', false)).toBeNull();
  });

  it('las fuentes salen de los resultados de búsqueda y de las citas', () => {
    const f = sourcesOf([
      { type: 'web_search_tool_result', content: [{ url: 'https://a.example/x', title: 'A' }] },
      { type: 'text', text: '{}', citations: [{ url: 'https://b.example/y', title: 'B' }] },
    ]);
    expect(f.map((x) => x.url)).toEqual(['https://a.example/x', 'https://b.example/y']);
  });
});

describe('estudio de mercado: API', () => {
  it('exige sesión y Premium', async () => {
    const app = await crear();
    expect((await app.inject({ method: 'POST', url: '/api/market/study', payload: { query: 'Nvidia' } })).statusCode).toBe(401);
    const h = await registrar(app, false);
    const r = await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: 'Nvidia' } });
    expect(r.statusCode).toBe(403);
    expect((r.json() as { error: string }).error).toBe('premium_required');
    const st = (await app.inject({ method: 'GET', url: '/api/market', headers: h })).json() as { available: boolean; premium: boolean };
    expect(st).toMatchObject({ available: false, premium: false });
  });

  it('lanza el estudio con búsqueda web, lo entrega al terminar y recuerda las fuentes', async () => {
    const f = vi.fn().mockResolvedValue(respuesta(conBusqueda(STUDY)));
    vi.stubGlobal('fetch', f);
    const app = await crear();
    const h = await registrar(app);
    const r = await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: 'Votación IA en la ONU' } });
    expect(r.statusCode).toBe(200);
    const job = r.json() as MarketJob;
    expect(job.status).toBe('running');
    const fin = await esperar(app, h, job.id);
    expect(fin.status).toBe('done');
    if (fin.status !== 'done') return;
    expect(fin.remaining).toBe(1);
    expect(fin.study.webUsed).toBe(true);
    expect(fin.study.companies[0]!.name).toBe('Alpha Tech');
    expect(fin.study.sources.map((s) => s.url)).toContain('https://example.com/noticia');
    const sent = JSON.parse((f.mock.calls[0]![1] as { body: string }).body) as { tools: { type: string }[]; model: string; system: string };
    expect(sent.tools[0]!.type).toBe('web_search_20250305');
    expect(sent.model).toBe('claude-sonnet-5-5');
    expect(sent.system).toMatch(/nunca una orden|No recomiendes/);
  });

  it('un estudio igual reciente sale de la memoria sin gastar cupo ni llamar a la IA', async () => {
    const f = vi.fn().mockResolvedValue(respuesta(conBusqueda(STUDY)));
    vi.stubGlobal('fetch', f);
    const app = await crear();
    const h = await registrar(app);
    const job = (await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: 'Nvidia' } })).json() as MarketJob;
    await esperar(app, h, job.id);
    const otra = await registrar(app);
    const r = (await app.inject({ method: 'POST', url: '/api/market/study', headers: otra, payload: { query: '  NVIDIA ' } })).json() as MarketJob;
    expect(r.status).toBe('done');
    expect(f).toHaveBeenCalledTimes(1);
    if (r.status === 'done') { expect(r.cached).toBe(true); expect(r.remaining).toBe(2); }
  });

  it('si la búsqueda web no está disponible estudia sin ella y lo avisa', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(respuesta({ type: 'error', error: { type: 'invalid_request_error', message: 'The web_search tool is not supported for this model' } }, 400))
      .mockResolvedValueOnce(respuesta({ content: [{ type: 'text', text: JSON.stringify(STUDY) }], stop_reason: 'end_turn' }));
    vi.stubGlobal('fetch', f);
    const app = await crear();
    const h = await registrar(app);
    const job = (await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: 'Tesla' } })).json() as MarketJob;
    const fin = await esperar(app, h, job.id);
    expect(fin.status).toBe('done');
    if (fin.status === 'done') expect(fin.study.webUsed).toBe(false);
    expect(JSON.parse((f.mock.calls[1]![1] as { body: string }).body)).not.toHaveProperty('tools');
  });

  it('si la IA falla devuelve el motivo y no gasta cupo', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(respuesta({ type: 'error', error: { message: 'invalid x-api-key' } }, 401)));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = await crear();
    const h = await registrar(app);
    const job = (await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: 'Apple' } })).json() as MarketJob;
    const fin = await esperar(app, h, job.id);
    expect(fin).toMatchObject({ status: 'error', issue: 'key', remaining: 2 });
  });

  it('respeta el cupo diario y no deja ver estudios de otra cuenta', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => respuesta(conBusqueda(STUDY))));
    const app = await crear();
    const h = await registrar(app);
    for (const q of ['uno uno', 'dos dos']) {
      const j = (await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: q } })).json() as MarketJob;
      await esperar(app, h, j.id);
    }
    const r = await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: 'tres tres' } });
    expect(r.statusCode).toBe(429);
    expect((r.json() as { error: string }).error).toBe('market_daily_limit');
    const otra = await registrar(app);
    const j = (await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: 'uno uno' } })).json() as MarketJob;
    expect((await app.inject({ method: 'GET', url: `/api/market/study/${j.id}`, headers: otra })).statusCode).toBe(404);
  });

  it('rechaza consultas vacías o demasiado largas', async () => {
    const app = await crear();
    const h = await registrar(app);
    expect((await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: ' ' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/market/study', headers: h, payload: { query: 'x'.repeat(301) } })).statusCode).toBe(400);
  });
});
