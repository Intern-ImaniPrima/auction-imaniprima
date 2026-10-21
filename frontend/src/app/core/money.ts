export const MAX_MONEY_MINOR = 99999999999999;

export function subtractMoney(left: number, right: number): number {
  return (Math.round(left * 100) - Math.round(right * 100)) / 100;
}

export function moneyMinorUnits(amount: number): number | null {
  if (!Number.isFinite(amount) || amount < 0) return null;
  const scaled = amount * 100;
  const minor = Math.round(scaled);
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(scaled)) * 2;
  return Number.isSafeInteger(minor) &&
    minor <= MAX_MONEY_MINOR &&
    Math.abs(scaled - minor) <= tolerance
    ? minor
    : null;
}
