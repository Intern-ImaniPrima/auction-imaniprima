import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { Asset, AssetMedia, Availability, Category, Notification, User } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { wibDateTime as toDatetimeLocalValue } from '../../core/wib-date-time';
import { SellerApiService } from '../../core/seller-api.service';
import { SessionService } from '../../core/session.service';
import { SellerListingDetailPage } from './seller-listing-detail-page';

const SELLER: User = {
  id: 'seller-1',
  name: 'PT Ruang Kerja',
  email: 'seller@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['VENDOR'],
};

const CATEGORY: Category = {
  id: 'category-1',
  name: 'Sewa Venue',
  slug: 'venue-rental',
  durationUnit: 'day',
  status: 'ACTIVE',
  attributes: [
    {
      id: 'attribute-1',
      label: 'Kapasitas Ruangan',
      isRequired: true,
      isFilterable: true,
      isActive: true,
      sortOrder: 0,
      attributeType: {
        id: 'type-1',
        code: 'NUMERIC_SPEC',
        name: 'Numeric Spec',
        valueType: 'NUMBER',
      },
    },
    {
      id: 'attribute-legacy',
      label: 'Kode Fasilitas Lama',
      isRequired: true,
      isFilterable: false,
      isActive: false,
      sortOrder: 1,
      attributeType: {
        id: 'type-legacy',
        code: 'TEXT_SPEC',
        name: 'Text Spec',
        valueType: 'TEXT',
      },
    },
  ],
};

const ASSET: Asset = {
  id: 'asset-1',
  ownerId: SELLER.id,
  categoryId: CATEGORY.id,
  name: 'Ruang Rapat Jakarta',
  description: 'Ruang rapat untuk kegiatan perusahaan.',
  assetType: 'OTHER',
  status: 'ACTIVE',
  baseLocation: 'Jakarta Pusat',
  serviceArea: 'DKI Jakarta',
  createdAt: '2026-07-20T01:00:00.000Z',
  updatedAt: '2026-07-27T01:00:00.000Z',
  category: CATEGORY,
  attributeValues: [
    {
      id: 'value-1',
      assetId: 'asset-1',
      categoryAttributeId: 'attribute-1',
      value: 30,
      categoryAttribute: CATEGORY.attributes?.[0],
    },
    {
      id: 'value-legacy',
      assetId: 'asset-1',
      categoryAttributeId: 'attribute-legacy',
      value: 'FAC-OLD-17',
      categoryAttribute: CATEGORY.attributes?.[1],
    },
  ],
};

const AVAILABLE_SLOT: Availability = {
  id: 'availability-1',
  assetId: ASSET.id,
  status: 'AVAILABLE',
  startAt: '2099-08-10T02:00:00.000Z',
  endAt: '2099-08-10T10:00:00.000Z',
  priceAmount: 750000,
  currency: 'IDR',
  notes: 'Jam operasional.',
};

const RESERVED_SLOT: Availability = {
  ...AVAILABLE_SLOT,
  id: 'availability-2',
  status: 'RESERVED',
  startAt: '2099-08-12T02:00:00.000Z',
  endAt: '2099-08-12T10:00:00.000Z',
};

const LISTING_MEDIA: AssetMedia = {
  id: 'media-1',
  assetId: ASSET.id,
  url: '/uploads/listings/meeting-room.png',
  originalName: 'meeting-room.png',
  mimeType: 'image/png',
  sizeBytes: 9,
  sortOrder: 0,
  createdAt: '2026-08-03T01:00:00.000Z',
};

const SECOND_LISTING_MEDIA: AssetMedia = {
  ...LISTING_MEDIA,
  id: 'media-2',
  url: '/uploads/listings/meeting-room-detail.png',
  originalName: 'meeting-room-detail.png',
  sortOrder: 1,
  createdAt: '2026-08-03T01:05:00.000Z',
};

function pageResult<T>(items: T[]) {
  return {
    items,
    meta: { page: 1, limit: 100, total: items.length, totalPages: items.length ? 1 : 0 },
  };
}

