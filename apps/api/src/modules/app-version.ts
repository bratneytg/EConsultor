/**
 * Última versión de la app de Android publicada. El CI sube junto al APK un `version.json` ({versionCode, versionName});
 * se lee de la misma carpeta que APK_URL y se recuerda un rato para no consultar a GitHub en cada apertura de la app.
 */
const OK_MS = 30 * 60_000;
const FAIL_MS = 5 * 60_000;
let cache: { url: string; at: number; ttl: number; latest: string | null } | undefined;

export const versionUrlFor = (apkUrl: string | undefined): string | null =>
  apkUrl && /\/econsultor\.apk(\?.*)?$/.test(apkUrl) ? apkUrl.replace(/\/econsultor\.apk(\?.*)?$/, '/version.json') : null;

export async function latestAndroidVersion(apkUrl: string | undefined, now = Date.now()): Promise<string | null> {
  const url = versionUrlFor(apkUrl);
  if (!url) return null;
  if (cache && cache.url === url && now - cache.at < cache.ttl) return cache.latest;
  let latest: string | null = null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), headers: { accept: 'application/json' } });
    if (res.ok) {
      const v = (await res.json()) as { versionName?: unknown };
      if (typeof v.versionName === 'string' && /^\d+(\.\d+){1,3}$/.test(v.versionName)) latest = v.versionName;
    }
  } catch { /* sin red o sin ese archivo: no hay aviso */ }
  cache = { url, at: now, ttl: latest ? OK_MS : FAIL_MS, latest };
  return latest;
}

export const _resetAppVersion = (): void => { cache = undefined; };
