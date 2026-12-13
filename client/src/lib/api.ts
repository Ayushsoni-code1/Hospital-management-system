export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let cachedCsrfToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;

function readCsrfCookie(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.split('; ').find((row) => row.startsWith('clinic_csrf_token='));
  if (!match) return null;
  return decodeURIComponent(match.slice('clinic_csrf_token='.length));
}

export function setClientCsrfToken(token: string | null): void {
  cachedCsrfToken = token;
}

export async function ensureCsrfToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    if (cachedCsrfToken) return cachedCsrfToken;
    const fromCookie = readCsrfCookie();
    if (fromCookie) {
      cachedCsrfToken = fromCookie;
      return fromCookie;
    }
  }
  const response = await fetch('/api/auth/csrf', {
    method: 'GET',
    credentials: 'include',
  });
  if (!response.ok) {
    throw new ApiError(response.status, 'CSRF_FETCH_FAILED', 'Failed to obtain CSRF token');
  }
  const data = (await response.json()) as { csrfToken: string };
  cachedCsrfToken = data.csrfToken;
  return data.csrfToken;
}

async function attemptTokenRefresh(): Promise<boolean> {
  if (refreshInFlight) {
    return refreshInFlight;
  }
  refreshInFlight = (async () => {
    try {
      const csrf = await ensureCsrfToken();
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-CSRF-Token': csrf,
        },
      });
      if (!res.ok) {
        return false;
      }
      const data = (await res.json()) as { csrfToken?: string };
      if (data.csrfToken) {
        cachedCsrfToken = data.csrfToken;
      }
      return true;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

export async function refreshAuthSession(): Promise<boolean> {
  return attemptTokenRefresh();
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const NO_REFRESH_PATHS = new Set(['/api/auth/login', '/api/auth/refresh', '/api/auth/logout']);

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipRetry?: boolean } = {},
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const headers = new Headers(options.headers);

  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (MUTATING_METHODS.has(method)) {
    const csrfToken = await ensureCsrfToken();
    headers.set('X-CSRF-Token', csrfToken);
  }

  const response = await fetch(path, {
    ...options,
    method,
    headers,
    credentials: 'include',
  });

  if (response.ok) {
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  }

  let errorPayload: { error?: { code?: string; message?: string; details?: unknown } } = {};
  try {
    errorPayload = (await response.json()) as typeof errorPayload;
  } catch {
    // Non-JSON response
  }

  const errorCode = errorPayload.error?.code ?? 'HTTP_ERROR';
  const errorMessage = errorPayload.error?.message ?? response.statusText ?? 'Request failed';

  if (
    response.status === 403 &&
    errorCode === 'CSRF_INVALID' &&
    !options.skipRetry &&
    MUTATING_METHODS.has(method)
  ) {
    cachedCsrfToken = null;
    await ensureCsrfToken(true);
    return apiFetch<T>(path, { ...options, skipRetry: true });
  }

  if (response.status === 401 && !options.skipRetry && !NO_REFRESH_PATHS.has(path)) {
    const refreshed = await attemptTokenRefresh();
    if (refreshed) {
      return apiFetch<T>(path, { ...options, skipRetry: true });
    }
  }

  throw new ApiError(response.status, errorCode, errorMessage, errorPayload.error?.details);
}
