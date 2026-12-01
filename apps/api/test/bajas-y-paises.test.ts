import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { construirDatos } from '../src/panel/datos.js';
import { PAIS_LOCAL, paisDeIp } from '../src/panel/pais.js';
import { buildApp } from '../src/server.js';
import { FileStore } from '../src/store/file-store.js';
import type { UserRecord } from '../src/store/types.js';

const PASS = 'Xk9-mango-lluvia-77';
const authed = (token: string) => ({ authorization: `Bearer ${token}` });

describe('país de una IP', () => {
  it('reconoce países, direcciones privadas y basura', () => {
    expect(paisDeIp('81.169.145.1')).toBe('DE');
    expect(paisDeIp('88.12.33.4')).toBe('ES');
    expect(paisDeIp('::ffff:81.169.145.1')).toBe('DE'); // IPv4 dentro de IPv6
    expect(paisDeIp('2a00:1450:4001::1')).toBe('DE');
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.18.0.5', '192.168.1.20', '100.101.102.103', '::1', 'fd12:3456::1', 'fe80::1%eth0']) {
      expect(paisDeIp(ip)).toBe(PAIS_LOCAL);
    }
    expect(paisDeIp('172.32.0.1')).not.toBe(PAIS_LOCAL); // fuera del rango privado 172.16/12
    expect(paisDeIp('no-es-una-ip')).toBeNull();
    expect(paisDeIp('')).toBeNull();
    expect(paisDeIp(undefined)).toBeNull();
  });
});

describe('la app deja constancia de borrados y cierres de cuenta', () => {
  let app: FastifyInstance;
  let store: FileStore;
  beforeAll(async () => {
    store = new FileStore({ file: null });
    app = await buildApp(loadConfig({ NODE_ENV: 'test' } as NodeJS.ProcessEnv), store);
  });
  afterAll(() => app.close());

  async function alta(email: string) {
    const r = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { email, password: PASS, displayName: 'Ana' } });
    expect(r.statusCode).toBe(201);
    return (r.json() as { accessToken: string; user: { id: string } });
  }
  const gasto = async (token: string) => {
    const r = await app.inject({ method: 'POST', url: '/api/transactions', headers: authed(token), payload: { type: 'expense', amountMinor: 1500, categoryId: 'groceries', date: new Date().toISOString().slice(0, 10) } });
    expect(r.statusCode).toBe(201);
  };
  const eventos = async (id: string) => (await store.audit.recent(id, 50)).map((e) => e.type);

  it('borrar los movimientos y exportar los datos quedan en el registro', async () => {
    const a = await alta('borra-datos@example.com');
    await gasto(a.accessToken);
    await gasto(a.accessToken);
    await app.inject({ method: 'GET', url: '/api/me/export', headers: authed(a.accessToken) });
    expect((await app.inject({ method: 'DELETE', url: '/api/me/data', headers: authed(a.accessToken) })).statusCode).toBe(200);
    const ev = await store.audit.recent(a.user.id, 50);
    expect(ev.find((e) => e.type === 'data_exported')?.detail).toBe('2 movimientos');
    const borrado = ev.find((e) => e.type === 'data_deleted');
    expect(borrado?.detail).toBe('2 movimientos');
    expect(borrado?.ip).toBeTruthy();
  });

  it('cerrar la cuenta deja un evento sin correo ni nombre, con plan y nº de movimientos', async () => {
    const a = await alta('cierra-cuenta@example.com');
    await gasto(a.accessToken);
    const r = await app.inject({ method: 'DELETE', url: '/api/me', headers: authed(a.accessToken), payload: { confirmEmail: 'cierra-cuenta@example.com', password: PASS } });
    expect(r.statusCode).toBe(200);
    expect(await store.users.byId(a.user.id)).toBeUndefined();
    const cierre = (await store.audit.recent(a.user.id, 50)).find((e) => e.type === 'account_deleted');
    expect(cierre).toBeTruthy();
    expect(cierre?.detail).toBe(`id ${a.user.id.slice(0, 8)} · plan free · 1 movimientos`);
    expect(JSON.stringify(cierre)).not.toContain('cierra-cuenta');
    expect(JSON.stringify(cierre)).not.toContain('Ana');
  });

  it('un cierre fallido (contraseña incorrecta) no deja evento de cierre', async () => {
    const a = await alta('no-cierra@example.com');
    const r = await app.inject({ method: 'DELETE', url: '/api/me', headers: authed(a.accessToken), payload: { confirmEmail: 'no-cierra@example.com', password: 'incorrecta-123456' } });
    expect(r.statusCode).toBe(401);
    expect(await eventos(a.user.id)).not.toContain('account_deleted');
  });
});

