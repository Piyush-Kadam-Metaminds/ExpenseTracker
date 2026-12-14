/** What signing in, registering and accepting an invite answer. With `step`, a code is still needed. */
export interface SignedIn {
  step?: 'APP' | 'EMAIL';
}

/** Goes on after the password: to the page wanted, or first to the one that asks for the code. */
export function enter({ step }: SignedIn, next: string | null): void {
  const to = safeNext(next);
  window.location.href = step ? `/verify?next=${encodeURIComponent(to)}` : to;
}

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
