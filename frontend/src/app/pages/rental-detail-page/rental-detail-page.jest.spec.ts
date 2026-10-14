import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import {
  Asset,
  Availability,
  ListingAttributeValue,
  PageResult,
  RentalOrder,
  User,
} from '../../core/models';
import { toDatetimeLocalValue } from '../../core/rental-booking';
import { RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { RentalDetailPage } from './rental-detail-page';

const BUYER: User = {
  id: 'buyer-1',
  name: 'Buyer Galeri',
  email: 'buyer.gallery@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

const ASSET: Asset = {
  id: 'asset-gallery',
  ownerId: 'seller-1',
  name: 'Ruang Pertemuan Korporat',
  description: 'Ruang pertemuan dengan fasilitas presentasi.',
  assetType: 'OTHER',
  status: 'ACTIVE',
  baseLocation: 'Jakarta Pusat',
  categoryId: 'category-hourly',
  category: {
    id: 'category-hourly',
    name: 'Ruang per jam',
    slug: 'ruang-per-jam',
    durationUnit: 'hour',
    status: 'ACTIVE',
  },
  metadata: { imageUrl: '/images/marketplace/warehouse-transit.jpg' },
  terms: ['Konfirmasi jumlah peserta paling lambat H-1.'],
  createdAt: '2026-08-01T01:00:00.000Z',
  media: [
    {
      id: 'media-detail',
      assetId: 'asset-gallery',
      url: '/images/marketplace/warehouse-transit.jpg',
      originalName: 'warehouse-transit.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 140,
      sortOrder: 1,
      createdAt: '2026-08-01T01:06:00.000Z',
    },
    {
      id: 'media-cover',
      assetId: 'asset-gallery',
      url: '/images/marketplace/courier-service.jpg',
      originalName: 'courier-service.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 120,
      sortOrder: 0,
      createdAt: '2026-08-01T01:05:00.000Z',
    },
  ],
};

const SLOT: Availability = {
  id: 'slot-1',
  assetId: ASSET.id,
  status: 'AVAILABLE',
  startAt: '2099-08-10T02:00:00.000Z',
  endAt: '2099-08-10T10:00:00.000Z',
  priceAmount: 750000,
  currency: 'IDR',
};

function pageResult<T>(items: T[]): PageResult<T> {
  return {
    items,
    meta: { page: 1, limit: 100, total: items.length, totalPages: items.length ? 1 : 0 },
  };
}

describe('RentalDetailPage', () => {
  let fixture: ComponentFixture<RentalDetailPage>;
  let component: RentalDetailPage;
  let rentalApi: {
    [K in 'getAsset' | 'listAssetAvailabilities' | 'create']: jest.Mock<RentalApiService[K]>;
  };
  let router: Router;

  beforeEach(async () => {
    rentalApi = {
      getAsset: jest.fn<RentalApiService['getAsset']>(),
      listAssetAvailabilities: jest.fn<RentalApiService['listAssetAvailabilities']>(),
      create: jest.fn<RentalApiService['create']>(),
    };
    rentalApi.getAsset.mockReturnValue(of(ASSET));
    rentalApi.listAssetAvailabilities.mockReturnValue(of(pageResult([SLOT])));

    await TestBed.configureTestingModule({
      imports: [RentalDetailPage],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: { get: () => ASSET.id } } },
        },
        { provide: RentalApiService, useValue: rentalApi },
        {
          provide: SessionService,
          useValue: { mode: signal<'api'>('api'), user: signal(BUYER) },
        },
        {
          provide: WorkspaceStoreService,
          useValue: { assets: signal<Asset[]>([]), availabilities: signal<Availability[]>([]) },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    jest.spyOn(router, 'navigate').mockReset().mockResolvedValue(true);
    fixture = TestBed.createComponent(RentalDetailPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('sorts uploaded media and opens the selected gallery image', () => {
    expect(component.galleryMedia().map((media) => media.id)).toEqual([
      'media-cover',
      'media-detail',
    ]);
    expect(component.displayImageUrl()).toBe('/images/marketplace/courier-service.jpg');
    expect(fixture.nativeElement.textContent).toContain('1 / 2');

    component.selectMedia(1);
    fixture.detectChanges();

    expect(component.selectedMedia()?.id).toBe('media-detail');
    expect(component.displayImageUrl()).toBe('/images/marketplace/warehouse-transit.jpg');
    expect(fixture.nativeElement.textContent).toContain('2 / 2');
  });

  it('keeps gallery navigation within the available media range', () => {
    component.previousMedia();
    expect(component.selectedMediaIndex()).toBe(0);

    component.nextMedia();
    component.nextMedia();
    expect(component.selectedMediaIndex()).toBe(1);
  });

  it('shows listing highlights, a calendar-style slot, and an itemized price', () => {
    const pageText = fixture.nativeElement.textContent as string;
    const priceBreakdown = fixture.nativeElement.querySelector(
      '[aria-label="Rincian harga booking"]',
    ) as HTMLElement | null;

    expect(component.startingPriceSlot()?.id).toBe(SLOT.id);
    expect(pageText).toContain('Tarif mulai');
    expect(pageText).toContain('1 jadwal tersedia');
    expect(fixture.nativeElement.querySelectorAll('.slot-option').length).toBe(1);
    expect(priceBreakdown?.textContent).toContain('Tarif');
    expect(priceBreakdown?.textContent).toContain('Durasi tertagih');
    expect(pageText).toContain('Total estimasi');
    expect(component.bookingEstimate()?.totalPriceAmount).toBe(750000);
  });

  it('presents configurable attribute values as readable marketplace copy', () => {
    const attribute = (value: unknown): ListingAttributeValue => ({
      id: `attribute-${String(value)}`,
      assetId: ASSET.id,
      categoryAttributeId: 'category-attribute-1',
      value,
    });

    expect(component.attributeValue(attribute('DOCUMENT_LOGISTICS'))).toBe('Document Logistics');
    expect(component.attributeValue(attribute(true))).toBe('Ya');
    expect(component.attributeValue(attribute({ length: 8, width: 5 }))).toBe('8 x 5');
  });

  it('switches listing information tabs and exposes the matching panel', () => {
    const tab = (name: string): HTMLButtonElement =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="tab"]'),
      ).find((element) => element.textContent?.trim() === name) as HTMLButtonElement;

    expect(tab('Ringkasan').getAttribute('aria-selected')).toBe('true');
    expect(fixture.nativeElement.textContent).toContain('Ringkasan layanan');

    tab('Spesifikasi').click();
    fixture.detectChanges();
    expect(component.activeInformationTab()).toBe('specification');
    expect(fixture.nativeElement.textContent).toContain('Detail teknis dan cakupan layanan');

    tab('Ketentuan').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      'Konfirmasi jumlah peserta paling lambat H-1.',
    );
    expect(fixture.nativeElement.textContent).toContain('Tidak ada transaksi bank yang diproses.');

    tab('Ulasan').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Belum ada ulasan');
    expect(tab('Ulasan').getAttribute('aria-selected')).toBe('true');
  });

  it('uses the legacy metadata image when uploaded media is unavailable', () => {
    component.asset.set({ ...ASSET, media: [] });
    fixture.detectChanges();

    expect(component.galleryMedia()).toEqual([]);
    expect(component.displayImageUrl()).toBe('/images/marketplace/warehouse-transit.jpg');
    expect(fixture.nativeElement.querySelector('.gallery-thumbnails')).toBeNull();
  });

  it('calculates rounded hourly pricing and sends the selected range to the API', () => {
    const startAt = '2099-08-10T03:00:00.000Z';
    const endAt = '2099-08-10T05:30:00.000Z';
    const rental: RentalOrder = {
      id: 'rental-subrange',
      buyerId: BUYER.id,
      vendorId: ASSET.ownerId,
      assetId: ASSET.id,
      availabilityId: SLOT.id,
      bookingStartAt: startAt,
      bookingEndAt: endAt,
      unitPriceAmount: SLOT.priceAmount,
      durationUnit: 'hour',
      billableUnits: 3,
      priceAmount: 2250000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      createdAt: '2099-08-01T00:00:00.000Z',
    };
    rentalApi.create.mockReturnValue(of(rental));

    component.form.patchValue({
      startAt: toDatetimeLocalValue(startAt),
      endAt: toDatetimeLocalValue(endAt),
      notes: 'Butuh proyektor',
    });
    fixture.detectChanges();

    expect(component.bookingEstimate()).toEqual(
      expect.objectContaining({
        billableUnits: 3,
        unitPriceAmount: 750000,
        totalPriceAmount: 2250000,
      }),
    );

    component.createBooking();

    expect(rentalApi.create).toHaveBeenCalledTimes(1);
    expect(rentalApi.create).toHaveBeenCalledWith({
      availabilityId: SLOT.id,
      startAt,
      endAt,
      notes: 'Butuh proyektor',
    });
    expect(router.navigate).toHaveBeenCalledWith(['/checkout/rentals', rental.id]);
  });

  it('charges three days selected by the buyer inside a three-month seller availability', () => {
    const dailySlot = {
      ...SLOT,
      startAt: '2099-10-01T02:00:00.000Z',
      endAt: '2099-12-31T10:00:00.000Z',
      priceAmount: 2000000,
    };
    component.asset.set({ ...ASSET, category: { ...ASSET.category!, durationUnit: 'day' } });
    component.slots.set([dailySlot]);
    component.selectSlot(dailySlot.id);
    expect(component.bookingEstimate()?.billableUnits).toBe(1);
    expect(component.bookingEstimate()?.totalPriceAmount).toBe(2000000);
    component.form.patchValue({
      startAt: toDatetimeLocalValue('2099-11-10T02:00:00.000Z'),
      endAt: toDatetimeLocalValue('2099-11-13T02:00:00.000Z'),
    });
    fixture.detectChanges();
    expect(component.selectedDurationLabel()).toBe('3 hari');
    expect(component.bookingEstimate()).toMatchObject({
      unitPriceAmount: 2000000,
      billableUnits: 3,
      totalPriceAmount: 6000000,
    });
    rentalApi.create.mockReturnValue(of({ id: 'three-day-rental' } as RentalOrder));
    component.createBooking();
    expect(rentalApi.create).toHaveBeenCalledWith(
      expect.objectContaining({
        startAt: '2099-11-10T02:00:00.000Z',
        endAt: '2099-11-13T02:00:00.000Z',
      }),
    );
  });

  it('blocks a booking when the end time is not after the start time', () => {
    const startAt = toDatetimeLocalValue('2099-08-10T04:00:00.000Z');
    component.form.patchValue({ startAt, endAt: startAt });
    fixture.detectChanges();

    expect(component.bookingEstimate()).toBeNull();
    expect(component.bookingRangeError()).toBe('Waktu selesai harus setelah waktu mulai.');

    component.createBooking();

    expect(rentalApi.create).not.toHaveBeenCalled();
    expect(component.error()).toBe('Pilih jadwal dan rentang waktu yang valid terlebih dahulu.');
  });

  for (const rejected of [false, true]) {
    it(`retries checkout after navigation ${rejected ? 'rejection' : 'cancellation'} without creating another booking`, async () => {
      const rental = { id: 'existing-rental' } as RentalOrder;
      rentalApi.create.mockReturnValue(of(rental));
      (router.navigate as jest.MockedFunction<typeof router.navigate>).mockImplementation(() =>
        rejected ? Promise.reject(new Error('private-route-details')) : Promise.resolve(false),
      );
      component.form.patchValue({
        startAt: toDatetimeLocalValue('2099-08-10T03:00:00.000Z'),
        endAt: toDatetimeLocalValue('2099-08-10T05:30:00.000Z'),
      });
      component.createBooking();
      await Promise.resolve();
      expect(component.createdRentalId()).toBe(rental.id);
      expect(component.booking()).toBe(false);
      expect(component.error()).toContain('Pesanan sudah dibuat');
      expect(component.error()).not.toContain('private-route-details');
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('[aria-label="Lanjutkan pemesanan"]').textContent,
      ).toContain('Lanjutkan ke checkout');
      (router.navigate as jest.MockedFunction<typeof router.navigate>).mockResolvedValue(true);
      component.createBooking();
      await Promise.resolve();
      expect(rentalApi.create).toHaveBeenCalledTimes(1);
      expect(router.navigate).toHaveBeenCalledTimes(2);
      expect(router.navigate).toHaveBeenCalledWith(['/checkout/rentals', rental.id]);
    });
  }

  it('normalizes second-precision availability boundaries to valid 30-minute inputs', () => {
    const preciseSlot: Availability = {
      ...SLOT,
      id: 'slot-with-seconds',
      startAt: '2099-08-10T02:07:12.000Z',
      endAt: '2099-08-10T10:23:45.000Z',
    };
    component.slots.set([preciseSlot]);

    component.selectSlot(preciseSlot.id);

    expect(component.form.controls.startAt.value).toBe(
      toDatetimeLocalValue('2099-08-10T02:30:00.000Z'),
    );
    expect(component.form.controls.endAt.value).toBe(
      toDatetimeLocalValue('2099-08-10T03:30:00.000Z'),
    );
    expect(component.bookingEstimate()).not.toBeNull();
  });

  it('separates an API load failure from a missing listing and can recover', () => {
    rentalApi.getAsset.mockReturnValue(
      throwError(() => ({ error: { message: 'Layanan katalog sedang tidak tersedia.' } })),
    );

    component.retryLoad();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Detail listing belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('Listing tidak ditemukan');

    rentalApi.getAsset.mockReturnValue(of(ASSET));
    fixture.nativeElement.querySelector('.load-failure button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(component.asset()?.id).toBe(ASSET.id);
    expect(fixture.nativeElement.textContent).toContain(ASSET.name);
  });
});
