import type { FastifyInstance } from 'fastify';
import { marketStudyInput, type MarketJob, type MarketStatus } from '@econsultor/shared';
import { todayIn } from '../lib/dates.js';
import { AppError, forbidden, notFound } from '../lib/errors.js';
import { curLang } from '../lib/i18n.js';
import { effectivePlan } from '../lib/plan.js';
import { cached, get, runningFor, start } from '../modules/market/jobs.js';
import { give, remaining, take } from '../modules/market/quota.js';
import { runStudy } from '../modules/market/study.js';

/** Estudio de mercado informativo (noticias y factores que pueden mover una empresa en bolsa). Solo cuentas Premium. */
export async function marketRoutes(app: FastifyInstance): Promise<void> {
  const { cfg } = app;
  const auth = { preHandler: app.requireAuth };

  app.get('/', auth, async (req): Promise<MarketStatus> => {
    const premium = effectivePlan(cfg, req.user) === 'premium';
    const day = todayIn(req.user.timezone);
    return { available: premium && !!cfg.anthropicApiKey, premium, limit: cfg.marketDailyLimit, remaining: remaining(req.user.id, day, cfg.marketDailyLimit) };
  });

  app.post('/study', { ...auth, config: { rateLimit: { max: cfg.env === 'test' ? 10_000 : 10, timeWindow: '1 minute' } } }, async (req): Promise<MarketJob> => {
    if (effectivePlan(cfg, req.user) !== 'premium') throw forbidden('El estudio de mercado es una función de Premium', 'premium_required');
    if (!cfg.anthropicApiKey) throw new AppError(503, 'market_unavailable', 'El estudio de mercado no está disponible ahora mismo. Inténtalo más tarde.');
    const { query } = marketStudyInput.parse(req.body);
    const userId = req.user.id;
    const day = todayIn(req.user.timezone);
    const lang = curLang();

    // Un estudio idéntico y reciente (de cualquier cuenta) se reutiliza: las noticias son las mismas y no gasta cupo ni búsquedas.
    const hit = cached(query, lang);
    if (hit) return { status: 'done', id: 'cache', study: hit, remaining: remaining(userId, day, cfg.marketDailyLimit), cached: true };

    const running = runningFor(userId);
    if (running) return { status: 'running', id: running };
    if (!take(userId, day, cfg.marketDailyLimit)) throw new AppError(429, 'market_daily_limit', 'Has llegado al límite de estudios de hoy. Mañana podrás hacer más.');

    const id = start(userId, query, lang, day, async () => {
      const r = await runStudy(cfg, query, day);
      // Si la IA no ha llegado a contestar no es culpa de la persona: se le devuelve el estudio.
      if ('issue' in r) give(userId, day);
      return r;
    });
    return { status: 'running', id };
  });

  app.get('/study/:id', auth, async (req): Promise<MarketJob> => {
    const { id } = req.params as { id: string };
    const job = get(req.user.id, id);
    if (!job) throw notFound('Ese estudio ya no está disponible. Vuelve a lanzarlo.');
    const left = remaining(req.user.id, job.day, cfg.marketDailyLimit);
    if (!job.result) return { status: 'running', id };
    if ('study' in job.result) return { status: 'done', id, study: job.result.study, remaining: left };
    return { status: 'error', id, issue: job.result.issue, remaining: left };
  });
}
