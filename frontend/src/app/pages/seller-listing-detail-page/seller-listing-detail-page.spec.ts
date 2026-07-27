import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import {
  Asset,
  Availability,
  Category,
  Notification,
  User,
} from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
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
  status: 'ACTIVE',
  attributes: [
    {
      id: 'attribute-1',
      label: 'Kapasitas Ruangan',
      isRequired: true,
      isFilterable: true,
      sortOrder: 0,
      attributeType: {
        id: 'type-1',
        code: 'NUMERIC_SPEC',
        name: 'Numeric Spec',
        valueType: 'NUMBER',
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

function pageResult<T>(items: T[]) {
  return {
    items,
    meta: { page: 1, limit: 100, total: items.length, totalPages: items.length ? 1 : 0 },
  };
}

async function render(queryTab: string | null = null) {
  const api = jasmine.createSpyObj<SellerApiService>('SellerApiService', [
    'getListing',
    'listCategories',
    'listAvailabilities',
    'updateListing',
    'submitListing',
    'deactivateListing',
    'archiveListing',
    'createAvailability',
    'updateAvailability',
    'cancelAvailability',
  ]);
  api.getListing.and.returnValue(of(ASSET));
  api.listCategories.and.returnValue(of(pageResult([CATEGORY])));
  api.listAvailabilities.and.returnValue(of(pageResult([AVAILABLE_SLOT, RESERVED_SLOT])));
  api.updateListing.and.callFake((_id, payload) =>
    of({
      ...ASSET,
      name: payload.name || ASSET.name,
      description: payload.description ?? ASSET.description,
      categoryId: payload.categoryId || ASSET.categoryId,
      baseLocation: payload.baseLocation || ASSET.baseLocation,
      serviceArea: payload.serviceArea ?? ASSET.serviceArea,
      updatedAt: '2026-07-27T03:00:00.000Z',
    }),
  );
  api.updateAvailability.and.callFake((_assetId, _availabilityId, payload) =>
    of({ ...AVAILABLE_SLOT, ...payload }),
  );

  await TestBed.configureTestingModule({
    imports: [SellerListingDetailPage],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            paramMap: { get: () => ASSET.id },
            queryParamMap: { get: () => queryTab },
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
  afterEach(() => TestBed.resetTestingModule());

  it('loads the listing and saves category-driven edits', async () => {
    const { fixture, api } = await render();
    const component = fixture.componentInstance;

    expect(component.asset()?.name).toBe(ASSET.name);
    expect(component.readinessCount()).toBe(4);
    expect(fixture.nativeElement.textContent).toContain('Spesifikasi layanan');

    component.startEditing();
    component.listingForm.controls.name.setValue('Ruang Rapat Sudirman');
    component.saveListing();
    fixture.detectChanges();

    expect(api.updateListing).toHaveBeenCalledWith(
      ASSET.id,
      jasmine.objectContaining({
        name: 'Ruang Rapat Sudirman',
        categoryId: CATEGORY.id,
        attributeValues: [{ categoryAttributeId: 'attribute-1', value: 30 }],
      }),
    );
    expect(component.editingListing()).toBeFalse();
    expect(component.asset()?.name).toBe('Ruang Rapat Sudirman');
  });

  it('renders the monthly calendar and updates only manageable schedules', async () => {
    const { fixture, api } = await render('availability');
    const component = fixture.componentInstance;

    component.calendarCursor.set(new Date(2099, 7, 1));
    fixture.detectChanges();

    expect(component.activeTab()).toBe('AVAILABILITY');
    expect(component.monthSummary()).toEqual({ available: 1, reserved: 1, blocked: 0 });
    expect(component.canManageAvailability(AVAILABLE_SLOT)).toBeTrue();
    expect(component.canManageAvailability(RESERVED_SLOT)).toBeFalse();

    component.openEditSchedule(AVAILABLE_SLOT);
    component.scheduleForm.controls.priceAmount.setValue(825000);
    component.saveAvailability();
    fixture.detectChanges();

    expect(api.updateAvailability).toHaveBeenCalledWith(
      ASSET.id,
      AVAILABLE_SLOT.id,
      jasmine.objectContaining({ priceAmount: 825000 }),
    );
    expect(component.availabilities()[0].priceAmount).toBe(825000);
    expect(component.notice()).toBe('Perubahan jadwal berhasil disimpan.');
  });
});
