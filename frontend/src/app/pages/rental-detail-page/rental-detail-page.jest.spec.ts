import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ElementRef, signal } from '@angular/core';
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
import { wibDateTime as toDatetimeLocalValue } from '../../core/wib-date-time';
import { RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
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
    [K in 'getAsset' | 'getBookingPolicy' | 'listAssetAvailabilities' | 'create']: jest.Mock<
      RentalApiService[K]
    >;
  };
  let router: Router;

  beforeEach(async () => {
    rentalApi = {
      getBookingPolicy: jest.fn<RentalApiService['getBookingPolicy']>().mockReturnValue(
        of({
          userId: BUYER.id,
          verificationStatus: 'VERIFIED',
          buyerKycRequired: false,
          buyerKycThresholdAmount: 5000000,
          sellerKybRequired: true,
          listingApprovalRequired: true,
          defaultCurrency: 'IDR',
        }),
      ),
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
          useValue: {
            snapshot: { paramMap: { get: () => ASSET.id }, queryParamMap: { get: () => null } },
          },
        },
        { provide: RentalApiService, useValue: rentalApi },
        {
          provide: SessionService,
          useValue: {
            mode: signal<'api' | 'guest'>('api'),
            user: signal(BUYER),
            isActiveSession: jest.fn(() => true),
          },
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
  it('shows an actionable verification gate before creating a hold, including deposit in the threshold', () => {
    component.bookingPolicy.set({
      userId: BUYER.id,
      verificationStatus: 'PENDING',
      buyerKycRequired: false,
      buyerKycThresholdAmount: 800000,
      sellerKybRequired: true,
      listingApprovalRequired: true,
      defaultCurrency: 'IDR',
    });
    component.asset.set({ ...ASSET, depositAmount: 50000 });
    component.selectSlot(SLOT.id);
    component.form.patchValue({ startAt: '2099-08-10T09:00', endAt: '2099-08-10T10:00' });
    fixture.detectChanges();
    expect(component.amountDue()).toBe(800000);
    expect(component.needsVerification()).toBe(true);
    expect(fixture.nativeElement.querySelector('a[href="/verifications"]')).not.toBeNull();
    component.createBooking();
    expect(rentalApi.create).not.toHaveBeenCalled();
  });
  it('disables occupied manual hours and both booking actions, including a one-unit shared calendar', () => {
    const slot: Availability = {
      ...SLOT,
      totalQuantity: 1,
      capacitySegments: [
        {
          startAt: SLOT.startAt,
          endAt: '2099-08-10T04:00:00Z',
          availableQuantity: 0,
          reservedQuantity: 1,
        },
        {
          startAt: '2099-08-10T04:00:00Z',
          endAt: SLOT.endAt,
          availableQuantity: 1,
          reservedQuantity: 0,
        },
      ],
    };
    component.slots.set([slot]);
    component.calendarSlots.set([slot]);
    component.selectSlot(slot.id);
    component.form.patchValue({ startAt: '2099-08-10T10:00', endAt: '2099-08-10T11:00' });
    fixture.detectChanges();
    expect(component.quantityError()).toContain('Unit tidak tersedia');
    expect(component.startTimeOptions()).not.toContain('10:00');
    expect(component.endTimeOptions()).not.toContain('11:00');
    expect(fixture.nativeElement.querySelector('button.submit-button').disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('.mobile-booking-bar button').disabled).toBe(true);
    component.form.patchValue({ startAt: '2099-08-10T11:00', endAt: '2099-08-10T12:00' });
    fixture.detectChanges();
    expect(component.quantityError()).toBeNull();
    expect(component.startTimeOptions()).toContain('11:00');
    expect(component.endTimeOptions()).toContain('12:00');
  });
  it('refreshes a changed pool without silently resetting the chosen time or quantity', () => {
    component.asset.set({ ...ASSET, totalQuantity: 7 });
    component.setQuantity(3);
    component.form.patchValue({ startAt: '2099-08-10T10:00', endAt: '2099-08-10T12:00' });
    fixture.detectChanges();
    rentalApi.getAsset.mockReturnValue(of({ ...ASSET, totalQuantity: 7 }));
    rentalApi.listAssetAvailabilities.mockReturnValue(
      of(
        pageResult([
          {
            ...SLOT,
            totalQuantity: 7,
            capacitySegments: [
              {
                startAt: SLOT.startAt,
                endAt: SLOT.endAt,
                availableQuantity: 2,
                reservedQuantity: 5,
              },
            ],
          },
        ]),
      ),
    );
    component.refreshAvailability();
    fixture.detectChanges();
    expect(component.quantity()).toBe(3);
    expect(component.form.controls.startAt.value).toBe('2099-08-10T10:00');
    expect(component.freeUnits()).toBe(2);
    expect(component.quantityError()).toContain('Hanya 2 unit');
    expect(fixture.nativeElement.querySelector('button.submit-button').disabled).toBe(true);
    expect(rentalApi.create).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, 99, ''])(
    'rejects quantity %s without silently substituting a smaller order',
    (value) => {
      component.asset.set({ ...ASSET, totalQuantity: 2 });
      component.setQuantity(value);
      expect(component.quantityError()).not.toBeNull();
      if (value !== '') expect(component.quantity()).toBe(Number(value));
      component.createBooking();
      expect(rentalApi.create).not.toHaveBeenCalled();
    },
  );

  it('lets guests inspect the public detail but authenticates before reserving, preserving the selection', () => {
    const session = TestBed.inject(SessionService);
    jest.spyOn(session, 'isActiveSession').mockReturnValue(false);
    rentalApi.getAsset.mockClear();
    component.retryLoad();
    expect(rentalApi.getAsset).toHaveBeenCalledWith(ASSET.id, true);
    expect(rentalApi.listAssetAvailabilities).toHaveBeenCalledWith(ASSET.id, true);
    component.createBooking();
    expect(rentalApi.create).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/auth'], {
      queryParams: { returnUrl: expect.stringContaining(`/rentals/${ASSET.id}?slot=slot-1`) },
    });
  });

  it('shows the booking bar on desktop only while the main button is off screen', () => {
    let report: (entries: { isIntersecting: boolean }[]) => void = () => undefined;
    const original = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
      constructor(callback: typeof report) {
        report = callback;
      }
      observe(): void {}
      disconnect(): void {}
    };
    try {
      const button = fixture.nativeElement.querySelector('.submit-button') as HTMLElement;
      component.submitButton = new ElementRef(button);
      const bar = () => fixture.nativeElement.querySelector('.mobile-booking-bar') as HTMLElement;
      fixture.detectChanges();
      expect(component.bookingEstimate()).not.toBeNull();
      expect(bar().classList).not.toContain('desktop-visible');

      report([{ isIntersecting: false }]);
      fixture.detectChanges();
      expect(bar().classList).toContain('desktop-visible');

      report([{ isIntersecting: true }]);
      fixture.detectChanges();
      expect(bar().classList).not.toContain('desktop-visible');
    } finally {
      (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = original;
    }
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

  it('shows produk highlights, a calendar-style slot, and an itemized price', () => {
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

    expect(component.attributeValue(attribute('DOCUMENT_LOGISTICS'))).toBe('Document logistics');
    expect(component.attributeValue(attribute(true))).toBe('Ya');
    expect(component.attributeValue(attribute({ length: 8, width: 5 }))).toBe('8 x 5');
  });

  it('switches produk information tabs and exposes the matching panel', () => {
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

    // There is no review feature in phase 1, so no empty review tab is offered.
    expect(tab('Ulasan')).toBeUndefined();
  });

  it('uses the legacy metadata image when uploaded media is unavailable', () => {
    component.asset.set({ ...ASSET, media: [] });
    fixture.detectChanges();

    expect(component.galleryMedia()).toEqual([]);
    expect(component.displayImageUrl()).toBe('/images/marketplace/warehouse-transit.jpg');
    expect(fixture.nativeElement.querySelector('.gallery-thumbnails')).toBeNull();
  });

  it('credits a reused photo with author and licence links', () => {
    component.asset.set({
      ...ASSET,
      metadata: {
        ...ASSET.metadata,
        photoCredit: {
          author: 'Jane Doe',
          licence: 'CC BY-SA 4.0',
          source: 'https://commons.wikimedia.org/wiki/File:Warehouse.jpg',
          licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0',
        },
      },
    });
    fixture.detectChanges();

    const credit: HTMLElement = fixture.nativeElement.querySelector('.photo-credit');
    const links = Array.from(credit.querySelectorAll('a')).map((link) => [
      link.textContent?.trim(),
      link.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Jane Doe', 'https://commons.wikimedia.org/wiki/File:Warehouse.jpg'],
      ['CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0'],
    ]);
  });

  it('shows no photo credit when the produk has none', () => {
    expect(fixture.nativeElement.querySelector('.photo-credit')).toBeNull();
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
      expect(fixture.nativeElement.querySelector('button.submit-button').textContent).toContain(
        'Lanjutkan ke checkout',
      );
      (router.navigate as jest.MockedFunction<typeof router.navigate>).mockResolvedValue(true);
      component.createBooking();
      await Promise.resolve();
      expect(rentalApi.create).toHaveBeenCalledTimes(1);
      expect(router.navigate).toHaveBeenCalledTimes(2);
      expect(router.navigate).toHaveBeenCalledWith(['/checkout/rentals', rental.id]);
    });
  }

  it('normalizes second-precision boundaries to minutes without a hidden thirty-minute restriction', () => {
    const preciseSlot: Availability = {
      ...SLOT,
      id: 'slot-with-seconds',
      startAt: '2099-08-10T02:07:12.000Z',
      endAt: '2099-08-10T10:23:45.000Z',
    };
    component.slots.set([preciseSlot]);

    component.selectSlot(preciseSlot.id);

    expect(component.bookingMin()).toBe(toDatetimeLocalValue('2099-08-10T02:08:00.000Z'));
    // The form opens at the next whole hour rather than the first free minute.
    expect(component.form.controls.startAt.value).toBe(
      toDatetimeLocalValue('2099-08-10T03:00:00.000Z'),
    );
    expect(component.form.controls.endAt.value).toBe(
      toDatetimeLocalValue('2099-08-10T04:00:00.000Z'),
    );
    expect(component.bookingEstimate()).not.toBeNull();
  });

  it('suggests 08.00 WIB instead of a night-time start for a window without operating hours', () => {
    const overnight: Availability = {
      ...SLOT,
      id: 'slot-from-night',
      startAt: '2099-08-09T18:13:00.000Z',
      endAt: '2099-08-12T18:13:00.000Z',
      operatingHours: null,
    };
    component.slots.set([overnight]);

    component.selectSlot(overnight.id);

    expect(component.bookingMin()).toBe(toDatetimeLocalValue('2099-08-09T18:13:00.000Z'));
    expect(component.form.controls.startAt.value).toBe('2099-08-10T08:00');
  });

  it('keeps a short future window bookable and restricts hour/minute choices to its real boundaries', () => {
    const short = { ...SLOT, startAt: '2099-08-10T02:10:00Z', endAt: '2099-08-10T02:15:00Z' };
    rentalApi.listAssetAvailabilities.mockReturnValue(of(pageResult([short])));
    component.retryLoad();
    fixture.detectChanges();
    expect(component.bookableSlots()).toHaveLength(1);
    expect(component.startTimeOptions()).toEqual(['09:10', '09:11', '09:12', '09:13', '09:14']);
    expect(component.endTimeOptions()).toEqual(['09:11', '09:12', '09:13', '09:14', '09:15']);
    expect(component.bookingEstimate()?.billableUnits).toBe(1);
    component.form.patchValue({ startAt: toDatetimeLocalValue('2099-08-10T02:12:00Z') });
    expect(component.selectedDurationLabel()).toBe('3 menit');
    expect(fixture.nativeElement.querySelectorAll('input[type="date"]')).toHaveLength(0);
  });

  it('explains expired availability instead of rendering an unconstrained date picker', () => {
    rentalApi.listAssetAvailabilities.mockReturnValue(
      of(pageResult([{ ...SLOT, startAt: '2020-08-10T02:10:00Z', endAt: '2020-08-10T02:15:00Z' }])),
    );
    component.retryLoad();
    fixture.detectChanges();
    expect(component.bookableSlots()).toHaveLength(0);
    expect(fixture.nativeElement.querySelector('.booking-unavailable').textContent).toContain(
      'telah berakhir',
    );
    expect(fixture.nativeElement.querySelector('app-date-time-field')).toBeNull();
    expect(fixture.nativeElement.querySelector('button.submit-button').disabled).toBe(true);
    component.createBooking();
    expect(rentalApi.create).not.toHaveBeenCalled();
  });

  it('routes the lower date controls to the same availability calendar', () => {
    const field = fixture.nativeElement.querySelector(
      'app-date-time-field input',
    ) as HTMLInputElement;
    expect(field.readOnly).toBe(true);
    field.click();
    const selected = fixture.nativeElement.querySelector('.date-mode button[aria-pressed="true"]');
    expect(selected.textContent).toContain('Mulai sewa');
  });

  it('removes booking controls after the published window expires while the page remains open', () => {
    fixture.destroy();
    jest.useFakeTimers({ now: new Date('2099-08-10T02:10:00Z') });
    try {
      rentalApi.listAssetAvailabilities.mockReturnValue(
        of(
          pageResult([{ ...SLOT, startAt: '2099-08-10T02:10:00Z', endAt: '2099-08-10T02:15:00Z' }]),
        ),
      );
      fixture = TestBed.createComponent(RentalDetailPage);
      component = fixture.componentInstance;
      fixture.detectChanges();
      expect(component.bookableSlots()).toHaveLength(1);
      jest.advanceTimersByTime(6 * 60_000);
      fixture.detectChanges();
      expect(component.bookableSlots()).toHaveLength(0);
      expect(fixture.nativeElement.querySelector('app-date-time-field')).toBeNull();
      expect(fixture.nativeElement.querySelector('.booking-unavailable').textContent).toContain(
        'telah berakhir',
      );
      component.createBooking();
      expect(rentalApi.create).not.toHaveBeenCalled();
    } finally {
      fixture.destroy();
      jest.useRealTimers();
    }
  });

  it('moves to the next operating session when rounding would reach the closing minute', () => {
    fixture.destroy();
    jest.useFakeTimers({ now: new Date('2099-10-14T09:58:30Z') });
    try {
      rentalApi.listAssetAvailabilities.mockReturnValue(
        of(
          pageResult<Availability>([
            {
              ...SLOT,
              startAt: '2099-10-14T02:00:00Z',
              endAt: '2099-10-16T10:00:00Z',
              operatingHours: {
                timeZone: 'Asia/Jakarta',
                daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
                opensAt: '09:00',
                closesAt: '17:00',
              },
            },
          ]),
        ),
      );
      fixture = TestBed.createComponent(RentalDetailPage);
      component = fixture.componentInstance;
      fixture.detectChanges();
      expect(component.form.controls.startAt.value).toBe(
        toDatetimeLocalValue('2099-10-15T02:00:00Z'),
      );
      expect(component.bookingEstimate()).not.toBeNull();
    } finally {
      fixture.destroy();
      jest.useRealTimers();
    }
  });

  it('separates an API load failure from a missing produk and can recover', () => {
    rentalApi.getAsset.mockReturnValue(
      throwError(() => ({ error: { message: 'Layanan katalog sedang tidak tersedia.' } })),
    );

    component.retryLoad();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Detail produk belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('Produk tidak ditemukan');

    rentalApi.getAsset.mockReturnValue(of(ASSET));
    fixture.nativeElement.querySelector('.load-failure button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(component.asset()?.id).toBe(ASSET.id);
    expect(fixture.nativeElement.textContent).toContain(ASSET.name);
  });
});
