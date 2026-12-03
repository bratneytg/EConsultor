import { mkdtempSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { crearPanel } from '../src/panel.js';
import { buildApp } from '../src/server.js';
import { FileStore } from '../src/store/file-store.js';

const TOKEN = 'a'.repeat(64);
const CONTRASENA = 'una-contrasena-larga-de-prueba-123';
const CLAVE = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ-1234';
const ENV_CLAVE = 'sk-ant-entorno-ZZZZZZZZZZZZZZZZZZZZ-9999';

const crear = async (env: Record<string, string> = {}, store = new FileStore({ file: null })) => {
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', ADMIN_TOKEN: TOKEN, ...env } as NodeJS.ProcessEnv), store);
  return { app, store };
};
const ai = (app: FastifyInstance, method: 'GET' | 'PUT' | 'POST', body?: object, token: string | null = TOKEN, url = '/api/admin/ai') =>
  app.inject({ method, url, headers: token ? { 'x-admin-token': token } : {}, payload: body as object });

describe('ruta interna de IA', () => {
  let app: FastifyInstance;
  beforeAll(async () => { ({ app } = await crear({ ANTHROPIC_API_KEY: ENV_CLAVE, ANTHROPIC_MODEL: 'claude-sonnet-5-5' })); });
  afterAll(() => app.close());
  afterEach(() => vi.unstubAllGlobals());

  it('exige la clave del panel', async () => {
    expect((await ai(app, 'GET', undefined, null)).statusCode).toBe(401);
    expect((await ai(app, 'PUT', { model: 'claude-opus-5-5' }, 'b'.repeat(64))).statusCode).toBe(401);
    expect((await ai(app, 'POST', {}, null, '/api/admin/ai/test')).statusCode).toBe(401);
  });

  it('al principio manda el .env y solo enseña el principio y el final de la clave', async () => {
    const r = (await ai(app, 'GET')).json() as Record<string, unknown>;
    expect(r).toMatchObject({ modelo: 'claude-sonnet-5-5', origenClave: 'entorno', modeloDelPanel: false });
    expect(r.clave).toBe('sk-ant-…9999');
    expect(JSON.stringify(r)).not.toContain(ENV_CLAVE);
  });

  it('valida modelo y clave', async () => {
    expect((await ai(app, 'PUT', {})).statusCode).toBe(400);
    expect((await ai(app, 'PUT', { model: 'Modelo con espacios' })).statusCode).toBe(400);
    expect((await ai(app, 'PUT', { apiKey: 'no-es-una-clave' })).statusCode).toBe(400);
    expect((await ai(app, 'PUT', { apiKey: 'sk-ant-corta' })).statusCode).toBe(400);
  });

  it('cambia modelo y clave en caliente y todas las llamadas a Claude usan lo nuevo', async () => {
    const r = await ai(app, 'PUT', { model: 'claude-opus-5-5', apiKey: CLAVE });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ modelo: 'claude-opus-5-5', origenClave: 'panel', modeloDelPanel: true, clave: 'sk-ant-…1234' });
    expect(app.cfg.anthropicModel).toBe('claude-opus-5-5');
    expect(app.cfg.anthropicApiKey).toBe(CLAVE);
    expect(((await app.inject({ method: 'GET', url: '/api/config' })).json() as { ai: boolean }).ai).toBe(true);
  });

  it('quitar los ajustes del panel devuelve lo del .env', async () => {
    const r = await ai(app, 'PUT', { model: null, apiKey: null });
    expect(r.json()).toMatchObject({ modelo: 'claude-sonnet-5-5', origenClave: 'entorno', modeloDelPanel: false });
    expect(app.cfg.anthropicApiKey).toBe(ENV_CLAVE);
  });

  it('la prueba llama a Anthropic con el modelo y la clave pedidos y traduce los errores', async () => {
    const llamadas: { clave: string; modelo: string }[] = [];
    const respuestas = [new Response('{}', { status: 200 }), new Response(JSON.stringify({ error: { message: 'invalid x-api-key' } }), { status: 401 }), new Response(JSON.stringify({ error: { message: 'model: nope' } }), { status: 404 }), new Response(JSON.stringify({ error: { message: 'Your credit balance is too low' } }), { status: 400 })];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: { headers: Record<string, string>; body: string }) => {
      llamadas.push({ clave: init.headers['x-api-key']!, modelo: (JSON.parse(init.body) as { model: string }).model });
      return respuestas.shift()!;
    }));
    const t = (b: object) => ai(app, 'POST', b, TOKEN, '/api/admin/ai/test').then((x) => x.json() as { ok: boolean; motivo?: string; modelo: string });
    expect(await t({ model: 'claude-haiku-5-5', apiKey: CLAVE })).toMatchObject({ ok: true, modelo: 'claude-haiku-5-5' });
    expect(llamadas[0]).toEqual({ clave: CLAVE, modelo: 'claude-haiku-5-5' });
    expect(await t({})).toMatchObject({ ok: false, motivo: 'clave', modelo: 'claude-sonnet-5-5' });
    expect(llamadas[1]).toEqual({ clave: ENV_CLAVE, modelo: 'claude-sonnet-5-5' });
    expect(await t({ model: 'claude-inventado' })).toMatchObject({ ok: false, motivo: 'modelo' });
    expect(await t({})).toMatchObject({ ok: false, motivo: 'cuota' });
  });
});

