import type { CaptureInfo, CaptureMode } from '@econsultor/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { dayShort } from '../lib/format';
import { t, tk } from '../lib/i18n';
import { captureApps, captureDisable, captureRebind, captureSelfTest, captureSendTest, captureSetApps, captureSetup, captureStatus, captureSupported, captureV2, isAndroidApp, openAppSettings, openBatterySettings, openNotificationAccess, type CaptureApp, type NativeCaptureStatus } from '../lib/native';
import { useCapture } from '../lib/queries';
import { Card } from './ui';
import { Icon } from './Icon';
import { useShell } from './Shell';

/** El token solo se ve al crearlo: se recuerda mientras la pestaña siga abierta para poder copiarlo en la guía. */
let shownToken: string | null = null;

const MODES: { id: CaptureMode; title: string; text: string }[] = [
  { id: 'smart', title: tk('Inteligente'), text: tk('Añade solo lo que reconoce (Mercadona, Netflix, Lidl…). Lo dudoso espera a que lo revises.') },
  { id: 'review', title: tk('Revisarlo todo'), text: tk('Nada se añade solo: cada pago espera en pendientes hasta que lo confirmes.') },
  { id: 'auto', title: tk('Automático'), text: tk('Lo añade todo al momento, con la mejor categoría que encuentre. Puedes corregirlo después.') },
];

function CopyLine({ value, label }: { value: string; label: string }) {
  const { toast } = useShell();
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); toast(t('Copiado')); } catch { toast(t('No se pudo copiar. Selecciónalo y cópialo a mano.')); }
  };
  return (
    <div className="copyline">
      <code aria-label={label}>{value}</code>
      <button type="button" className="btn" aria-label={t('Copiar {name}', { name: label })} onClick={copy}><Icon name="copy" size={18} /></button>
    </div>
  );
}

/** Captura automática de pagos: Atajo de iPhone (Wallet) y notificaciones de Android, sin conectar ningún banco. */
/** Qué ha pasado con el último aviso de banco que Android nos ha entregado. */
function lastText(n: NativeCaptureStatus): string {
  const l = n.last;
  if (!l || !l.outcome || !l.at) return t('Aún no he leído ningún aviso de tus apps de banco. Haz un pago pequeño o pulsa «Probar la lectura» y mira aquí qué pasa.');
  const when = new Date(l.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const day = new Date(l.at).toDateString() === new Date().toDateString() ? '' : ` ${dayShort(new Date(l.at).toISOString().slice(0, 10))}`;
  const app = l.label ?? '';
  switch (l.outcome) {
    case 'queued': return t('Último aviso leído: {app}, {when}. Enviado a tu servidor.', { app, when: when + day });
    case 'no_amount': return t('Último aviso leído: {app}, {when}. No traía ninguna cifra, así que no lo envié.', { app, when: when + day });
    case 'not_selected': return t('Último aviso: {app}, {when}. Esa app no está marcada abajo: actívala para que se lea.', { app, when: when + day });
    case 'not_configured': return t('Último aviso: {app}, {when}. Este teléfono no está vinculado a tu cuenta: vincúlalo en el paso 1.', { app, when: when + day });
    default: return t('Último aviso: {app}, {when}. Era un aviso agrupado o persistente y se descartó.', { app, when: when + day });
  }
}

/** Qué hizo tu servidor con el último aviso recibido. */
function serverText(n: NativeCaptureStatus): string {
  switch (n.lastStatus) {
    case 'pending': return t('Tu servidor lo recibió y lo dejó en pagos pendientes.');
    case 'added': return t('Tu servidor lo recibió y lo añadió a tus movimientos.');
    case 'duplicate': return t('Tu servidor lo recibió pero ya tenía ese pago, así que no lo repitió.');
    case 'ignored': return t('Tu servidor lo recibió pero no lo reconoció como un pago: lo verás abajo, en «Avisos que no he entendido».');
    default: return '';
  }
}

/** Si el último envío al servidor falló, qué hacer. */
function sendProblem(n: NativeCaptureStatus): string {
  const r = n.lastSend ?? '';
  if (!r || /^2\d\d$/.test(r)) return '';
  if (r === 'net') return t('No he podido conectar con tu servidor. Los avisos esperan en la cola y se reenviarán solos cuando haya conexión.');
  if (r === '401') return t('Tu servidor no reconoce el token de este teléfono: vincúlalo de nuevo en el paso 1.');
  if (r === '404') return t('Tu servidor aún no tiene la captura de pagos: actualízalo a la última versión.');
  return t('Tu servidor respondió con el error {code}. Los avisos esperan en la cola.', { code: r });
}

/** Un paso de la lista de comprobación: marca verde si está listo, y lo que falta si no. */
function Step({ ok, title, children }: { ok: boolean; title: string; children?: ReactNode }) {
  return (
    <div className="setting" style={{ alignItems: 'flex-start' }}>
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flex: 1, minWidth: 0 }}>
        <span aria-hidden="true" style={{ display: 'contents' }}><Icon name={ok ? 'check' : 'dots'} size={18} /></span>
        <div style={{ minWidth: 0 }}>
          <b>{title}<span className="sr-only">{ok ? ` — ${t('listo')}` : ` — ${t('pendiente')}`}</span></b>
          {children}
        </div>
      </div>
    </div>
  );
}

