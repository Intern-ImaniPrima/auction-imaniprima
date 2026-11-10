import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import type { Asset, Availability, Category } from '../../core/models';
import { toDatetimeLocalValue } from '../../core/rental-booking';
import { SellerApiService } from '../../core/seller-api.service';
import { ReverseBidDraftService } from '../../core/reverse-bid-draft.service';
import { AssetsPage } from './assets-page';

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

async function render() {
  const api = {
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
      { provide: ReverseBidDraftService, useValue: { read: () => null } },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(AssetsPage);
  fixture.detectChanges();
  return { fixture, api };
}

describe('AssetsPage availability planner', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('falls back to a listing icon when its thumbnail fails to load', async () => {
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
    expect(component.notice()).toBe('Jadwal baru berhasil ditambahkan.');
  });

  it('guides a seller through the listing creator before saving the draft', async () => {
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
    expect(fixture.nativeElement.textContent).toContain('Tinjau draft sebelum disimpan');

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
    expect(fixture.nativeElement.textContent).toContain('Draft berhasil dibuat');
    expect(fixture.nativeElement.textContent).toContain('Lengkapi listing');
    const navigate = jest
      .spyOn(TestBed.inject(Router), 'navigate')
      .mockReset()
      .mockResolvedValue(true);
    component.continueCreatedListing();
    expect(navigate).toHaveBeenCalledWith(['/assets', 'asset-draft'], {
      queryParams: { setup: '1' },
    });
  });

  it('keeps an API failure visible inside the listing creator', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;
    api.createListing.mockReturnValue(
      throwError(() => ({ error: { message: 'Draft listing gagal disimpan.' } })),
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
    expect(fixture.nativeElement.querySelector('.modal-feedback')?.textContent).toContain(
      'Draft listing gagal disimpan.',
    );
  });

  it('rejects more than ten seller terms before creating a listing', async () => {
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
});
