declare module 'geoip-country' {
  interface Resultado {
    /** Código ISO 3166-1 de dos letras. */
    country: string;
    name?: string;
    continent?: string;
  }
  const geoip: { lookup(ip: string): Resultado | null };
  export default geoip;
}
