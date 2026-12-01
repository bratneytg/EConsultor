import { afterEach, describe, expect, it, vi } from 'vitest';
import { _resetAppVersion, latestAndroidVersion, versionUrlFor } from '../src/modules/app-version.js';

const APK = 'https://github.com/o/r/releases/download/android-latest/econsultor.apk';

describe('última versión de la app de Android', () => {
  afterEach(() => { vi.unstubAllGlobals(); _resetAppVersion(); });

  it('el archivo de versión está junto al APK; con otra dirección no hay aviso', () => {
    expect(versionUrlFor(APK)).toBe('https://github.com/o/r/releases/download/android-latest/version.json');
    expect(versionUrlFor('https://ejemplo.com/descargas/app.apk')).toBeNull();
    expect(versionUrlFor(undefined)).toBeNull();
  });

  it('lee la versión, la recuerda y no se fía de datos raros', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ versionCode: 7, versionName: '1.0.7' })));
    vi.stubGlobal('fetch', f);
    expect(await latestAndroidVersion(APK, 1_000)).toBe('1.0.7');
    expect(await latestAndroidVersion(APK, 2_000)).toBe('1.0.7');
    expect(f).toHaveBeenCalledTimes(1);
    _resetAppVersion();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ versionName: '<script>' }))));
    expect(await latestAndroidVersion(APK, 1_000)).toBeNull();
  });

  it('si falla la red devuelve null y no insiste durante unos minutos', async () => {
    const f = vi.fn(async () => { throw new Error('sin red'); });
    vi.stubGlobal('fetch', f);
    expect(await latestAndroidVersion(APK, 1_000)).toBeNull();
    expect(await latestAndroidVersion(APK, 60_000)).toBeNull();
    expect(f).toHaveBeenCalledTimes(1);
    expect(await latestAndroidVersion(APK, 400_000)).toBeNull();
    expect(f).toHaveBeenCalledTimes(2);
  });
});
