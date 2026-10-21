export interface RegionAddress {
  provinceCode: string;
  regencyCode: string;
  districtCode: string;
  villageCode: string;
  province?: string;
  regency?: string;
  district?: string;
  village?: string;
  street: string;
}

export function storedAddress(metadata?: Record<string, unknown> | null): RegionAddress | null {
  const value = metadata?.['address'];
  if (!value || typeof value !== 'object') return null;
  const address = value as Partial<RegionAddress>;
  return address.provinceCode &&
    address.regencyCode &&
    address.districtCode &&
    address.villageCode &&
    typeof address.street === 'string'
    ? (address as RegionAddress)
    : null;
}

export function regionAddressLabel(address: RegionAddress): string {
  return [address.village, address.district, address.regency]
    .filter(Boolean)
    .join(', ')
    .slice(0, 180);
}

// Use only on authorized transaction views; public discovery keeps its area label.
export function transactionAddress(
  metadata?: Record<string, unknown> | null,
  fallback = '',
): string {
  const address = storedAddress(metadata);
  if (!address) return fallback || 'Belum dicantumkan';
  const area = [address.village, address.district, address.regency, address.province]
    .filter(Boolean)
    .join(', ');
  return [address.street.trim(), area || fallback].filter(Boolean).join(', ');
}
