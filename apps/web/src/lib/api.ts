export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** The rest of the API's answer, for a page that shows more than the message. */
    public readonly data: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

type Body = Record<string, unknown> | FormData | undefined;

/** Calls the API through the same-origin /api proxy. Throws ApiError with the API's message. */
export async function api<T>(path: string, init: { method?: string; body?: Body; signal?: AbortSignal } = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: init.body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: init.body ? (isForm ? (init.body as FormData) : JSON.stringify(init.body)) : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
    signal: init.signal,
  });

  // Elsewhere under /auth a 401 is the answer to a form on the page.
  if (res.status === 401 && typeof window !== 'undefined' && (path === '/auth/me' || !path.startsWith('/auth/'))) {
    window.location.href = `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let data: Record<string, unknown> & { message?: string | string[] } = {};
    try {
      data = (await res.json()) as typeof data;
      if (data.message) message = Array.isArray(data.message) ? data.message.join('. ') : data.message;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, message, data);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');
