import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';

import type { Asset, Availability, Category } from '../../core/models';
import { wibDateTime as toDatetimeLocalValue } from '../../core/wib-date-time';
import { SellerApiService } from '../../core/seller-api.service';
import { clearFormDraft, saveFormDraft } from '../../core/form-draft';
import { ReverseBidDraftService } from '../../core/reverse-bid-draft.service';
import { UnsavedChangesService } from '../../core/unsaved-changes.service';
import { AssetsPage } from './assets-page';
import { ToastService } from '../../shared/feedback/toast.service';

const CATEGORY: Category = {
  id: 'category-hourly',
  name: 'Peralatan Produksi',
  slug: 'production-equipment',
  durationUnit: 'hour',
  status: 'ACTIVE',
  attributes: [],
};

const ASSET: Asset = {
  id: 'asset-camera',
  ownerId: 'seller-1',
  categoryId: CATEGORY.id,
  name: 'Paket Kamera Produksi',
  description: 'Kamera, lensa, dan tripod untuk produksi lapangan.',
  assetType: 'OTHER',
  status: 'ACTIVE',
  baseLocation: 'Jakarta Selatan',
  serviceArea: 'Jabodetabek',
  createdAt: '2026-08-01T02:00:00.000Z',
  category: CATEGORY,
};

const EXISTING_SLOT: Availability = {
  id: 'availability-existing',
  assetId: ASSET.id,
  status: 'RESERVED',
  startAt: '2099-08-12T02:00:00.000Z',
  endAt: '2099-08-12T10:00:00.000Z',
  priceAmount: 250000,
  currency: 'IDR',
  notes: 'Sudah dipesan Buyer.',
};

function pageResult<T>(items: T[]) {
  return {
    items,
    meta: { page: 1, limit: 100, total: items.length, totalPages: items.length ? 1 : 0 },
  };
}

async function render(inventoryMode = false) {
  const api = {
    getBookingPolicy: jest.fn<SellerApiService['getBookingPolicy']>().mockReturnValue(
      of({
        userId: 'seller-test',
        verificationStatus: 'VERIFIED',
        sellerKybRequired: true,
        buyerKycRequired: false,
        buyerKycThresholdAmount: null,
        listingApprovalRequired: true,
        defaultCurrency: 'IDR',
      }),
    ),
    listMyListings: jest.fn<SellerApiService['listMyListings']>(),
    listCategories: jest.fn<SellerApiService['listCategories']>(),
    listAvailabilities: jest.fn<SellerApiService['listAvailabilities']>(),
    createListing: jest.fn<SellerApiService['createListing']>(),
    createAvailability: jest.fn<SellerApiService['createAvailability']>(),
  };
  api.listMyListings.mockReturnValue(of(pageResult([ASSET])));
  api.listCategories.mockReturnValue(of(pageResult([CATEGORY])));
  api.listAvailabilities.mockReturnValue(of(pageResult([EXISTING_SLOT])));
  api.createListing.mockReturnValue(
    of({ ...ASSET, id: 'asset-draft', status: 'DRAFT', name: 'Studio Podcast Jakarta' }),
  );

  await TestBed.configureTestingModule({
    imports: [AssetsPage],
    providers: [
      provideRouter([]),
      { provide: SellerApiService, useValue: api },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            queryParamMap: convertToParamMap(inventoryMode ? { bidFor: 'auction' } : {}),
          },
        },
      },
      {
        provide: ReverseBidDraftService,
        useValue: { read: () => (inventoryMode ? { categoryId: CATEGORY.id } : null) },
      },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(AssetsPage);
  fixture.detectChanges();
  return { fixture, api };
}

