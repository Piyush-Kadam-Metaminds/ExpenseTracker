/** Where browsers' push services live: Chrome and others, Firefox, Safari and Edge. */
const HOSTS = [/^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];

/**
 * The API sends requests to this address, and it comes from the browser, so only the known push
 * services are allowed. Anything else could point the API at machines inside its own network.
 *
 * web-push reads the address with Node's older url.parse(), which ends the host at characters such
 * as ' and ; where URL does not. So only an address both read the same way passes.
 */
export function isPushEndpoint(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 1000) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const plain = url.href === value && /^[a-z0-9.-]+$/.test(url.hostname);
  return plain && url.protocol === 'https:' && url.port === '' && url.username === '' && url.password === '' && HOSTS.some((h) => h.test(url.hostname));
}

const bytes = (value: unknown) => (typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}=*$/.test(value) ? Buffer.from(value, 'base64url') : undefined);

/** An uncompressed P-256 point. */
export function isPublicKey(value: unknown): boolean {
  const b = bytes(value);
  return b?.length === 65 && b[0] === 4;
}

export const isAuthSecret = (value: unknown) => bytes(value)?.length === 16;

const BROWSERS: [RegExp, string][] = [
  [/Edg/, 'Edge'],
  [/OPR\//, 'Opera'],
  [/SamsungBrowser/, 'Samsung Internet'],
  [/Firefox|FxiOS/, 'Firefox'],
  [/Chrome|CriOS/, 'Chrome'],
  [/Safari/, 'Safari'],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X/, 'Mac'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

/** "Chrome on Android", so people can tell their devices apart. */
export function deviceLabel(userAgent = ''): string {
  const find = (list: [RegExp, string][]) => list.find(([pattern]) => pattern.test(userAgent))?.[1];
  const system = find(SYSTEMS);
  return `${find(BROWSERS) ?? 'Browser'}${system ? ` on ${system}` : ''}`;
}
