import { afterEach, describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';

import { OrderSpecificationSnapshot } from '../../core/models';
import { OrderSpecificationSnapshotPanel } from './order-specification-snapshot';

describe('OrderSpecificationSnapshotPanel', () => {
  it('uses frozen option labels rather than raw enum codes', async () => {
    await TestBed.configureTestingModule({
      imports: [OrderSpecificationSnapshotPanel],
    }).compileComponents();
    const fixture = TestBed.createComponent(OrderSpecificationSnapshotPanel);
    expect(
      fixture.componentInstance.formatValue('MEETING_ROOM', {
        labels: { MEETING_ROOM: 'Ruang rapat saat transaksi' },
      }),
    ).toBe('Ruang rapat saat transaksi');
  });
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
    expect(text).toMatch(/Rp1.000.000/);

    fixture.componentRef.setInput('snapshot', {
      ...snapshot,
      offer: {
        version: 1,
        listingName: 'Ruang Rapat Nusantara',
        attributes: [
          {
            categoryAttributeId: 'request-capacity',
            label: 'Kapasitas minimum',
            requested: 20,
            offered: 15,
            needsReview: true,
          },
        ],
      },
    });
    fixture.componentRef.setInput('fixedOffer', true);
    fixture.componentRef.setInput('contractAmount', 800000);
    fixture.detectChanges();
    const revised = fixture.nativeElement;
    expect(revised.querySelector('.attribute-comparison').textContent).toContain('20');
    expect(revised.querySelector('.attribute-comparison').textContent).toContain('15');
    expect(revised.querySelector('.attribute-comparison').classList.contains('deviation')).toBe(
      true,
    );
    expect(revised.querySelector('[aria-label="Atribut kebutuhan buyer"]')).toBeNull();
    expect(revised.textContent).toContain('Proyektor, Wi-Fi');
    expect(revised.querySelector('.snapshot-price').textContent).toContain('Rp800.000');
    expect(revised.querySelector('.snapshot-price').textContent).not.toContain('Tarif katalog');

    // A multi-Seller award took 2 of the 4 offered units: the contract names the 2 bought.
    fixture.componentRef.setInput('snapshot', {
      ...snapshot,
      availability: { ...snapshot.availability!, quantity: 2 },
      offer: { version: 1, listingName: 'Ruang Rapat Nusantara', quantity: 4, attributes: [] },
    });
    fixture.detectChanges();
    const partial = fixture.nativeElement;
    expect(partial.querySelector('.offer-quantity').textContent).toContain('diambil Buyer 2 unit');
    expect(partial.querySelector('.snapshot-price').textContent).toContain('1 paket untuk 2 unit');
    expect(partial.querySelector('.snapshot-price').textContent).not.toContain('4 unit');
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
