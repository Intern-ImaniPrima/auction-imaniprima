import { afterEach, describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';

import { OrderSpecificationSnapshot } from '../../core/models';
import { OrderSpecificationSnapshotPanel } from './order-specification-snapshot';

describe('OrderSpecificationSnapshotPanel', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('renders frozen request, listing, attribute, and schedule values', async () => {
    const snapshot: OrderSpecificationSnapshot = {
      version: 1,
      capturedAt: '2026-07-28T08:00:00.000Z',
      request: {
        id: 'request-1',
        categoryId: 'category-1',
        requestType: 'OTHER',
        title: 'Butuh venue rapat',
        startAt: '2026-08-01T01:00:00.000Z',
        endAt: '2026-08-01T05:00:00.000Z',
        maxBudget: 1500000,
        currency: 'IDR',
        status: 'ON_AUCTION',
        category: {
          id: 'category-1',
          name: 'Venue',
          slug: 'venue',
          durationUnit: 'hour',
          status: 'ACTIVE',
        },
        attributes: [
          {
            categoryAttributeId: 'request-capacity',
            label: 'Kapasitas minimum',
            isRequired: true,
            isFilterable: true,
            isActive: false,
            sortOrder: 1,
            attributeType: null,
            value: 20,
          },
        ],
      },
      listing: {
        id: 'listing-1',
        categoryId: 'category-1',
        name: 'Ruang Rapat Nusantara',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Jakarta Selatan',
        category: {
          id: 'category-1',
          name: 'Venue',
          slug: 'venue',
          durationUnit: 'hour',
          status: 'ACTIVE',
        },
        attributes: [
          {
            categoryAttributeId: 'listing-facilities',
            label: 'Fasilitas',
            isRequired: false,
            isFilterable: true,
            isActive: true,
            sortOrder: 1,
            attributeType: null,
            value: ['Proyektor', 'Wi-Fi'],
          },
        ],
      },
      availability: {
        id: 'availability-1',
        assetId: 'listing-1',
        startAt: '2026-08-01T01:00:00.000Z',
        endAt: '2026-08-01T05:00:00.000Z',
        priceAmount: 1000000,
        currency: 'IDR',
      },
    };

    await TestBed.configureTestingModule({
      imports: [OrderSpecificationSnapshotPanel],
    }).compileComponents();

    const fixture = TestBed.createComponent(OrderSpecificationSnapshotPanel);
    fixture.componentRef.setInput('snapshot', snapshot);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Spesifikasi saat transaksi');
    expect(text).toContain('Butuh venue rapat');
    expect(text).toContain('Kapasitas minimum');
    expect(text).toContain('Ruang Rapat Nusantara');
    expect(text).toContain('Proyektor, Wi-Fi');
    expect(text).toMatch(/IDR 1[,.]000[,.]000/);
  });

  it('does not render an empty legacy snapshot panel', async () => {
    await TestBed.configureTestingModule({
      imports: [OrderSpecificationSnapshotPanel],
    }).compileComponents();

    const fixture = TestBed.createComponent(OrderSpecificationSnapshotPanel);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.snapshot-panel')).toBeNull();
  });
});
