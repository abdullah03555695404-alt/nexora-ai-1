export function buildApiHeaders(
  authToken?: string | null,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    ...(extra || {}),
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  return headers;
}

export function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  authToken?: string | null
): Promise<Response> {
  const baseHeaders = buildApiHeaders(authToken);
  const incoming =
    init.headers instanceof Headers
      ? Object.fromEntries(init.headers.entries())
      : Array.isArray(init.headers)
        ? Object.fromEntries(init.headers)
        : (init.headers as Record<string, string> | undefined) || {};

  return fetch(input, {
    ...init,
    credentials: 'include',
    headers: {
      ...baseHeaders,
      ...incoming,
    },
  });
}
