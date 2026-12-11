/** Only same-site paths are allowed as a post-login destination (no //evil.com, no absolute URLs). */
export function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/expenses';
}
