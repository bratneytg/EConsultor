/**
 * País de una dirección IP, para el panel.
 *
 * Se resuelve SIN salir del servidor: `geoip-country` trae su propia tabla (MaxMind GeoLite2, solo países,
 * unos 8 MB) y no consulta ningún servicio externo, así que las IP de las personas no se envían a nadie.
 * La tabla se actualiza con la librería (`npm update geoip-country`); es aproximada: una VPN, una red
 * móvil o una empresa pueden aparecer en otro país.
 *
 * Devuelve:
 *  - un código ISO de dos letras («DE», «ES»…),
 *  - `LAN` si es una dirección privada o local (127.x, 10.x, 192.168.x, 100.64/10 de Tailscale…). Si TODAS las
 *    cuentas salen como `LAN`, la app no está viendo la IP real: falta activar TRUST_PROXY,
 *  - `null` si no es una IP válida o la tabla no la conoce.
 */
import { isIP } from 'node:net';
import geoip from 'geoip-country';

export const PAIS_LOCAL = 'LAN';

function esPrivadaV4(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT, también lo usa Tailscale
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function normalizar(ip: string): string {
  let r = ip.trim().replace(/^\[|\]$/g, '').split('%')[0]!; // sin corchetes ni zona (fe80::1%eth0)
  const mapeada = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(r); // IPv4 dentro de IPv6
  if (mapeada) r = mapeada[1]!;
  return r;
}

export function paisDeIp(ip: string | undefined | null): string | null {
  if (!ip) return null;
  const limpia = normalizar(ip);
  const version = isIP(limpia);
  if (!version) return null;
  if (version === 4 ? esPrivadaV4(limpia) : /^(?:::1?$|f[cd][0-9a-f]{2}:|fe[89ab][0-9a-f]:)/i.test(limpia)) return PAIS_LOCAL;
  try {
    return geoip.lookup(limpia)?.country ?? null;
  } catch {
    return null;
  }
}