export function CaptureCard() {
  const { toast, openPending } = useShell();
  const qc = useQueryClient();
  const { data } = useCapture();
  const [token, setToken] = useState<string | null>(shownToken);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'revoke' | 'regen' | null>(null);
  const [error, setError] = useState('');
  const [apps, setApps] = useState<CaptureApp[]>([]);
  const [nat, setNat] = useState<NativeCaptureStatus | null>(null);
  const canNative = isAndroidApp() && captureSupported();
  const v2 = canNative && captureV2();
  const [testMsg, setTestMsg] = useState('');

  const setInfo = useCallback((i: CaptureInfo) => qc.setQueryData(['capture'], i), [qc]);
  const readNative = useCallback(() => { setApps(captureApps()); setNat(captureStatus()); }, []);
  useEffect(() => {
    if (!canNative || !data?.enabled) return;
    readNative();
    // Al volver de los ajustes de Android (donde se da el permiso) se vuelve a mirar, y mientras esta pantalla está abierta, cada pocos segundos.
    const on = () => document.visibilityState === 'visible' && readNative();
    document.addEventListener('visibilitychange', on);
    const timer = window.setInterval(on, 3000);
    return () => { document.removeEventListener('visibilitychange', on); window.clearInterval(timer); };
  }, [canNative, data?.enabled, readNative]);

  // Este teléfono está vinculado cuando guarda un token y es el mismo que tiene la cuenta.
  const linked = !!nat?.configured && !nat.authFailed && (!data?.tokenHint || nat.tokenHint === data.tokenHint);
  // Si el token recién creado sigue a la vista (esta sesión), se manda al teléfono sin más.
  useEffect(() => {
    if (canNative && token && nat && !linked) { captureSetup(window.location.origin, token); setTimeout(readNative, 300); }
  }, [canNative, token, nat, linked, readNative]);

  const create = async () => {
    setBusy(true); setError('');
    try {
      const r = await api<CaptureInfo & { token: string }>('/capture/token', { method: 'POST' });
      shownToken = r.token; setToken(r.token); setInfo(r); setConfirm(null);
      if (canNative) { captureSetup(window.location.origin, r.token); setTimeout(readNative, 300); }
    } catch (e) { setError(e instanceof ApiError ? e.message : t('No se pudo completar. Inténtalo de nuevo.')); } finally { setBusy(false); }
  };
  const revoke = async () => {
    setBusy(true); setError('');
    try {
      setInfo(await api<CaptureInfo>('/capture/token', { method: 'DELETE' }));
      shownToken = null; setToken(null); setConfirm(null);
      if (canNative) captureDisable();
      toast(t('Captura desactivada'));
    } catch (e) { setError(e instanceof ApiError ? e.message : t('No se pudo completar. Inténtalo de nuevo.')); } finally { setBusy(false); }
  };
  const setMode = async (mode: CaptureMode) => {
    setInfo(await api<CaptureInfo>('/capture/settings', { method: 'PUT', json: { mode } }));
  };
  const test = async () => {
    setBusy(true);
    try {
      setInfo(await api<CaptureInfo>('/capture/test', { method: 'POST' }));
      toast(t('Prueba enviada: la tienes en pagos pendientes.'));
      openPending();
    } catch (e) { toast(e instanceof ApiError ? e.message : t('No se pudo completar. Inténtalo de nuevo.')); } finally { setBusy(false); }
  };
  const probeNative = (kind: 'read' | 'send') => {
    setTestMsg('');
    if (kind === 'read') {
      if (!captureSelfTest()) { setTestMsg(t('Android no deja a EConsultor publicar avisos. Activa las notificaciones de la app en Ajustes → Aplicaciones → EConsultor → Notificaciones y vuelve a probar.')); return; }
      setTestMsg(t('Prueba lanzada: en unos segundos verás aquí si el servicio la ha leído y qué hizo tu servidor.'));
    } else {
      captureSendTest();
      setTestMsg(t('Prueba enviada: en unos segundos verás aquí la respuesta de tu servidor.'));
    }
    for (const ms of [1500, 4000, 8000]) setTimeout(() => { readNative(); void qc.invalidateQueries({ queryKey: ['capture'] }); }, ms);
  };
  const dropIgnored = async (id: string) => setInfo(await api<CaptureInfo>(`/capture/ignored/${id}`, { method: 'DELETE' }));
  const toggleApp = (pkg: string) => {
    const next = apps.map((a) => (a.pkg === pkg ? { ...a, on: !a.on } : a));
    setApps(next);
    captureSetApps(next.filter((a) => a.on).map((a) => a.pkg));
  };

  const endpoint = data?.endpoint ?? `${window.location.origin}/api/capture/in`;
  const tokenText = token ?? 'ecp_…';
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);

  if (!data) return <Card title={t('Captura automática de pagos')}><div className="loading-screen" style={{ minHeight: 120 }}><div className="pulse-dot" /></div></Card>;

  return (
    <>
      <Card title={t('Captura automática de pagos')} subtitle={t('Tus pagos con el móvil entran solos, sin conectar ningún banco: no importa cuál uses.')}>
        {!data.enabled ? (
          <>
            <p className="muted" style={{ marginTop: 0 }}>{t('En iPhone, un Atajo de Apple envía cada pago hecho con Apple Pay. En Android, la app lee el aviso que te manda tu banco o Google Wallet. Solo se envían los avisos de pago de las apps que elijas, y el servidor solo apunta el comercio y el importe.')}</p>
            <button className="btn btn-primary" disabled={busy} onClick={create}><Icon name="bolt" size={18} />{t('Activar captura de pagos')}</button>
          </>
        ) : (
          <>
            {token && (
              <div className="notice" role="status">
                <b>{t('Tu token personal')}</b>
                <div className="secret"><code aria-label={t('Token')}>{token}</code></div>
                <p style={{ margin: 0 }}>{t('Cópialo ahora: por seguridad no se volverá a mostrar completo. Solo sirve para añadir pagos pendientes; no puede leer nada de tu cuenta.')}</p>
              </div>
            )}
            <div className="setting">
              <div>
                <b>{t('Captura activada')}</b>
                <p>{t('Token terminado en {hint}.', { hint: data.tokenHint ?? '' })}{' '}{data.lastUsedAt ? t('Último aviso recibido: {day}.', { day: dayShort(data.lastUsedAt.slice(0, 10)) }) : t('Aún no ha llegado ningún aviso.')}</p>
              </div>
              <button className="btn" disabled={busy} onClick={test}>{t('Enviar una prueba')}</button>
            </div>
            {data.items.length > 0 && (
              <div className="setting">
                <div><b>{data.items.length === 1 ? t('1 pago pendiente') : t('{n} pagos pendientes', { n: data.items.length })}</b></div>
                <button className="btn btn-primary" onClick={openPending}>{t('Revisar')}</button>
              </div>
            )}

            <div className="field" style={{ marginTop: 14 }}>
              <span className="lbl">{t('¿Qué hacer con cada pago?')}</span>
              <div role="radiogroup" aria-label={t('Modo de captura')} style={{ display: 'grid', gap: 8 }}>
                {MODES.map((m) => (
                  <button key={m.id} type="button" role="radio" aria-checked={data.mode === m.id} className="mode-opt" onClick={() => setMode(m.id)}>
                    <span style={{ display: 'contents' }}><Icon name={data.mode === m.id ? 'check' : 'dots'} size={18} /></span>
                    <div><b>{t(m.title)}</b><span>{t(m.text)}</span></div>
                  </button>
                ))}
              </div>
              <span className="hint">{t('Los pagos en otra moneda siempre esperan a que escribas su importe en la tuya.')}</span>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
              {confirm === 'regen' ? <button className="btn" disabled={busy} onClick={create}>{t('Sí, generar uno nuevo (el anterior dejará de funcionar)')}</button> : <button className="btn" onClick={() => setConfirm('regen')}>{t('Generar un token nuevo')}</button>}
              {confirm === 'revoke' ? <button className="btn btn-ghost" disabled={busy} onClick={revoke}>{t('Sí, desactivar la captura')}</button> : <button className="btn btn-ghost" onClick={() => setConfirm('revoke')}>{t('Desactivar')}</button>}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
          </>
        )}
      </Card>

      {data.enabled && canNative && (
        <Card title={t('Android: avisos del banco y de Google Wallet')} subtitle={t('EConsultor lee solo las notificaciones de las apps que marques aquí. Sigue los pasos en orden: cada uno se marca solo cuando está listo.')}>
          {!v2 && (
            <div className="notice" role="alert" style={{ marginBottom: 12 }}>
              <b>{t('Tu app de Android está desactualizada')}</b>
              <p style={{ margin: '4px 0 0' }}>{t('Esta versión no trae las correcciones ni el diagnóstico de la captura. Descarga e instala la última (Ajustes → App para Android → Descargar); se instala encima sin perder nada.')}</p>
            </div>
          )}
          <Step ok={linked} title={t('1. Vincular este teléfono a tu cuenta')}>
            {linked ? <p>{t('Vinculado. Servidor: {url}.', { url: nat?.base ?? window.location.origin })}</p> : (
              <>
                <p>{nat?.authFailed
                  ? t('Tu servidor rechazó el token de este teléfono (se generó otro o se desactivó la captura). Vincúlalo de nuevo.')
                  : nat?.configured ? t('Este teléfono guarda un token antiguo que no es el de tu cuenta. Vincúlalo de nuevo.')
                  : t('Este teléfono todavía no tiene el token de tu cuenta, así que no envía nada. Vincúlalo para empezar.')}</p>
                <p className="hint">{t('Se crea un token nuevo: el anterior (por ejemplo el del Atajo del iPhone) dejará de funcionar.')}</p>
                <button className="btn btn-primary" disabled={busy} onClick={create}>{t('Vincular este teléfono')}</button>
              </>
            )}
          </Step>
          <Step ok={!!nat?.access} title={t('2. Permiso de acceso a las notificaciones')}>
            {nat?.access ? <p>{t('Concedido.')}</p> : (
              <>
                <p>{t('En la pantalla que se abre, activa «Acceso a notificaciones» para EConsultor.')}</p>
                <p className="hint">{t('Si el interruptor sale en gris o avisa de «ajuste restringido» (pasa con apps instaladas fuera de Google Play): pulsa «Info de la app», menú ⋮ arriba a la derecha → «Permitir ajustes restringidos», y vuelve a activarlo.')}</p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn btn-primary" onClick={openNotificationAccess}>{t('Dar acceso a las notificaciones')}</button>
                  <button className="btn" onClick={openAppSettings}>{t('Info de la app')}</button>
                </div>
              </>
            )}
          </Step>
          {v2 && (
            <Step ok={!!nat?.access && !!nat?.connected} title={t('3. Servicio de lectura conectado')}>
              {nat?.access && nat.connected ? <p>{t('Android tiene el servicio conectado y entrega avisos.')}</p> : !nat?.access ? <p>{t('Se conectará en cuanto des el permiso.')}</p> : (
                <>
                  <p>{t('Tienes el permiso, pero Android no ha conectado el servicio (a veces pasa tras instalar una versión nueva). Pulsa «Reconectar»; si sigue igual, desactiva y vuelve a activar el acceso a notificaciones.')}</p>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn btn-primary" onClick={() => { captureRebind(); setTimeout(readNative, 1500); }}>{t('Reconectar')}</button>
                    <button className="btn" onClick={openNotificationAccess}>{t('Abrir el permiso')}</button>
                  </div>
                </>
              )}
            </Step>
          )}
          <Step ok={(nat?.apps ?? apps.filter((a) => a.on).length) > 0} title={t('4. Elegir las apps que se leen')}>
            {apps.length === 0 ? <p>{t('No he encontrado apps de bancos en este teléfono. Si usas Google Wallet o tu banco, haz un pago pequeño: la app aparecerá aquí.')}</p> : apps.map((a) => (
              <div className="app-row" key={a.pkg}>
                <div><b>{a.label}</b>{!a.known && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{t('Otra app: actívala solo si es de un banco o de pagos.')}</p>}</div>
                <button type="button" role="switch" aria-checked={a.on} aria-label={t('Leer avisos de {name}', { name: a.label })} className="switch" onClick={() => toggleApp(a.pkg)} />
              </div>
            ))}
          </Step>
          {v2 && (
            <Step ok={!!nat?.battery} title={t('5. Batería sin restricciones (recomendado)')}>
              {nat?.battery ? <p>{t('Hecho: Android no cortará la lectura para ahorrar batería.')}</p> : (
                <>
                  <p>{t('Muchos móviles paran las apps que no usas y los avisos dejan de llegar. Permite que EConsultor funcione sin restricciones de batería.')}</p>
                  <button className="btn" onClick={openBatterySettings}>{t('Quitar restricciones de batería')}</button>
                </>
              )}
            </Step>
          )}

          <div className="notice" role="status" style={{ margin: '12px 0 8px' }}>
            <b>{t('Estado de la captura')}</b>
            {nat ? (
              <>
                <p style={{ margin: '4px 0 0' }}>{t('Enviados: {sent}. En cola sin conexión: {queued}.', { sent: nat.sent, queued: nat.queued })}</p>
                {v2 && nat.access && (nat.heard ?? 0) === 0 && <p style={{ margin: '4px 0 0' }}>{t('Android aún no ha entregado ningún aviso a la app. Si ya diste el permiso, desactívalo y vuélvelo a activar, y revisa el paso 5.')}</p>}
                {v2 && (nat.heard ?? 0) > 0 && nat.heardAt ? <p style={{ margin: '4px 0 0' }}>{t('Android ha entregado {n} avisos a la app; el último a las {when}.', { n: nat.heard ?? 0, when: new Date(nat.heardAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) })}</p> : null}
                {nat.configured && <p style={{ margin: '4px 0 0' }}>{lastText(nat)} {serverText(nat)}</p>}
                {sendProblem(nat) && <p style={{ margin: '4px 0 0' }}>{sendProblem(nat)}</p>}
              </>
            ) : <p style={{ margin: '4px 0 0' }}>{t('No consigo leer el estado de la app.')}</p>}
          </div>
          {v2 && (
            <>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button className="btn btn-primary" disabled={!linked || !nat?.access} onClick={() => probeNative('read')}>{t('Probar la lectura')}</button>
                <button className="btn" disabled={!linked} onClick={() => probeNative('send')}>{t('Probar solo el envío')}</button>
              </div>
              {testMsg && <p className="hint" role="status">{testMsg}</p>}
              <p className="hint">{t('«Probar la lectura» publica un aviso de ejemplo y comprueba todo el camino: permiso, servicio y servidor. «Probar solo el envío» comprueba solo el teléfono y el servidor. Las pruebas aparecen en pagos pendientes marcadas como prueba y no se guardan como movimientos.')}</p>
            </>
          )}
        </Card>
      )}

      {data.enabled && !canNative && (
        <Card title={ios ? t('iPhone: Atajo de Apple Pay') : t('Cómo conectar tu móvil')} subtitle={t('Cada vez que pagues con Apple Pay, el Atajo envía el comercio y el importe.')}>
          <p className="muted" style={{ marginTop: 0 }}>{t('Apple no deja instalar atajos que ejecuten acciones sin que los crees tú, así que son unos pasos de una sola vez (unos 3 minutos):')}</p>
          <ol className="guide">
            <li>{t('Abre la app Atajos → pestaña Automatización → «+» → Transacción.')}</li>
            <li>{t('Elige las tarjetas (o «cualquiera»), marca «Ejecutar inmediatamente» y pulsa Siguiente.')}</li>
            <li>{t('Añade la acción «Obtener contenido de la URL» y pega esta dirección:')}<CopyLine value={endpoint} label={t('dirección')} /></li>
            <li>{t('Toca «Mostrar más»: Método POST, Cuerpo de la solicitud: JSON. Añade estos campos de tipo Texto:')}
              <div className="notice" style={{ margin: '6px 0' }}>
                <code>token</code> = {token ? t('tu token (cópialo abajo)') : t('tu token personal (genera uno nuevo si no lo guardaste)')}<br />
                <code>source</code> = wallet<br />
                <code>merchant</code> = {t('variable «Comercio» (Merchant) de la entrada del atajo')}<br />
                <code>amount</code> = {t('variable «Importe» (Amount)')}
              </div>
              {token ? <CopyLine value={tokenText} label={t('token')} /> : null}
            </li>
            <li>{t('Pulsa Hecho. Haz un pago pequeño con Apple Pay para comprobarlo: el Atajo no pide confirmación.')}</li>
          </ol>
          <p className="hint" style={{ marginTop: 10 }}>{t('Solo cubre los pagos con Apple Pay en Wallet. Los de apps del banco, compras online y transferencias los captas con el extracto mensual. Si iOS no ejecuta la automatización alguna vez, ese pago llegará con el extracto y la importación evita duplicarlo.')}</p>
        </Card>
      )}

      {data.enabled && data.ignored.length > 0 && (
        <Card title={t('Avisos que no he entendido')} subtitle={t('Llegaron pero no parecían un pago (códigos, publicidad, saldos). Si alguno sí lo era, escríbenos desde «Reportar un fallo».')}
          actions={<button className="chip-btn" onClick={() => dropIgnored('all')}>{t('Borrar todos')}</button>}>
          {data.ignored.map((g) => (
            <div className="ignored-row" key={g.id}>
              <div><p>{g.text}</p><small>{dayShort(g.at.slice(0, 10))}{g.from ? ` · ${g.from}` : ''}</small></div>
              <button className="chip-btn" aria-label={t('Borrar este aviso')} onClick={() => dropIgnored(g.id)}><Icon name="x" size={14} /></button>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}
