/**
 * Only a path on this site is allowed as a post-login destination. Parsing with URL catches
 * tricks a prefix check misses, such as "/\t/evil.com", which browsers read as //evil.com.
 */
export function safeNext(next: string | null): string {
  if (!next || typeof window === 'undefined') return '/expenses';
  try {
    const url = new URL(next, window.location.origin);
    if (url.origin !== window.location.origin) return '/expenses';
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return '/expenses';
  }
}
