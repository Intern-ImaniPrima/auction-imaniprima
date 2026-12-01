export function authReturnUrl(value: unknown, fallback: string): string {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    Array.from(value).some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  )
    return fallback;
  const path = value.split(/[?#]/, 1)[0];
  return path === '/auth' || path.startsWith('/auth/') || path === '/account/email-verification'
    ? fallback
    : value;
}

// Account-scoped, short-lived context survives opening an email in another tab.
// This stores only an internal route, never credentials or verification tokens.
export function rememberAuthReturnUrl(userId: string, value: unknown): void {
  const url = authReturnUrl(value, '');
  try {
    if (url) {
      localStorage.setItem(
        `imani.auth.continuation.${userId}`,
        JSON.stringify({ url, expiresAt: Date.now() + 24 * 60 * 60 * 1000 }),
      );
    } else {
      forgetAuthReturnUrl(userId);
    }
  } catch {
    // Storage may be disabled; the query parameter still preserves same-tab navigation.
  }
}

export function savedAuthReturnUrl(userId: string): string {
  try {
    const stored = JSON.parse(localStorage.getItem(`imani.auth.continuation.${userId}`) || 'null');
    if (stored && typeof stored.expiresAt === 'number' && stored.expiresAt > Date.now()) {
      return authReturnUrl(stored.url, '');
    }
    forgetAuthReturnUrl(userId);
  } catch {
    // Missing or malformed context is not an authentication failure.
  }
  return '';
}

export function forgetAuthReturnUrl(userId: string): void {
  try {
    localStorage.removeItem(`imani.auth.continuation.${userId}`);
  } catch {
    // Browser storage is optional.
  }
}
