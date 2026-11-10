import { Asset } from './models';
import { REGION_POINTS } from './region-points';

// A listing is placed on the map at the administrative centre of its regency/city (or province),
// never at the street address: public discovery only shows the area, as the catalog card does.
export interface ListingArea {
  code: string;
  name: string;
  lat: number;
  lon: number;
}

type LocatableAsset = Pick<Asset, 'baseLocation' | 'metadata'>;

interface NamedRegion {
  code: string;
  core: string;
  kind: 'KOTA' | 'KABUPATEN' | 'PROVINSI';
}

const REGION_PREFIX =
  /^(kota administrasi|kabupaten administrasi|kabupaten|kota|daerah khusus ibukota|daerah istimewa|daerah khusus)\s+/;

let namedRegions: NamedRegion[] | null = null;

export function regionArea(code: string | null | undefined): ListingArea | null {
  const point = code ? REGION_POINTS[code] : undefined;
  if (!point) return null;
  const [name, lat, lon] = point;
  return { code: code as string, name: areaDisplayName(name), lat, lon };
}

// "Kota Administrasi Jakarta Selatan" reads as "Jakarta Selatan"; Kota/Kabupaten stay because
// they tell apart places with the same name (Kota Bekasi, Kabupaten Bekasi).
export function areaDisplayName(name: string): string {
  return name.replace(/^(Kota|Kabupaten) Administrasi /, '');
}

export function listingArea(asset: LocatableAsset): ListingArea | null {
  const address = asset.metadata?.['address'];
  if (address && typeof address === 'object') {
    const { regencyCode, provinceCode } = address as Record<string, unknown>;
    const area =
      regionArea(typeof regencyCode === 'string' ? regencyCode : null) ||
      regionArea(typeof provinceCode === 'string' ? provinceCode : null);
    if (area) return area;
  }
  return areaFromLabel(asset.baseLocation);
}

// Older listings only have a free-text location such as "Cikarang, Kabupaten Bekasi". Match the
// longest regency/city name in it; fall back to a province name ("Jakarta").
export function areaFromLabel(label: string | null | undefined): ListingArea | null {
  const text = ` ${normalize(label || '')} `;
  if (text.trim() === '') return null;

  let best: NamedRegion | null = null;
  for (const region of regions()) {
    if (!text.includes(` ${region.core} `)) continue;
    if (!best || rank(region, text) > rank(best, text)) best = region;
  }
  return best ? regionArea(best.code) : null;
}

function rank(region: NamedRegion, text: string): number {
  if (region.kind === 'PROVINSI') return region.core.length;
  // Regencies always beat provinces. An explicit "Kabupaten X" in the label picks the regency
  // over the city of the same name; otherwise the city wins.
  const explicitRegency =
    text.includes(` kabupaten ${region.core} `) || text.includes(` kab ${region.core} `);
  const kindScore = region.kind === 'KABUPATEN' ? (explicitRegency ? 2 : 0) : 1;
  return 1000 + region.core.length * 10 + kindScore;
}

function regions(): NamedRegion[] {
  namedRegions ??= Object.entries(REGION_POINTS).map(([code, [name]]) => {
    const lower = normalize(name);
    return {
      code,
      core: lower.replace(REGION_PREFIX, ''),
      kind: !code.includes('.') ? 'PROVINSI' : lower.startsWith('kota') ? 'KOTA' : 'KABUPATEN',
    };
  });
  return namedRegions;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
