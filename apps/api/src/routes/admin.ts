import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { clearAdviceCache } from '../modules/advice/advisor.js';
import { effectivePlan } from '../lib/plan.js';
import { KEY_RE, MODEL_RE, applyAi, describeAi, testAi } from '../modules/ai-settings.js';

const sha = (s: string): Buffer => createHash('sha256').update(s).digest();

/**
 * Rutas internas para el panel del servidor. Solo existen si `ADMIN_TOKEN` está definido, y exigen esa clave
 * en la cabecera `x-admin-token`. El panel las llama desde la red interna de Docker; aun así están protegidas
 * (clave larga, comparación en tiempo constante, límite de intentos) porque la app también está en internet.
 */
export async function adminRoutes(app: FastifyInstance): Promise<void> {
  const { store, cfg } = app;
  const token = cfg.adminToken;

  const autorizar = async (req: FastifyRequest, reply: FastifyReply) => {
    const dado = String(req.headers['x-admin-token'] ?? '');
    if (!token || !dado || !timingSafeEqual(sha(dado), sha(token))) {
      req.log.warn({ ip: req.ip }, '[admin] clave incorrecta');
      return reply.code(401).send({ error: 'No autorizado' });
    }
  };
  const limite = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, preHandler: autorizar };

  // ── IA: modelo y clave de API ──
  app.get('/ai', limite, async () => describeAi(cfg, store));

  app.put('/ai', limite, async (req, reply) => {
    const body = z.object({
      model: z.string().trim().regex(MODEL_RE, 'Identificador de modelo no válido').nullable().optional(),
      detailedModel: z.string().trim().regex(MODEL_RE, 'Identificador de modelo no válido').nullable().optional(),
      apiKey: z.string().trim().regex(KEY_RE, 'La clave debe empezar por sk-ant- y no tener espacios').nullable().optional(),
    }).refine((b) => b.model !== undefined || b.detailedModel !== undefined || b.apiKey !== undefined, 'No hay nada que cambiar').safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: body.error.issues[0]?.message ?? 'Datos no válidos' });
    const actual = (await store.settings.ai()) ?? { updatedAt: '' };
    const nuevo = { ...actual };
    if (body.data.model !== undefined) { if (body.data.model) nuevo.model = body.data.model; else delete nuevo.model; }
    if (body.data.detailedModel !== undefined) { if (body.data.detailedModel) nuevo.detailedModel = body.data.detailedModel; else delete nuevo.detailedModel; }
    if (body.data.apiKey !== undefined) { if (body.data.apiKey) nuevo.apiKey = body.data.apiKey; else delete nuevo.apiKey; }
    nuevo.updatedAt = new Date().toISOString();
    await store.settings.setAi(nuevo.model || nuevo.detailedModel || nuevo.apiKey ? nuevo : undefined);
    applyAi(cfg, nuevo.model || nuevo.detailedModel || nuevo.apiKey ? nuevo : undefined);
    await store.flush();
    // Nunca se escribe la clave en el registro.
    req.log.info({ modelo: cfg.anthropicModel, detallado: cfg.anthropicModelDetailed, claveCambiada: body.data.apiKey !== undefined }, '[admin] ajustes de IA cambiados desde el panel');
    return describeAi(cfg, store);
  });

  // Prueba una combinación sin guardarla (o la actual si no se manda nada).
  app.post('/ai/test', { ...limite, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = z.object({
      model: z.string().trim().regex(MODEL_RE).optional(),
      apiKey: z.string().trim().regex(KEY_RE).optional(),
    }).safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: 'Datos no válidos' });
    return { modelo: body.data.model ?? cfg.anthropicModel, ...(await testAi(body.data.model ?? cfg.anthropicModel, body.data.apiKey ?? cfg.anthropicApiKey)) };
  });

  app.post('/plan', limite, async (req, reply) => {
    const body = z.object({ email: z.string().trim().toLowerCase().min(1).max(254), plan: z.enum(['free', 'premium', 'auto']) }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Datos no válidos' });

    const user = await store.users.byEmail(body.data.email);
    if (!user) return reply.code(404).send({ error: 'No existe esa cuenta' });

    const antes = effectivePlan(cfg, user);
    const ahora = new Date().toISOString();
    if (body.data.plan === 'auto') delete user.planOverride;
    else { user.planOverride = body.data.plan; user.plan = body.data.plan; }
    user.updatedAt = ahora;
    await store.users.update(user);
    clearAdviceCache(user.id);
    await store.audit.append({ id: randomUUID(), userId: user.id, type: 'plan_changed', at: ahora, ip: req.ip, detail: `${antes}→${body.data.plan} (panel)` });
    await store.flush(); // el panel lee el archivo de datos: debe estar ya escrito cuando le respondamos
    req.log.info({ userId: user.id }, `[admin] plan ${antes} → ${body.data.plan}`);
    return { email: user.email, plan: effectivePlan(cfg, user), ajuste: user.planOverride ?? null };
  });
}
