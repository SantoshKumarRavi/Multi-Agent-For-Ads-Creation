export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly kind: 'http' | 'unexpected' | 'connection') {
    super(message);
  }

  get retryable() {
    if (this.status === 401 || this.status === 403) return false;
    return this.kind !== 'http' || this.status === 408 || this.status === 429 || this.status >= 500;
  }
}

function responseError(status: number) {
  if (status === 401) return 'Your session has expired. Sign in again to continue.';
  if (status === 403) return 'You do not have access to this request.';
  if (status === 429) return 'The workspace is receiving too many requests. Try again shortly.';
  if (status >= 500) return 'The workspace service is temporarily unavailable. Try again shortly.';
  return 'The workspace received an unexpected response. Try again shortly.';
}

export async function api<T = any>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body != null && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const timeout = AbortSignal.timeout(25000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch('/api' + url, { credentials: 'include', cache: 'no-store', ...init, signal, headers });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError('Could not reach the workspace service. Try again shortly.', 0, 'connection');
  }

  const contentType = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json' && !contentType?.endsWith('+json')) {
    throw new ApiError(responseError(response.status), response.status, 'unexpected');
  }
  let data: any;
  try {
    data = await response.json();
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError(responseError(response.status), response.status, 'unexpected');
  }
  if (!response.ok) {
    let message = typeof data?.error === 'string' ? data.error.trim() : '';
    if (!message || message.startsWith('<')) message = responseError(response.status);
    throw new ApiError(message, response.status, 'http');
  }
  return data as T;
}

export function post(url: string, body: unknown = {}) {
  return api(url, { method: 'POST', body: JSON.stringify(body) });
}