async function render(queryTab: string | null = null, setup = false) {
  const api = {
    getListing: jest.fn<SellerApiService['getListing']>(),
    listCategories: jest.fn<SellerApiService['listCategories']>(),
    listAvailabilities: jest.fn<SellerApiService['listAvailabilities']>(),
    updateListing: jest.fn<SellerApiService['updateListing']>(),
    submitListing: jest.fn<SellerApiService['submitListing']>(),
    deactivateListing: jest.fn<SellerApiService['deactivateListing']>(),
    archiveListing: jest.fn<SellerApiService['archiveListing']>(),
    createAvailability: jest.fn<SellerApiService['createAvailability']>(),
    updateAvailability: jest.fn<SellerApiService['updateAvailability']>(),
    cancelAvailability: jest.fn<SellerApiService['cancelAvailability']>(),
    uploadListingImage: jest.fn<SellerApiService['uploadListingImage']>(),
    reorderListingImages: jest.fn<SellerApiService['reorderListingImages']>(),
    removeListingImage: jest.fn<SellerApiService['removeListingImage']>(),
  };
  api.getListing.mockReturnValue(of(ASSET));
  api.listCategories.mockReturnValue(of(pageResult([CATEGORY])));
  api.listAvailabilities.mockReturnValue(of(pageResult([AVAILABLE_SLOT, RESERVED_SLOT])));
  api.updateListing.mockImplementation((_id, payload) =>
    of({
      ...ASSET,
      name: payload.name || ASSET.name,
      description: payload.description ?? ASSET.description,
      terms: payload.terms ?? ASSET.terms,
      categoryId: payload.categoryId || ASSET.categoryId,
      baseLocation: payload.baseLocation || ASSET.baseLocation,
      serviceArea: payload.serviceArea ?? ASSET.serviceArea,
      updatedAt: '2026-07-27T03:00:00.000Z',
    }),
  );
  api.updateAvailability.mockImplementation((_assetId, _availabilityId, payload) =>
    of({ ...AVAILABLE_SLOT, ...payload }),
  );
  api.submitListing.mockReturnValue(
    of({ ...ASSET, status: 'PENDING_APPROVAL', submittedAt: '2026-07-27T04:00:00.000Z' }),
  );
  api.uploadListingImage.mockReturnValue(of({ ...ASSET, status: 'DRAFT', media: [LISTING_MEDIA] }));
  api.reorderListingImages.mockImplementation((_id, mediaIds) => {
    const byId = new Map(
      [LISTING_MEDIA, SECOND_LISTING_MEDIA].map((media) => [media.id, media] as const),
    );
    return of({
      ...ASSET,
      status: 'DRAFT',
      media: mediaIds.map((id, sortOrder) => ({ ...byId.get(id)!, sortOrder })),
    });
  });
  api.removeListingImage.mockReturnValue(of({ ...ASSET, status: 'DRAFT', media: [] }));

  await TestBed.configureTestingModule({
    imports: [SellerListingDetailPage],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            paramMap: { get: () => ASSET.id },
            queryParamMap: {
              get: (key: string) => (key === 'setup' ? (setup ? '1' : null) : queryTab),
            },
          },
        },
      },
      { provide: SellerApiService, useValue: api },
      {
        provide: NotificationRealtimeService,
        useValue: {
          connected: signal(false),
          latestNotification: signal<Notification | null>(null),
        },
      },
      {
        provide: SessionService,
        useValue: {
          mode: signal<'api'>('api'),
          user: signal(SELLER),
        },
      },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(SellerListingDetailPage);
  fixture.detectChanges();
  return { fixture, api };
}

