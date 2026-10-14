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