describe('el panel enseña país, bajas y cierres', () => {
  const dir = mkdtempSync(join(tmpdir(), 'econ-paises-'));
  const archivoDatos = join(dir, 'store.json');
  const clave = randomBytes(32);
  const ahora = Date.now();
  const iso = (msAtras: number) => new Date(ahora - msAtras).toISOString();
  const H = 3_600_000;
  const usuario = (id: string, email: string): UserRecord => ({
    id, email, displayName: id, plan: 'free', currency: 'EUR', timezone: 'Europe/Berlin', reminderEnabled: true, reminderTime: '21:00',
    mfa: { enabled: false, recoveryHashes: [] }, failedLogins: 0, createdAt: iso(10 * 24 * H), updatedAt: iso(0),
  });
  const opciones = { archivoDatos, claveDatos: clave, archivoHost: join(dir, 'no-existe.json'), archivoHistorial: join(dir, 'no-existe.jsonl'), verImportes: false, puertoPanel: 8788, ahora };

  beforeAll(async () => {
    const s = new FileStore({ file: archivoDatos, encryptionKey: clave });
    await s.users.create(usuario('u-de', 'alemana@example.com'));
    await s.users.create(usuario('u-viaje', 'viajera@example.com'));
    await s.users.create(usuario('u-sin', 'sin-ip@example.com'));
    // u-de: siempre desde Alemania. u-viaje: antes España, ahora Alemania. Un intento FALLIDO desde Italia no cuenta como su país.
    await s.audit.append({ id: '1', userId: 'u-de', type: 'login', at: iso(5 * H), ip: '81.169.145.1' });
    await s.audit.append({ id: '2', userId: 'u-viaje', type: 'login', at: iso(48 * H), ip: '88.12.33.4' });
    await s.audit.append({ id: '3', userId: 'u-viaje', type: 'login', at: iso(2 * H), ip: '81.169.145.1' });
    await s.audit.append({ id: '4', userId: 'u-viaje', type: 'login_failed', at: iso(1 * H), ip: '151.101.1.1' });
    await s.audit.append({ id: '5', userId: 'u-sin', type: 'login', at: iso(3 * H), ip: '192.168.1.5' });
    // Bajas
    await s.audit.append({ id: '6', userId: 'u-de', type: 'data_deleted', at: iso(1 * H), ip: '81.169.145.1', detail: '12 movimientos' });
    await s.audit.append({ id: '7', userId: 'u-gone', type: 'account_deleted', at: iso(30 * 60_000), ip: '88.12.33.4', detail: 'id u-gone00 · plan premium · 40 movimientos' });
    await s.audit.append({ id: '8', userId: 'u-viejo', type: 'account_deleted', at: iso(40 * 24 * H), ip: '88.12.33.4', detail: 'antigua' });
    await s.flush();
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('cada cuenta lleva su país: el de su última entrada correcta primero', () => {
    const d = construirDatos(opciones);
    const por = (email: string) => d.usuarios.find((u) => u.email === email)!;
    expect(por('alemana@example.com').paises).toEqual(['DE']);
    expect(por('viajera@example.com').paises).toEqual(['DE', 'ES']); // el fallido desde EE. UU. no cuenta
    expect(por('sin-ip@example.com').paises).toEqual([PAIS_LOCAL]);
  });

  it('resume las cuentas por país', () => {
    const d = construirDatos(opciones);
    expect(d.cuentasPorPais).toEqual(expect.arrayContaining([{ pais: 'DE', n: 2 }, { pais: PAIS_LOCAL, n: 1 }]));
    expect(d.cuentasPorPais.reduce((t, x) => t + x.n, 0)).toBe(3);
  });

  it('la actividad trae el país en cada evento y en la tabla de IP', () => {
    const d = construirDatos(opciones);
    const ev = d.actividad.eventos as { tipo: string; pais: string | null }[];
    expect(ev.find((e) => e.tipo === 'account_deleted')?.pais).toBe('ES');
    expect(ev.find((e) => e.tipo === 'login_failed')?.pais).toBe('US');
    const ips = d.actividad.ips as { ip: string; pais: string | null }[];
    expect(ips.find((i) => i.ip === '192.168.1.5')?.pais).toBe(PAIS_LOCAL);
    expect(ips.find((i) => i.ip === '81.169.145.1')?.pais).toBe('DE');
  });

  it('muestra los borrados y cierres con etiqueta en español, y los cuenta por separado', () => {
    const d = construirDatos(opciones);
    const ev = d.actividad.eventos as { tipo: string; etiqueta: string; email: string; detalle: string }[];
    const cierre = ev.find((e) => e.tipo === 'account_deleted' && e.detalle.includes('premium'))!;
    expect(cierre.etiqueta).toBe('Cerró su cuenta y borró sus datos');
    expect(cierre.email).toBe('(cuenta borrada)');
    expect(ev.find((e) => e.tipo === 'data_deleted')?.etiqueta).toBe('Borró todos sus movimientos');
    const base = d.base as { cuentasCerradas30d: number; datosBorrados30d: number };
    expect(base.cuentasCerradas30d).toBe(1); // el de hace 40 días queda fuera
    expect(base.datosBorrados30d).toBe(1);
    const hoy = (d.actividad.porDia as { bajas: number }[]).at(-1)!;
    expect(hoy.bajas).toBeGreaterThanOrEqual(1);
  });

  it('las bajas no disparan alertas por sí solas', () => {
    const d = construirDatos(opciones);
    expect(d.resumen.alertas.some((a) => /baja|cerr|borr/i.test(a.titulo))).toBe(false);
  });
});