describe('SellerListingDetailPage', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows tracking as a real setup requirement and links to the selected produk', async () => {
    const { fixture, api } = await render(null, true);
    const component = fixture.componentInstance;
    const asset: Asset = {
      ...ASSET,
      status: 'DRAFT',
      media: [LISTING_MEDIA],
      locationMode: 'MOVING',
      trackingMode: 'SIMULATED',
      totalQuantity: 6,
      category: { ...CATEGORY, trackingEnabled: true },
      trackingReadiness: { requiredQuantity: 6, registeredQuantity: 0, ready: false },
    };
    component.categories.set([asset.category!]);
    component.asset.set(asset);
    api.getListing.mockReturnValue(of(asset));
    fixture.detectChanges();
    expect(component.readiness()).toHaveLength(6);
    expect(component.readiness().at(-1)?.complete).toBe(false);
    component.confirmSetupReview();
    expect(component.setupStep()).toBe(3);
    component.openSubmitConfirmation();
    fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('.listing-submit-dialog') as HTMLElement;
    expect(dialog.textContent).toContain('0/6 unit');
    expect(dialog.textContent).not.toContain('Siap ditinjau');
    expect(dialog.querySelector<HTMLAnchorElement>('a')!.getAttribute('href')).toContain(
      'assetId=asset-1',
    );
    expect(dialog.querySelector<HTMLAnchorElement>('a')!.getAttribute('href')).toContain('setup=1');
    expect(dialog.querySelector<HTMLButtonElement>('footer .primary-button')!.disabled).toBe(true);
    component.submitListing();
    expect(api.submitListing).not.toHaveBeenCalled();
  });

  it('keeps submission failures visible inside the dialog and guards duplicate submissions', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    component.asset.set({ ...ASSET, status: 'DRAFT', media: [LISTING_MEDIA] });
    component.openSubmitConfirmation();
    api.submitListing.mockReturnValue(
      throwError(() => ({ error: { message: 'Stok pelacakan berubah. Periksa kembali.' } })),
    );
    component.submitListing();
    fixture.detectChanges();
    const alert = fixture.nativeElement.querySelector('.listing-submit-dialog [role="alert"]');
    expect(alert.textContent).toContain('Stok pelacakan berubah');
    expect(component.showSubmitConfirmation()).toBe(true);
    expect(component.error()).toBeNull();
    component.action.set('SUBMIT_LISTING');
    component.submitListing();
    expect(api.submitListing).toHaveBeenCalledTimes(1);
  });

  it('refreshes the readiness after units are added and permits submission', async () => {
    const { fixture, api } = await render(null, true);
    const component = fixture.componentInstance;
    const asset: Asset = {
      ...ASSET,
      status: 'DRAFT',
      media: [LISTING_MEDIA],
      locationMode: 'MOVING',
      trackingMode: 'SIMULATED',
      category: { ...CATEGORY, trackingEnabled: true },
      trackingReadiness: { requiredQuantity: 6, registeredQuantity: 6, ready: true },
    };
    component.categories.set([asset.category!]);
    component.asset.set({ ...asset, trackingReadiness: undefined });
    expect(component.trackingSetupProblem()).toContain('belum dapat diperiksa');
    api.getListing.mockReturnValue(of(asset));
    component.openSubmitConfirmation();
    fixture.detectChanges();
    expect(component.trackingSetupProblem()).toBeNull();
    expect(component.readinessCount()).toBe(6);
    component.submitListing();
    expect(api.submitListing).toHaveBeenCalledTimes(1);
  });

  it('guides a draft using saved media, priced schedules and explicit review', async () => {
    const { fixture, api } = await render(null, true);
    const component = fixture.componentInstance;
    component.asset.set({ ...ASSET, status: 'DRAFT' });
    component.availabilities.set([]);
    fixture.detectChanges();
    expect(component.showSetupGuide()).toBe(true);
    expect(component.setupStep()).toBe(1);
    component.asset.set({ ...ASSET, status: 'DRAFT', media: [LISTING_MEDIA] });
    expect(component.setupStep()).toBe(2);
    component.availabilities.set([AVAILABLE_SLOT]);
    expect(component.setupStep()).toBe(3);
    component.confirmSetupReview();
    expect(component.setupStep()).toBe(4);
    component.asset.update((asset) => ({ ...asset!, description: 'Deskripsi yang diperbarui.' }));
    expect(component.setupStep()).toBe(3);
    component.confirmSetupReview();
    component.goToSetupStep();
    expect(component.showSubmitConfirmation()).toBe(true);
    expect(api.submitListing).not.toHaveBeenCalled();
    api.submitListing.mockReturnValue(throwError(() => new Error('Submission failed')));
    component.submitListing();
    expect(component.setupSubmitted()).toBe(false);
    expect(component.showSubmitConfirmation()).toBe(true);
    api.submitListing.mockReturnValue(of({ ...ASSET, status: 'PENDING_APPROVAL' }));
    component.submitListing();
    expect(component.setupCompletedCount()).toBe(4);
    expect(component.setupHint()).toContain('antrean peninjauan');
  });

  it('excludes unavailable, expired and unpriced schedules from setup readiness', async () => {
    const { fixture } = await render(null, true);
    const component = fixture.componentInstance;
    component.asset.set({ ...ASSET, status: 'DRAFT', media: [LISTING_MEDIA] });
    for (const slot of [
      { ...AVAILABLE_SLOT, status: 'BLOCKED' as const },
      { ...AVAILABLE_SLOT, status: 'CANCELLED' as const },
      RESERVED_SLOT,
      { ...AVAILABLE_SLOT, endAt: '2020-01-01T00:00:00Z' },
      { ...AVAILABLE_SLOT, priceAmount: 0 },
      { ...AVAILABLE_SLOT, priceAmount: null },
    ]) {
      component.availabilities.set([slot]);
      expect(component.setupStep()).toBe(2);
      expect(component.readiness().at(-1)?.complete).toBe(false);
    }
  });

  it('resumes saved progress and keeps setup while switching tabs or dismissing it', async () => {
    const { fixture } = await render('availability', true);
    const component = fixture.componentInstance;
    const navigate = jest
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockReset()
      .mockResolvedValue(true);
    component.asset.set({ ...ASSET, status: 'DRAFT', media: [LISTING_MEDIA] });
    expect(component.activeTab()).toBe('AVAILABILITY');
    expect(component.setupStep()).toBe(3);
    component.setTab('OVERVIEW');
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParamsHandling: 'merge' }),
    );
    component.toggleSetup(false);
    expect(component.showSetupGuide()).toBe(false);
    expect(navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { setup: null } }),
    );
    component.toggleSetup(true);
    expect(component.setupStep()).toBe(3);
  });

  it('handles approval-disabled completion and hides the guide on ordinary visits or archived listings', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    expect(component.showSetupGuide()).toBe(false);
    component.setupMode.set(true);
    component.asset.set({ ...ASSET, status: 'DRAFT', media: [LISTING_MEDIA] });
    api.submitListing.mockReturnValue(of(ASSET));
    component.submitListing();
    expect(component.setupCompletedCount()).toBe(4);
    expect(component.setupHint()).toContain('Produk sudah aktif');
    component.asset.set({ ...ASSET, status: 'ARCHIVED' });
    expect(component.showSetupGuide()).toBe(false);
  });

  it('loads the produk and saves category-driven edits', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;

    expect(component.asset()?.name).toBe(ASSET.name);
    expect(component.readinessCount()).toBe(4);
    expect(fixture.nativeElement.textContent).toContain('Spesifikasi layanan');
    expect(fixture.nativeElement.textContent).toContain('Kode Fasilitas Lama');
    expect(fixture.nativeElement.textContent).toContain('Historis');
    expect(component.activeCategoryAttributes(CATEGORY).map((attribute) => attribute.id)).toEqual([
      'attribute-1',
    ]);

    component.startEditing();
    component.listingForm.controls.name.setValue('Ruang Rapat Sudirman');
    component.listingForm.controls.termsText.setValue(
      'Konfirmasi jumlah peserta H-1.\nRuangan bebas asap rokok.',
    );
    component.listingForm.patchValue({
      defaultPriceAmount: 500000,
      bufferBeforeMinutes: 15,
      bufferAfterMinutes: 30,
    });
    component.saveListing();
    fixture.detectChanges();

    expect(api.updateListing).toHaveBeenCalledWith(
      ASSET.id,
      expect.objectContaining({
        name: 'Ruang Rapat Sudirman',
        bufferBeforeMinutes: 15,
        bufferAfterMinutes: 30,
        categoryId: CATEGORY.id,
        terms: ['Konfirmasi jumlah peserta H-1.', 'Ruangan bebas asap rokok.'],
        attributeValues: [{ categoryAttributeId: 'attribute-1', value: 30 }],
      }),
    );
    expect(component.editingListing()).toBe(false);
    expect(component.asset()?.name).toBe('Ruang Rapat Sudirman');
  });

  it('renders the monthly calendar and updates only manageable schedules', async () => {
    const { fixture, api } = await render('availability');
    const component = fixture.componentInstance;

    component.calendarCursor.set(new Date(2099, 7, 1));
    fixture.detectChanges();

    expect(component.activeTab()).toBe('AVAILABILITY');
    expect(component.monthSummary()).toEqual({ available: 1, reserved: 1, blocked: 0 });
    expect(component.canManageAvailability(AVAILABLE_SLOT)).toBe(true);
    expect(component.canManageAvailability(RESERVED_SLOT)).toBe(false);

    component.openEditSchedule(AVAILABLE_SLOT);
    component.scheduleForm.controls.priceAmount.setValue(825000);
    component.saveAvailability();
    fixture.detectChanges();

    expect(api.updateAvailability).toHaveBeenCalledWith(
      ASSET.id,
      AVAILABLE_SLOT.id,
      expect.objectContaining({ priceAmount: 825000 }),
    );
    expect(component.availabilities()[0].priceAmount).toBe(825000);
    expect(component.notice()).toBe('Perubahan jadwal berhasil disimpan.');
  });

  it('blocks overlapping schedules before calling the API', async () => {
    const { fixture, api } = await render('availability');
    const component = fixture.componentInstance;
    component.openCreateSchedule();
    component.scheduleForm.patchValue({
      startAt: toDatetimeLocalValue('2099-08-12T03:00:00.000Z'),
      endAt: toDatetimeLocalValue('2099-08-12T05:00:00.000Z'),
      priceAmount: 500000,
      status: 'AVAILABLE',
    });
    fixture.detectChanges();

    expect(component.schedulePlanResult().error).toBe('OVERLAPPING_SCHEDULE');
    expect(component.scheduleValidationMessage()).toContain('Bertabrakan dengan jadwal dipesan');
    expect(component.canSaveAvailability()).toBe(false);

    component.saveAvailability();
    fixture.detectChanges();

    expect(api.createAvailability).not.toHaveBeenCalled();
    expect(component.scheduleFormSubmitted()).toBe(true);
    expect(fixture.nativeElement.querySelector('.schedule-validation')?.textContent).toContain(
      'Bertabrakan dengan jadwal dipesan',
    );
  });

  it('keeps the minimum stable across a minute boundary and refreshes when reopening', async () => {
    const { fixture } = await render('availability');
    const component = fixture.componentInstance;
    const clock = jest.spyOn(Date, 'now');
    try {
      clock.mockReturnValue(Date.parse('2099-08-01T02:00:59.999Z'));
      component.openCreateSchedule();
      fixture.detectChanges();
      const firstMinimum = component.minimumScheduleStart();
      clock.mockReturnValue(Date.parse('2099-08-01T02:01:00.001Z'));
      expect(() => fixture.detectChanges()).not.toThrow();
      expect(component.minimumScheduleStart()).toBe(firstMinimum);
      component.closeScheduleDialog();
      component.openCreateSchedule();
      fixture.detectChanges();
      expect(component.minimumScheduleStart()).not.toBe(firstMinimum);
    } finally {
      clock.mockRestore();
    }
  });

  it('previews the daily rate and creates availability independently of booking duration', async () => {
    const { fixture, api } = await render('availability');
    const component = fixture.componentInstance;
    const startAt = '2099-08-15T02:00:00.000Z';
    const endAt = '2099-08-16T03:00:00.000Z';
    api.createAvailability.mockReturnValue(
      of({
        id: 'availability-new',
        assetId: ASSET.id,
        status: 'AVAILABLE',
        startAt,
        endAt,
        priceAmount: 500000,
        currency: 'IDR',
        notes: 'Slot akhir pekan.',
      }),
    );
    component.openCreateSchedule();
    component.scheduleForm.patchValue({
      startAt: toDatetimeLocalValue(startAt),
      endAt: toDatetimeLocalValue(endAt),
      priceAmount: 500000,
      currency: 'IDR',
      status: 'AVAILABLE',
      notes: 'Slot akhir pekan.',
    });
    fixture.detectChanges();

    expect(component.schedulePlanResult().plan).toEqual(
      expect.objectContaining({
        unitPriceAmount: 500000,
      }),
    );
    expect(component.canSaveAvailability()).toBe(true);
    expect(
      fixture.nativeElement.querySelector('.availability-plan-preview')?.textContent,
    ).toContain('Tarif sewa');
    expect(
      fixture.nativeElement.querySelector('.availability-plan-preview')?.textContent,
    ).not.toContain('1.000.000');

    component.saveAvailability();

    expect(api.createAvailability).toHaveBeenCalledTimes(1);
    expect(api.createAvailability).toHaveBeenCalledWith(ASSET.id, {
      operatingHours: null,
      startAt,
      endAt,
      priceAmount: 500000,
      currency: 'IDR',
      status: 'AVAILABLE',
      notes: 'Slot akhir pekan.',
    });
  });

  it('keeps a failed schedule request visible inside the open dialog', async () => {
    const { fixture, api } = await render('availability');
    const component = fixture.componentInstance;
    api.createAvailability.mockReturnValue(
      throwError(() => ({ error: { message: 'Jadwal berubah, muat ulang lalu coba lagi.' } })),
    );
    component.openCreateSchedule();
    component.scheduleForm.patchValue({
      startAt: toDatetimeLocalValue('2099-08-15T02:00:00.000Z'),
      endAt: toDatetimeLocalValue('2099-08-15T05:00:00.000Z'),
      priceAmount: 500000,
      currency: 'IDR',
      status: 'AVAILABLE',
    });

    component.saveAvailability();
    fixture.detectChanges();

    expect(component.showScheduleDialog()).toBe(true);
    expect(fixture.nativeElement.querySelector('.modal-feedback')?.textContent).toContain(
      'Jadwal berubah, muat ulang lalu coba lagi.',
    );
    expect(
      fixture.nativeElement.querySelector('.listing-detail-page > .feedback.error'),
    ).toBeNull();
  });

  it('uploads and removes produk media from the seller workspace', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    const file = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])],
      'meeting-room.png',
      { type: 'image/png' },
    );
    const input = { files: [file], value: 'selected' };

    component.uploadListingImage({ target: input } as unknown as Event);
    fixture.detectChanges();

    expect(api.uploadListingImage).toHaveBeenCalledWith(ASSET.id, file);
    expect(component.media()).toEqual([LISTING_MEDIA]);
    expect(component.asset()?.status).toBe('DRAFT');

    component.removeListingImage(LISTING_MEDIA);
    fixture.detectChanges();

    expect(api.removeListingImage).toHaveBeenCalledWith(ASSET.id, LISTING_MEDIA.id);
    expect(component.media()).toEqual([]);
  });

  it('shows unsupported media feedback beside the gallery controls', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    const file = new File(['not-an-image'], 'service-profile.pdf', {
      type: 'application/pdf',
    });
    const input = { files: [file], value: 'selected' };

    component.uploadListingImage({ target: input } as unknown as Event);
    fixture.detectChanges();

    expect(api.uploadListingImage).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.media-feedback')?.textContent).toContain(
      'JPG, PNG, atau WebP',
    );
  });

  it('keeps delete and reorder failures beside the media gallery', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    component.asset.set({ ...ASSET, media: [LISTING_MEDIA, SECOND_LISTING_MEDIA] });
    api.removeListingImage.mockReturnValue(
      throwError(() => ({ error: { message: 'Foto belum dapat dihapus.' } })),
    );

    component.removeListingImage(LISTING_MEDIA);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.media-feedback')?.textContent).toContain(
      'Foto belum dapat dihapus.',
    );
    expect(component.error()).toBeNull();

    api.reorderListingImages.mockReturnValue(
      throwError(() => ({ error: { message: 'Urutan foto belum dapat disimpan.' } })),
    );
    component.makeListingImageCover(SECOND_LISTING_MEDIA);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('.media-feedback')?.textContent).toContain(
      'Urutan foto belum dapat disimpan.',
    );
    expect(component.error()).toBeNull();
  });

  it('selects a cover image and persists the complete gallery order', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    component.asset.set({ ...ASSET, media: [LISTING_MEDIA, SECOND_LISTING_MEDIA] });

    component.makeListingImageCover(SECOND_LISTING_MEDIA);
    fixture.detectChanges();

    expect(api.reorderListingImages).toHaveBeenCalledTimes(1);
    expect(api.reorderListingImages).toHaveBeenCalledWith(ASSET.id, [
      SECOND_LISTING_MEDIA.id,
      LISTING_MEDIA.id,
    ]);
    expect(component.media().map((media) => media.id)).toEqual([
      SECOND_LISTING_MEDIA.id,
      LISTING_MEDIA.id,
    ]);
    expect(component.asset()?.status).toBe('DRAFT');
    expect(component.notice()).toContain('kembali menjadi draf');
  });

  it('shows review guidance and confirms a rejected produk before resubmission', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    component.asset.set({
      ...ASSET,
      status: 'REJECTED',
      reviewNote: 'Tambahkan foto area masuk dan perjelas cakupan layanan.',
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Catatan peninjauan');
    expect(fixture.nativeElement.textContent).toContain('Perbaiki informasi');

    component.openSubmitConfirmation();
    fixture.detectChanges();

    expect(component.showSubmitConfirmation()).toBe(true);
    expect(component.incompleteReadiness().map((item) => item.label)).toEqual([
      'Foto sampul tersedia',
    ]);
    expect(fixture.nativeElement.textContent).toContain('Kirim ulang produk?');
    expect(fixture.nativeElement.textContent).toContain('1 bagian masih belum lengkap.');

    component.submitListing();
    expect(api.submitListing).not.toHaveBeenCalled();
    component.asset.set({ ...component.asset()!, media: [LISTING_MEDIA] });
    component.submitListing();
    fixture.detectChanges();

    expect(api.submitListing).toHaveBeenCalledTimes(1);
    expect(api.submitListing).toHaveBeenCalledWith(ASSET.id);
    expect(component.asset()?.status).toBe('PENDING_APPROVAL');
    expect(component.showSubmitConfirmation()).toBe(false);
    expect(component.notice()).toBe('Produk berhasil dikirim untuk ditinjau.');
  });

  it('keeps an archive refusal inside the confirmation the Seller is looking at', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    component.asset.set({ ...ASSET, status: 'ACTIVE' });
    api.archiveListing.mockReturnValue(
      throwError(() => ({ error: { message: 'Produk masih punya 1 pesanan yang berjalan.' } })),
    );

    component.toggleArchiveConfirmation(true);
    component.archiveListing();
    fixture.detectChanges();

    const box = fixture.nativeElement.querySelector('.archive-confirmation');
    expect(box?.querySelector('[role="alert"]')?.textContent).toContain('1 pesanan yang berjalan');
    expect(component.error()).toBeNull();

    component.toggleArchiveConfirmation(false);
    expect(component.archiveError()).toBeNull();
  });

  it('resets simulated tracking to NONE when category disallows tracking or location becomes FIXED', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    const simulatedAsset = {
      ...ASSET,
      locationMode: 'MOVING' as const,
      trackingMode: 'SIMULATED' as const,
      category: { ...CATEGORY, trackingEnabled: true },
    };
    const nonTrackingCategory = {
      ...CATEGORY,
      id: 'category-fixed',
      name: 'Ruang Meeting',
      trackingEnabled: false,
    };
    component.categories.set([simulatedAsset.category, nonTrackingCategory]);
    component.asset.set(simulatedAsset);
    component.editingListing.set(true);
    component.locationMode.set('MOVING');
    component.trackingMode.set('SIMULATED');
    component.selectedCategoryId.set(simulatedAsset.category.id);
    component.listingForm.patchValue({
      name: simulatedAsset.name,
      categoryId: simulatedAsset.category.id,
      baseLocation: simulatedAsset.baseLocation,
      defaultPriceAmount: 100000,
    });

    component.setLocationMode('FIXED');
    expect(component.trackingMode()).toBe('NONE');

    api.updateListing.mockReturnValue(
      of({ ...simulatedAsset, locationMode: 'FIXED', trackingMode: 'NONE' }),
    );
    component.saveListing();
    expect(api.updateListing).toHaveBeenCalledWith(
      simulatedAsset.id,
      expect.objectContaining({ locationMode: 'FIXED', trackingMode: 'NONE' }),
    );

    component.setLocationMode('MOVING');
    component.trackingMode.set('SIMULATED');
    component.chooseCategory({ target: { value: nonTrackingCategory.id } } as unknown as Event);
    expect(component.trackingMode()).toBe('NONE');
  });
});
