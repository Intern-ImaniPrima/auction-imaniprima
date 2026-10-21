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
  return path === '/auth' || path.startsWith('/auth/') ? fallback : value;
}
