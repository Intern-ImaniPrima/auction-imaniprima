import { afterEach, describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Asset } from '../../core/models';
import { RentalListingCard } from './rental-listing-card';

function asset(overrides: Partial<Asset> = {}): Asset {
  return {
    id: 'asset-1',
    name: 'Excavator Komatsu PC200-8',
    assetType: 'OTHER',
    status: 'ACTIVE',
    baseLocation: 'Simpang Pasir, Palaran, Kota Samarinda',
    ownerId: 'seller-1',
    owner: { id: 'seller-1', name: 'Borneo Alat Berat (Demo)', verificationStatus: 'VERIFIED' },
    category: { id: 'heavy', name: 'Heavy Equipment Rental', durationUnit: 'day' },
    attributeValues: [
      {
        categoryAttributeId: 'location',
        value: 'Kota Samarinda',
        categoryAttribute: { label: 'Location', sortOrder: 0, attributeType: { code: 'LOCATION' } },
      },
      {
        categoryAttributeId: 'type',
        value: 'EXCAVATOR',
        categoryAttribute: { label: 'Equipment Type', sortOrder: 1 },
      },
      {
        categoryAttributeId: 'load',
        value: 20,
        categoryAttribute: { label: 'Max Load (tons)', sortOrder: 2 },
      },
    ],
    media: [
      {
        id: 'm2',
        sortOrder: 1,
        url: 'https://img.test/2.jpg',
        thumbnailUrl: 'https://img.test/2-t.jpg',
      },
      {
        id: 'm1',
        sortOrder: 0,
        url: 'https://img.test/1.jpg',
        thumbnailUrl: 'https://img.test/1-t.jpg',
      },
    ],
    ...overrides,
  } as unknown as Asset;
}

describe('RentalListingCard', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function render(value: Asset) {
    TestBed.configureTestingModule({
      imports: [RentalListingCard],
      providers: [provideRouter([])],
    });
    const fixture = TestBed.createComponent(RentalListingCard);
    fixture.componentRef.setInput('asset', value);
    fixture.componentRef.setInput('price', 3_600_000);
    fixture.componentRef.setInput('currency', 'IDR');
    fixture.componentRef.setInput('availableFrom', new Date().toISOString());
    fixture.detectChanges();
    return fixture;
  }

  it('shows the photos in order with dots, two specifications and the daily rate', () => {
    const fixture = render(asset());
    const element: HTMLElement = fixture.nativeElement;
    const images = Array.from(element.querySelectorAll('.photo-track img')).map((img) =>
      img.getAttribute('src'),
    );

    expect(images).toEqual(['https://img.test/1-t.jpg', 'https://img.test/2-t.jpg']);
    expect(element.querySelectorAll('.photo-dots span').length).toBe(2);
    expect(element.querySelector('.photo-step.previous')?.hasAttribute('disabled')).toBe(true);
    expect(
      Array.from(element.querySelectorAll('.listing-specs dd')).map((dd) => dd.textContent),
    ).toEqual(['Excavator', '20']);
    expect(element.querySelector('.price')?.textContent).toContain('per hari');
    expect(element.querySelector('.availability-summary')?.textContent).toContain('hari ini');
    expect(element.querySelector('.listing-title a')?.getAttribute('href')).toBe(
      '/rentals/asset-1',
    );
    expect(element.querySelector('.verified-mark')).not.toBeNull();
  });

  it('falls back to the listing image and to capacity when there are no attributes', () => {
    const fixture = render(
      asset({
        media: [],
        attributeValues: [],
        metadata: { imageUrl: '/images/marketplace/truck.jpg' },
        capacityValue: 8000,
        capacityUnit: 'kg',
      }),
    );
    const element: HTMLElement = fixture.nativeElement;

    expect(element.querySelectorAll('.photo-track img').length).toBe(1);
    expect(element.querySelector('.photo-dots')).toBeNull();
    expect(element.querySelector('.listing-specs dd')?.textContent).toBe('8000 kg');
  });

  it('moves through the photos without passing either end', () => {
    const fixture = render(asset());
    const card = fixture.componentInstance;
    const track = { clientWidth: 300, scrollTo: () => undefined } as unknown as HTMLElement;
    const event = new Event('click');

    card.showPhoto(track, 1, event);
    card.showPhoto(track, 1, event);
    expect(card.photoIndex()).toBe(1);
    card.showPhoto(track, -5, event);
    expect(card.photoIndex()).toBe(0);
  });
});
