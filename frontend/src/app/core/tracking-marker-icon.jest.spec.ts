import { describe, expect, it } from '@jest/globals';
import { Icon } from 'ol/style';

import { drawTrackingVehicleIcon, resolveTrackingVehicleKind } from './tracking-marker-icon';

describe('tracking-marker-icon', () => {
  it('resolves ship icon for maritime categories and vessel names including Kapal Kargo', () => {
    expect(
      resolveTrackingVehicleKind({
        categorySlug: 'sewa-kapal',
        categoryName: 'Sewa Kapal',
        assetName: 'Kapal Kargo 1.000 DWT - Dumai',
      }),
    ).toBe('ship');

    expect(
      resolveTrackingVehicleKind({
        assetName: 'Tongkang 230 Kaki - Pontianak',
      }),
    ).toBe('ship');
  });

  it('resolves truck icon for truck and road-freight categories and names', () => {
    expect(
      resolveTrackingVehicleKind({
        categorySlug: 'sewa-truk',
        categoryName: 'Sewa Truk',
        assetName: 'Truk Wingbox Isuzu Forward 8 Ton - Surabaya',
      }),
    ).toBe('truck');

    expect(
      resolveTrackingVehicleKind({
        categorySlug: 'cargo',
        categoryName: 'Cargo',
        assetName: 'Cargo Paket',
      }),
    ).toBe('truck');
  });

  it('falls back to default for generic non-ship non-truck moving categories', () => {
    expect(
      resolveTrackingVehicleKind({
        categorySlug: 'sewa-genset',
        categoryName: 'Sewa Genset',
        assetName: 'Genset Silent 100 kVA',
      }),
    ).toBe('default');
  });

  it('produces an OpenLayers Icon for ship, truck, and default markers', () => {
    for (const kind of ['ship', 'truck', 'default'] as const) {
      const icon = drawTrackingVehicleIcon({
        kind,
        fill: '#142421',
        stroke: '#ffffff',
        iconColor: '#ffffff',
        size: 30,
      });
      expect(icon).toBeInstanceOf(Icon);
    }
  });
});
