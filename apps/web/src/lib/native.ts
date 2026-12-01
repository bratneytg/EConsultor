/**
 * Puente con la app de Android (WebView). En el navegador `window.EConsultorAndroid` no existe y
 * todo esto es inofensivo. La app nativa programa el aviso diario con el reloj del sistema, así que
 * funciona aunque la web no esté abierta y sin depender de Web Push.
 */
interface AndroidBridge {
  setReminder(enabled: boolean, hhmm: string): void;
  appVersion(): string;
  setBars?(dark: boolean): void;
  /** Mantiene la pantalla encendida (p. ej. mientras se analiza un extracto). Solo en versiones nuevas de la app. */
  keepScreenOn?(on: boolean): void;
  saveTextFile?(name: string, mime: string, content: string): void;
  /** Guarda un archivo binario (PDF) en Descargas; `base64` es su contenido. Solo en versiones nuevas de la app. */
  saveBinaryFile?(name: string, mime: string, base64: string): void;
  /** Huella nativa (BiometricPrompt + Keystore). Solo en versiones nuevas de la app. */
  biometricAvailable?(): boolean;
  biometricInfo?(): string;
  biometricEnroll?(cb: string, userId: string, id: string, secret: string, title: string, subtitle: string, cancel: string): void;
  biometricLogin?(cb: string, title: string, subtitle: string, cancel: string): void;
  biometricForget?(): void;
  // Captura de pagos desde las notificaciones del teléfono (solo en versiones nuevas de la app).
  /** Guarda el servidor y el token personal y empieza a enviar los avisos de las apps elegidas. */
  captureSetup?(baseUrl: string, token: string): void;
  /** JSON `[{pkg,label,on,known}]`: apps con notificaciones que pueden ser de un banco o cartera. */
  captureApps?(): string;
  captureSetApps?(pkgsJson: string): void;
  /** JSON `{access:boolean, configured:boolean, queued:number, sent:number}`. */
  captureStatus?(): string;
  openNotificationAccess?(): void;
  captureDisable?(): void;
  /** 2 = trae diagnóstico, pruebas y reenvío automático. Las versiones antiguas no tienen esta función. */
  captureVersion?(): number;
  /** Aviso de prueba directo al servidor (sin pasar por Android). */
  captureSendTest?(): void;
  /** Aviso de prueba que debe leer el servicio de notificaciones. false si Android no deja publicarlo. */
  captureSelfTest?(): boolean;
  captureRebind?(): void;
  openAppSettings?(): void;
  openBatterySettings?(): void;
}
declare global {
  interface Window { EConsultorAndroid?: AndroidBridge; __ecBio?: (cb: string, ok: boolean, data: string) => void }
}

export const native = (): AndroidBridge | null => (typeof window !== 'undefined' ? window.EConsultorAndroid ?? null : null);
export const isAndroidApp = (): boolean => !!native();
export const platformName = (): string => (isAndroidApp() ? 'android' : isIOSWeb() ? 'ios-web' : 'web');
export const appVersion = (): string => { try { return native()?.appVersion() ?? 'web'; } catch { return 'web'; } };