describe('AssetsPage availability planner', () => {
  it('does not treat a category filled by the bid workflow as an unsaved user edit', async () => {
    const { fixture } = await render(true);
    const component = fixture.componentInstance;
    expect(component.selectedCategoryId()).toBe(CATEGORY.id);
    expect(component.canLeave()).toBe(true);
    component.listingForm.controls.name.setValue('Aset baru');
    const pending = component.canLeave();
    TestBed.inject(UnsavedChangesService).answer(false);
    expect(await pending).toBe(false);
  });
  it('protects unfinished produk input and allows leaving only after explicit confirmation', async () => {
    const { fixture } = await render();
    const component = fixture.componentInstance;
    component.openListingForm();
    expect(component.canLeave()).toBe(true);
    component.listingForm.controls.name.setValue('Truk distribusi Jakarta');
    const pending = component.canLeave();
    expect(TestBed.inject(UnsavedChangesService).requested()).toBe(true);
    TestBed.inject(UnsavedChangesService).answer(false);
    expect(await pending).toBe(false);
    expect(component.listingForm.controls.name.value).toBe('Truk distribusi Jakarta');
    const unload = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    component.protectUnsavedInput(unload);
    expect(unload.defaultPrevented).toBe(true);
    const accepted = component.canLeave();
    TestBed.inject(UnsavedChangesService).answer(true);
    expect(await accepted).toBe(true);
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('falls back to a produk icon when its thumbnail fails to load', async () => {
    const { fixture } = await render();
    const asset = { ...ASSET, metadata: { imageUrl: '/images/marketplace/courier-service.jpg' } };
    const component = fixture.componentInstance;
    expect(component.thumbnailFor(asset)).toBe('/images/marketplace/thumbs/courier-service.jpg');
    component.markThumbnailBroken(asset.id);
    expect(component.thumbnailFor(asset)).toBeNull();
  });

  it('blocks an overlapping slot before calling the API', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    component.setTab('SCHEDULES');
    component.openScheduleForm();
    component.scheduleForm.patchValue({
      startAt: toDatetimeLocalValue('2099-08-12T03:00:00.000Z'),
      endAt: toDatetimeLocalValue('2099-08-12T05:00:00.000Z'),
      priceAmount: 250000,
    });
    fixture.detectChanges();

    expect(component.schedulePlanResult().error).toBe('OVERLAPPING_SCHEDULE');
    expect(component.scheduleValidationMessage()).toContain('Bertabrakan dengan jadwal dipesan');
    expect(component.canCreateSchedule()).toBe(false);

    component.createSchedule();
    fixture.detectChanges();

    expect(api.createAvailability).not.toHaveBeenCalled();
    expect(component.scheduleFormSubmitted()).toBe(true);
    expect(fixture.nativeElement.querySelector('.schedule-validation')?.textContent).toContain(
      'Bertabrakan dengan jadwal dipesan',
    );
  });

  it('previews the hourly rate and creates availability without multiplying it by the window', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    const startAt = '2099-08-15T02:00:00.000Z';
    const endAt = '2099-08-15T04:30:00.000Z';
    const createdSlot: Availability = {
      id: 'availability-new',
      assetId: ASSET.id,
      status: 'AVAILABLE',
      startAt,
      endAt,
      priceAmount: 250000,
      currency: 'IDR',
      notes: 'Slot produksi pagi.',
    };
    api.createAvailability.mockReturnValue(of(createdSlot));
    component.setTab('SCHEDULES');
    component.openScheduleForm();
    component.scheduleForm.patchValue({
      startAt: toDatetimeLocalValue(startAt),
      endAt: toDatetimeLocalValue(endAt),
      priceAmount: 250000,
      currency: 'IDR',
      status: 'AVAILABLE',
      notes: 'Slot produksi pagi.',
    });
    fixture.detectChanges();

    expect(component.schedulePlanResult().plan).toEqual(
      expect.objectContaining({
        unitPriceAmount: 250000,
      }),
    );
    expect(component.canCreateSchedule()).toBe(true);
    expect(
      fixture.nativeElement.querySelector('.availability-plan-preview')?.textContent,
    ).toContain('Tarif sewa');
    expect(
      fixture.nativeElement.querySelector('.availability-plan-preview')?.textContent,
    ).not.toContain('750.000');

    component.createSchedule();

    expect(api.createAvailability).toHaveBeenCalledTimes(1);
    expect(api.createAvailability).toHaveBeenCalledWith(ASSET.id, {
      operatingHours: null,
      startAt,
      endAt,
      priceAmount: 250000,
      currency: 'IDR',
      status: 'AVAILABLE',
      notes: 'Slot produksi pagi.',
    });
    expect(component.showScheduleCreator()).toBe(false);
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toBe(
      'Jadwal baru berhasil ditambahkan.',
    );
  });

  it('guides a seller through the produk creator before saving the draft', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    component.openListingForm();

    component.nextListingCreatorStep();
    expect(component.listingCreatorStep()).toBe(1);
    expect(component.listingForm.controls.categoryId.touched).toBe(true);

    component.selectCategory(CATEGORY.id);
    component.nextListingCreatorStep();
    expect(component.listingCreatorStep()).toBe(2);

    component.listingForm.patchValue({
      name: 'Studio Podcast Jakarta',
      description: 'Studio lengkap untuk produksi podcast perusahaan.',
      termsText:
        'Perubahan jadwal dikonfirmasi paling lambat H-1.\nDilarang membawa makanan ke studio.',
      baseLocation: 'Jakarta Selatan',
      serviceArea: 'Jabodetabek',
    });
    component.nextListingCreatorStep();
    expect(component.listingCreatorStep()).toBe(3);

    component.nextListingCreatorStep();
    fixture.detectChanges();
    expect(component.listingCreatorStep()).toBe(4);
    expect(fixture.nativeElement.textContent).toContain('Periksa draf sebelum disimpan');

    component.createListing();
    fixture.detectChanges();

    expect(api.createListing).toHaveBeenCalledTimes(1);
    expect(api.createListing).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Studio Podcast Jakarta',
        categoryId: CATEGORY.id,
        baseLocation: 'Jakarta Selatan',
        terms: [
          'Perubahan jadwal dikonfirmasi paling lambat H-1.',
          'Dilarang membawa makanan ke studio.',
        ],
        attributeValues: [],
      }),
    );
    expect(component.createdListing()?.id).toBe('asset-draft');
    expect(fixture.nativeElement.textContent).toContain('Draf berhasil dibuat');
    expect(fixture.nativeElement.textContent).toContain('Lengkapi produk');
    const navigate = jest
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockReset()
      .mockResolvedValue(true);
    component.continueCreatedListing();
    expect(navigate).toHaveBeenCalledWith(['/assets', 'asset-draft'], {
      queryParams: { setup: '1' },
    });
  });

  it('keeps an API failure visible inside the produk creator', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    api.createListing.mockReturnValue(
      throwError(() => ({ error: { message: 'Draf produk gagal disimpan.' } })),
    );
    component.openListingForm();
    component.selectCategory(CATEGORY.id);
    component.listingForm.patchValue({
      name: 'Studio Podcast Jakarta',
      baseLocation: 'Jakarta Selatan',
    });

    component.createListing();
    fixture.detectChanges();

    expect(component.showListingCreator()).toBe(true);
    expect(
      fixture.nativeElement.querySelector('dialog app-feedback [role=alert]')?.textContent,
    ).toContain('Draf produk gagal disimpan.');
  });

  it('rejects more than ten seller terms before creating a produk', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    component.openListingForm();
    component.selectCategory(CATEGORY.id);
    component.listingForm.patchValue({
      name: 'Studio Podcast Jakarta',
      baseLocation: 'Jakarta Selatan',
      termsText: Array.from({ length: 11 }, (_, index) => `Ketentuan ${index + 1}`).join('\n'),
    });

    component.createListing();

    expect(component.listingForm.controls.termsText.hasError('listingTermsLimit')).toBe(true);
    expect(api.createListing).not.toHaveBeenCalled();
  });

  it('forces trackingMode to NONE when category has tracking disabled even in MOVING mode', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    component.openListingForm();
    component.selectCategory(CATEGORY.id);
    component.setLocationMode('MOVING');
    component.trackingMode.set('SIMULATED');
    component.listingForm.patchValue({
      name: 'Studio Podcast Jakarta',
      baseLocation: 'Jakarta Selatan',
      defaultPriceAmount: 250000,
    });

    component.createListing();
    expect(api.createListing).toHaveBeenCalledWith(
      expect.objectContaining({
        locationMode: 'MOVING',
        trackingMode: 'NONE',
      }),
    );

    component.setLocationMode('FIXED');
    expect(component.trackingMode()).toBe('NONE');
  });

  it('does not overwrite saved draft when openListingForm is called before bookingPolicy resolves', async () => {
    const policy$ = new Subject<{
      userId: string;
      verificationStatus: string;
      sellerKybRequired: boolean;
      buyerKycRequired: boolean;
      buyerKycThresholdAmount: null;
      listingApprovalRequired: boolean;
      defaultCurrency: string;
    }>();
    saveFormDraft('imani.listing-draft.seller-delayed.catalog', {
      form: {
        name: 'Kamera Sony FX3',
        categoryId: CATEGORY.id,
        baseLocation: 'Bandung',
      },
    });

    const api = {
      getBookingPolicy: jest.fn().mockReturnValue(policy$.asObservable()),
      listMyListings: jest.fn().mockReturnValue(of(pageResult([ASSET]))),
      listCategories: jest.fn().mockReturnValue(of(pageResult([CATEGORY]))),
      listAvailabilities: jest.fn().mockReturnValue(of(pageResult([EXISTING_SLOT]))),
      createListing: jest.fn(),
      createAvailability: jest.fn(),
    };
    await TestBed.configureTestingModule({
      imports: [AssetsPage],
      providers: [
        provideRouter([]),
        { provide: SellerApiService, useValue: api },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap({}) } },
        },
        { provide: ReverseBidDraftService, useValue: { read: () => null } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(AssetsPage);
    fixture.detectChanges();
    const component = fixture.componentInstance;

    component.openListingForm();
    fixture.detectChanges();
    expect(component.listingForm.controls.name.value).toBe('');

    policy$.next({
      userId: 'seller-delayed',
      verificationStatus: 'VERIFIED',
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: null,
      listingApprovalRequired: true,
      defaultCurrency: 'IDR',
    });
    fixture.detectChanges();

    expect(component.listingForm.controls.name.value).toBe('Kamera Sony FX3');
    clearFormDraft('imani.listing-draft.seller-delayed.catalog');
  });
});
