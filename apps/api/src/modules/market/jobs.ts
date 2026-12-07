import { randomUUID } from 'node:crypto';
import type { MarketStudy } from '@econsultor/shared';
import type { StudyResult } from './study.js';

/**
 * Los estudios tardan (la IA busca en internet), más de lo que aguantan algunos proxys con una sola petición:
 * se lanzan en segundo plano y la pantalla pregunta cada pocos segundos. Todo en memoria: un reinicio los borra.
 */
interface Job { userId: string; query: string; startedAt: number; result?: StudyResult; day: string }
const jobs = new Map<string, Job>();
const cache = new Map<string, { at: number; study: MarketStudy }>();
const JOB_TTL = 30 * 60_000;
const CACHE_TTL = 30 * 60_000;

const norm = (q: string, lang: string): string => `${lang}|${q.toLowerCase().replace(/\s+/g, ' ').trim()}`;

function sweep(now: number): void {
  for (const [k, j] of jobs) if (now - j.startedAt > JOB_TTL) jobs.delete(k);
  for (const [k, c] of cache) if (now - c.at > CACHE_TTL) cache.delete(k);
}

export const cached = (query: string, lang: string, now = Date.now()): MarketStudy | undefined => {
  sweep(now);
  return cache.get(norm(query, lang))?.study;
};

/** Cuántos estudios tiene en marcha esa cuenta (solo se permite uno a la vez). */
export const runningFor = (userId: string): string | undefined => {
  for (const [id, j] of jobs) if (j.userId === userId && !j.result) return id;
  return undefined;
};

export function start(userId: string, query: string, lang: string, day: string, run: () => Promise<StudyResult>, now = Date.now()): string {
  sweep(now);
  const id = randomUUID();
  const job: Job = { userId, query, startedAt: now, day };
  jobs.set(id, job);
  void run()
    .catch((): StudyResult => ({ issue: 'busy' }))
    .then((r) => {
      job.result = r;
      if ('study' in r) cache.set(norm(query, lang), { at: Date.now(), study: r.study });
    });
  return id;
}

export const get = (userId: string, id: string): Job | undefined => {
  const j = jobs.get(id);
  return j && j.userId === userId ? j : undefined;
};

export const _reset = (): void => { jobs.clear(); cache.clear(); };