function isIOSWeb(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

export function syncNativeReminder(enabled: boolean, time: string): void {
  try { native()?.setReminder(enabled, time); } catch { /* sin puente: nada que hacer */ }
}

/** Guarda un archivo de texto: en la app de Android va a Descargas; en el navegador, descarga normal. */
export function saveTextFile(name: string, mime: string, content: string): void {
  const n = native();
  if (n?.saveTextFile) { n.saveTextFile(name, mime, content); return; }
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  URL.revokeObjectURL(url);
}

/** Guarda un archivo binario (el informe en PDF): en la app de Android va a Descargas; en el navegador, descarga normal. */
export async function saveBlobFile(name: string, blob: Blob): Promise<void> {
  const n = native();
  if (n?.saveBinaryFile) {
    const base64 = await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
    n.saveBinaryFile(name, blob.type || 'application/pdf', base64);
    return;
  }
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Mantiene las barras del sistema de Android a juego con el tema claro/oscuro de la web. */
export function watchNativeBars(): void {
  const n = native();
  if (!n?.setBars) return;
  const push = () => { try { n.setBars?.(document.documentElement.dataset.theme !== 'light'); } catch { /* sin puente */ } };
  push();
  new MutationObserver(push).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}

// ───────── Huella nativa de la app de Android ─────────
// El WebView de Android no admite WebAuthn, así que la huella la gestiona la app (BiometricPrompt).

/** ¿Esta versión de la app sabe pedir la huella y el teléfono tiene una registrada? */
export function nativeBiometricAvailable(): boolean {
  try { return !!native()?.biometricAvailable?.(); } catch { return false; }
}
/** ¿La app es de una versión antigua, sin huella? (para avisar de que hay que actualizarla). */
export const nativeBiometricSupported = (): boolean => typeof native()?.biometricAvailable === 'function';

/** Datos no secretos del dispositivo ya activado: `{ userId, id }`, o null. */
export function nativeBiometricInfo(): { userId: string; id: string } | null {
  try {
    const raw = native()?.biometricInfo?.();
    const v = raw ? (JSON.parse(raw) as { userId?: string; id?: string }) : null;
    return v?.userId && v.id ? { userId: v.userId, id: v.id } : null;
  } catch { return null; }
}
export const nativeBiometricForget = (): void => { try { native()?.biometricForget?.(); } catch { /* nada */ } };

type Pending = { resolve: (data: string) => void; reject: (reason: string) => void };
const pending = new Map<string, Pending>();
function ensureCallback(): void {
  window.__ecBio = (cb, ok, data) => {
    const p = pending.get(cb);
    pending.delete(cb);
    if (p) ok ? p.resolve(data) : p.reject(data);
  };
}
function call(start: (cb: string) => void): Promise<string> {
  ensureCallback();
  const cb = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return new Promise((resolve, reject) => {
    pending.set(cb, { resolve, reject });
    try { start(cb); } catch (e) { pending.delete(cb); reject(String((e as Error)?.message ?? e)); }
  });
}
export interface BioText { title: string; subtitle: string; cancel: string }
/** Pide la huella y guarda el secreto protegido por ella. Rechaza con 'cancel' si la persona canceló. */
export const nativeBiometricEnroll = (userId: string, id: string, secret: string, tx: BioText): Promise<string> =>
  call((cb) => native()!.biometricEnroll!(cb, userId, id, secret, tx.title, tx.subtitle, tx.cancel));
/** Pide la huella y devuelve `{ userId, id, secret }` en JSON. */
export const nativeBiometricLogin = (tx: BioText): Promise<string> => call((cb) => native()!.biometricLogin!(cb, tx.title, tx.subtitle, tx.cancel));

// ───────── Captura de pagos (notificaciones) ─────────
export interface CaptureApp { pkg: string; label: string; on: boolean; known: boolean }
export interface NativeCaptureStatus {
  access: boolean; configured: boolean; queued: number; sent: number;
  /** El servidor rechazó el token de este teléfono (401): hay que vincularlo de nuevo. */
  authFailed?: boolean;
  /** Últimas 4 letras del token guardado en el teléfono, para compararlas con el de la cuenta. */
  tokenHint?: string;
  /** Servidor al que envía este teléfono. */
  base?: string;
  /** El servicio de lectura está conectado ahora mismo y desde cuándo. */
  connected?: boolean; connectedAt?: number;
  /** Cuántos avisos (de cualquier app) ha entregado Android al servicio y cuándo fue el último; no se guarda su contenido. */
  heard?: number; heardAt?: number;
  /** Apps marcadas para leer. */
  apps?: number;
  /** La app está libre de restricciones de batería. */
  battery?: boolean;
  /** Último aviso de una app de banco entregado por Android y qué pasó con él. */
  last?: { pkg?: string; label?: string; at?: number; outcome?: 'queued' | 'no_amount' | 'not_selected' | 'filtered' | 'not_configured' };
  /** Resultado del último intento de envío al servidor: código HTTP o «net». */
  lastSend?: string; lastSendAt?: number;
  /** Lo que hizo el servidor con el último aviso: added, pending, ignored, duplicate… */
  lastStatus?: string;
}

/** ¿Esta versión de la app puede leer notificaciones de pago? */
export const captureSupported = (): boolean => typeof native()?.captureSetup === 'function';
export function captureSetup(baseUrl: string, token: string): void { try { native()?.captureSetup?.(baseUrl, token); } catch { /* sin puente */ } }
export function captureApps(): CaptureApp[] {
  try { const v = JSON.parse(native()?.captureApps?.() ?? '[]') as CaptureApp[]; return Array.isArray(v) ? v : []; } catch { return []; }
}
export function captureSetApps(pkgs: string[]): void { try { native()?.captureSetApps?.(JSON.stringify(pkgs)); } catch { /* sin puente */ } }
export function captureStatus(): NativeCaptureStatus | null {
  try { const raw = native()?.captureStatus?.(); return raw ? (JSON.parse(raw) as NativeCaptureStatus) : null; } catch { return null; }
}
export function openNotificationAccess(): void { try { native()?.openNotificationAccess?.(); } catch { /* sin puente */ } }
export function captureDisable(): void { try { native()?.captureDisable?.(); } catch { /* sin puente */ } }

/** ¿Esta versión de la app trae el diagnóstico y las pruebas? */
export const captureV2 = (): boolean => typeof native()?.captureVersion === 'function';
export function captureSendTest(): void { try { native()?.captureSendTest?.(); } catch { /* sin puente */ } }
export function captureSelfTest(): boolean { try { return native()?.captureSelfTest?.() ?? false; } catch { return false; } }
export function captureRebind(): void { try { native()?.captureRebind?.(); } catch { /* sin puente */ } }
export function openAppSettings(): void { try { native()?.openAppSettings?.(); } catch { /* sin puente */ } }
export function openBatterySettings(): void { try { native()?.openBatterySettings?.(); } catch { /* sin puente */ } }