describe('persistencia', () => {
  it('se guarda cifrado en disco, sin la clave a la vista, y sobrevive a un reinicio', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'econ-ia-'));
    const file = join(dir, 's.json');
    const key = Buffer.alloc(32, 7);
    const a = await crear({}, new FileStore({ file, encryptionKey: key }));
    await ai(a.app, 'PUT', { model: 'claude-opus-5-5', apiKey: CLAVE });
    await a.app.close();
    expect(readFileSync(file, 'utf8')).not.toContain(CLAVE);
    const b = await crear({ ANTHROPIC_MODEL: 'claude-sonnet-5-5' }, new FileStore({ file, encryptionKey: key }));
    expect(b.app.cfg.anthropicModel).toBe('claude-opus-5-5');
    expect(b.app.cfg.anthropicApiKey).toBe(CLAVE);
    await b.app.close();
  });
});

describe('el panel cambia la IA a través de la app', () => {
  let app: FastifyInstance;
  let panel: ReturnType<typeof crearPanel>;
  let sinEnlace: ReturnType<typeof crearPanel>;
  let base = '';
  let baseSin = '';
  let cookie = '';
  let cookieSin = '';
  const opciones = (dir: string) => ({ archivoDatos: join(dir, 's.json'), archivoHost: join(dir, 'h.json'), archivoHistorial: join(dir, 'x.jsonl'), verImportes: false, puertoPanel: 0 });
  const entrar = async (b: string) => {
    const r = await fetch(`${b}/api/entrar`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.9.9.8' }, body: JSON.stringify({ clave: CONTRASENA }) });
    return (r.headers.get('set-cookie') ?? '').split(';')[0]!;
  };
  const p = (b: string, c: string, metodo: string, ruta: string, body?: object, cab: Record<string, string> = { 'X-Panel': '1' }) =>
    fetch(`${b}${ruta}`, { method: metodo, headers: { 'Content-Type': 'application/json', cookie: c, ...cab }, body: body ? JSON.stringify(body) : undefined });

  beforeAll(async () => {
    ({ app } = await crear({ ANTHROPIC_MODEL: 'claude-sonnet-5-5' }));
    await app.listen({ port: 0, host: '127.0.0.1' });
    const baseApp = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    const dir = mkdtempSync(join(tmpdir(), 'econ-panel-ia-'));
    const html = '<html></html>';
    panel = crearPanel({ contrasena: CONTRASENA, puerto: 0, host: '127.0.0.1', cookieSegura: false, html, datos: opciones(dir), app: { url: baseApp, token: TOKEN } });
    sinEnlace = crearPanel({ contrasena: CONTRASENA, puerto: 0, host: '127.0.0.1', cookieSegura: false, html, datos: opciones(dir) });
    await new Promise<void>((r) => panel.listen(0, '127.0.0.1', r));
    await new Promise<void>((r) => sinEnlace.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(panel.address() as AddressInfo).port}`;
    baseSin = `http://127.0.0.1:${(sinEnlace.address() as AddressInfo).port}`;
    cookie = await entrar(base);
    cookieSin = await entrar(baseSin);
  });
  afterAll(async () => { panel.close(); sinEnlace.close(); await app.close(); });

  it('pide sesión y la cabecera del propio panel para cambiar', async () => {
    expect((await p(base, '', 'GET', '/api/ia')).status).toBe(401);
    expect((await p(base, cookie, 'PUT', '/api/ia', { model: 'claude-opus-5-5' }, {})).status).toBe(400);
    expect((await p(base, cookie, 'POST', '/api/ia/probar', {}, {})).status).toBe(400);
    expect((await p(base, cookie, 'DELETE', '/api/ia')).status).toBe(405);
  });

  it('sin enlace con la app avisa', async () => {
    expect((await p(baseSin, cookieSin, 'GET', '/api/ia')).status).toBe(409);
  });

  it('lee y cambia el modelo y la clave de verdad, y nunca devuelve la clave entera', async () => {
    expect(await (await p(base, cookie, 'GET', '/api/ia')).json()).toMatchObject({ modelo: 'claude-sonnet-5-5', origenClave: 'ninguna', clave: null });
    const r = await p(base, cookie, 'PUT', '/api/ia', { model: 'claude-haiku-5-5', apiKey: CLAVE });
    expect(r.status).toBe(200);
    const texto = await r.text();
    expect(texto).not.toContain(CLAVE);
    expect(JSON.parse(texto)).toMatchObject({ modelo: 'claude-haiku-5-5', origenClave: 'panel' });
    expect(app.cfg.anthropicModel).toBe('claude-haiku-5-5');
  });

  it('devuelve el error de la app si los datos no valen', async () => {
    const r = await p(base, cookie, 'PUT', '/api/ia', { apiKey: 'mala' });
    expect(r.status).toBe(400);
    expect(((await r.json()) as { error: string }).error).toMatch(/sk-ant-/);
  });
});

describe('un modelo para los consejos detallados y otro para todo lo demás', () => {
  const llamadas: string[] = [];
  const stub = () => vi.stubGlobal('fetch', vi.fn(async (_u: string, init: { body: string }) => {
    llamadas.push((JSON.parse(init.body) as { model: string }).model);
    return new Response(JSON.stringify({ content: [{ type: 'text', text: '[]' }], stop_reason: 'end_turn' }), { status: 200 });
  }));
  afterEach(() => { vi.unstubAllGlobals(); llamadas.length = 0; });

  it('de fábrica: Haiku para lo general y Opus para los detallados', async () => {
    const { app } = await crear({ ANTHROPIC_API_KEY: ENV_CLAVE });
    expect(app.cfg.anthropicModel).toBe('claude-haiku-5-5');
    expect(app.cfg.anthropicModelDetailed).toBe('claude-opus-5-5');
    await app.close();
  });

  it('los consejos detallados usan el modelo detallado; el resto (aquí, leer un extracto), el general', async () => {
    const { claudeDetailedAdvice } = await import('../src/modules/advice/claude.js');
    const { buildSpendingDetail } = await import('../src/modules/advice/detailed.js');
    const { aiExtractStatement } = await import('../src/modules/import/ai.js');
    const { app } = await crear({ ANTHROPIC_API_KEY: ENV_CLAVE });
    stub();
    const gasto = { id: 't1', type: 'expense' as const, amountMinor: 1800, currency: 'EUR', categoryId: 'groceries', date: '2026-11-20', note: 'REWE', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
    await claudeDetailedAdvice(app.cfg, buildSpendingDetail([gasto], '2026-11-25', 'EUR'));
    await aiExtractStatement(app.cfg, '01.11.2026 REWE -12,34');
    expect(llamadas).toEqual(['claude-opus-5-5', 'claude-haiku-5-5']);
    await app.close();
  });

  it('se cambian por separado desde el panel y cada «volver al .env» solo toca el suyo', async () => {
    const { app } = await crear({ ANTHROPIC_API_KEY: ENV_CLAVE });
    const r = await ai(app, 'PUT', { detailedModel: 'claude-sonnet-5-5' });
    expect(r.json()).toMatchObject({ modelo: 'claude-haiku-5-5', modeloDetallado: 'claude-sonnet-5-5', modeloDetalladoDelPanel: true, modeloDelPanel: false });
    await ai(app, 'PUT', { model: 'claude-sonnet-5-5' });
    const v = await ai(app, 'PUT', { detailedModel: null });
    expect(v.json()).toMatchObject({ modelo: 'claude-sonnet-5-5', modeloDetallado: 'claude-opus-5-5', modeloDetalladoDelPanel: false, modeloDelPanel: true });
    expect((await ai(app, 'PUT', { detailedModel: 'con espacios' })).statusCode).toBe(400);
    await app.close();
  });
});
