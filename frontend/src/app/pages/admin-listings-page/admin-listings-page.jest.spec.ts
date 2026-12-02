import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { Asset, User } from '../../core/models';
import { SessionMode, SessionService } from '../../core/session.service';
import { AdminListingsPage } from './admin-listings-page';

const admin: User = {
  id: 'admin-listing-1',
  name: 'Admin Produk',
  email: 'admin.listing@imaniprima.local',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['ADMIN'],
};

function listing(overrides: Partial<Asset> = {}): Asset {
  return {
    id: 'listing-1',
    ownerId: 'seller-1',
    categoryId: 'category-courier',
    name: 'Kurir Dokumen Korporat',
    description: 'Pengiriman dokumen sensitif dengan bukti serah terima.',
    assetType: 'COURIER_SERVICE',
    status: 'PENDING_APPROVAL',
    baseLocation: 'Jakarta Selatan',
    serviceArea: 'Jabodetabek',
    capacityValue: 40,
    capacityUnit: 'dokumen/hari',
    metadata: {
      imageUrl: '/images/marketplace/courier-service.jpg',
    },
    terms: [
      'Dokumen harus sudah dikemas sebelum penjemputan.',
      'Perubahan jadwal dikonfirmasi paling lambat H-1.',
    ],
    submittedAt: '2026-07-28T04:00:00.000Z',
    reviewerId: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: '2026-07-28T03:00:00.000Z',
    owner: {
      id: 'seller-1',
      name: 'Seller Kurir Utama',
      email: 'seller.kurir@example.com',
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
    },
    reviewer: null,
    category: {
      id: 'category-courier',
      name: 'Layanan Kurir',
      slug: 'layanan-kurir',
      durationUnit: 'HOUR',
      status: 'ACTIVE',
    },
    attributeValues: [
      {
        id: 'attribute-value-1',
        assetId: 'listing-1',
        categoryAttributeId: 'category-attribute-1',
        value: 'Van tertutup',
        normalizedText: 'van tertutup',
        categoryAttribute: {
          id: 'category-attribute-1',
          label: 'Jenis kendaraan',
          isRequired: true,
          isFilterable: true,
          sortOrder: 1,
          attributeType: {
            id: 'attribute-type-1',
            code: 'SHORT_TEXT',
            name: 'Teks singkat',
            valueType: 'TEXT',
          },
        },
      },
    ],
    ...overrides,
  };
}

describe('AdminListingsPage', () => {
  let fixture: ComponentFixture<AdminListingsPage>;
  let component: AdminListingsPage;
  let assets: Asset[];
  let adminApi: { [K in 'listAssets' | 'reviewAsset']: jest.Mock<AdminApiService[K]> };
  let sessionUser: ReturnType<typeof signal<User>>;
  let sessionMode: ReturnType<typeof signal<SessionMode>>;

  beforeEach(async () => {
    assets = [
      listing(),
      listing({
        id: 'listing-2',
        name: 'Gudang Transit Aktif',
        assetType: 'WAREHOUSE',
        status: 'ACTIVE',
        categoryId: 'category-warehouse',
        category: {
          id: 'category-warehouse',
          name: 'Sewa Gudang',
          slug: 'sewa-gudang',
          durationUnit: 'DAY',
          status: 'ACTIVE',
        },
        reviewedAt: '2026-07-27T05:00:00.000Z',
        reviewNote: 'Informasi produk lengkap.',
        reviewerId: admin.id,
        reviewer: admin,
      }),
    ];

    sessionUser = signal({ ...admin });
    sessionMode = signal<SessionMode>('api');
    adminApi = {
      listAssets: jest.fn<AdminApiService['listAssets']>(),
      reviewAsset: jest.fn<AdminApiService['reviewAsset']>(),
    };
    adminApi.listAssets.mockImplementation((options = {}) => {
      const filtered = assets
        .filter((item) => !options.status || item.status === options.status)
        .filter(
          (item) =>
            !options.q || JSON.stringify(item).toLowerCase().includes(options.q.toLowerCase()),
        );
      const page = options.page ?? 1,
        limit = options.limit ?? 20;
      return of({
        items: filtered.slice((page - 1) * limit, page * limit),
        meta: {
          page,
          limit,
          total: filtered.length,
          totalPages: Math.ceil(filtered.length / limit),
        },
      });
    });

    await TestBed.configureTestingModule({
      imports: [AdminListingsPage],
      providers: [
        {
          provide: SessionService,
          useValue: {
            user: sessionUser,
            mode: sessionMode,
          },
        },
        { provide: AdminApiService, useValue: adminApi },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminListingsPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('loads produk counts and defaults to the approval queue', () => {
    expect(adminApi.listAssets).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, limit: 20 }),
    );
    expect(component.counts()).toEqual({
      ALL: 2,
      PENDING_APPROVAL: 1,
      ACTIVE: 1,
      REJECTED: 0,
    });
    expect(component.filteredAssets().map((asset) => asset.id)).toEqual(['listing-1']);
    expect(component.selectedAsset()?.name).toBe('Kurir Dokumen Korporat');
  });

  it('opens a mobile review and returns to the queue without losing selection', () => {
    const asset = component.selectedAsset()!;
    expect(component.mobileReviewOpen()).toBe(false);
    component.selectAsset(asset);
    fixture.detectChanges();
    expect(component.mobileReviewOpen()).toBe(true);
    component.closeMobileReview();
    fixture.detectChanges();
    expect(component.mobileReviewOpen()).toBe(false);
    expect(component.selectedAsset()?.id).toBe(asset.id);
  });

  it('separates a failed load from an empty review queue and supports retry', () => {
    adminApi.listAssets.mockReturnValue(throwError(() => new Error('Admin API tidak terhubung.')));

    component.load();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(true);
    expect(component.assets()).toEqual([]);
    expect(fixture.nativeElement.querySelector('.admin-listings-page').classList).toContain(
      'load-failed',
    );
    expect(fixture.nativeElement.textContent).toContain('Antrean produk belum dapat dimuat');

    adminApi.listAssets.mockReturnValue(
      of({ items: [], meta: { page: 1, limit: 20, total: 0, totalPages: 0 } }),
    );
    (
      fixture.nativeElement.querySelector('.admin-load-failure button') as HTMLButtonElement
    ).click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(component.assets()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Tidak ada produk');
  });

  it('presents category attributes and a validated produk image', () => {
    const asset = component.selectedAsset()!;

    expect(component.displayImage(asset)).toBe('/images/marketplace/courier-service.jpg');
    expect(component.listingAttributes(asset)).toHaveLength(1);
    expect(component.attributeValueLabel(asset.attributeValues![0])).toBe('Van tertutup');
    expect(component.listingReadyCount(asset)).toBe(4);
    expect(component.accountStatusLabel(asset.owner?.status)).toBe('Aktif');
    expect(component.durationUnitLabel(asset.category?.durationUnit)).toBe('Jam');
    expect(fixture.nativeElement.textContent).toContain('Jenis kendaraan');
    expect(fixture.nativeElement.textContent).toContain('Seller terverifikasi');
    expect(fixture.nativeElement.textContent).toContain(
      'Dokumen harus sudah dikemas sebelum penjemputan.',
    );
    expect(fixture.nativeElement.textContent).toContain('2 ketentuan');
  });

  it('marks incomplete publishing checks before an admin decides', () => {
    const incompleteListing = listing({
      description: '',
      metadata: null,
      owner: {
        id: 'seller-1',
        name: 'Seller Kurir Utama',
        email: 'seller.kurir@example.com',
        verificationStatus: 'PENDING',
        status: 'ACTIVE',
      },
      attributeValues: [
        {
          ...listing().attributeValues![0],
          value: '',
        },
      ],
    });

    expect(component.sellerReviewReady(incompleteListing)).toBe(false);
    expect(component.listingInformationReady(incompleteListing)).toBe(false);
    expect(component.listingAttributesReady(incompleteListing)).toBe(false);
    expect(component.listingMediaReady(incompleteListing)).toBe(false);
    expect(component.listingReadyCount(incompleteListing)).toBe(0);
    expect(component.listingReviewIssueCount(incompleteListing)).toBe(4);
  });

  it('shows every uploaded image and lets the reviewer change the active preview', () => {
    const asset = listing({
      media: [
        {
          id: 'media-cover',
          assetId: 'listing-1',
          url: '/images/marketplace/courier-service.jpg',
          originalName: 'courier-service.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 120,
          sortOrder: 0,
          createdAt: '2026-07-28T03:05:00.000Z',
        },
        {
          id: 'media-detail',
          assetId: 'listing-1',
          url: '/images/marketplace/warehouse-transit.jpg',
          originalName: 'warehouse-transit.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 140,
          sortOrder: 1,
          createdAt: '2026-07-28T03:06:00.000Z',
        },
      ],
    });
    component.assets.set([asset]);
    fixture.detectChanges();

    expect(component.listingMedia(asset).map((media) => media.id)).toEqual([
      'media-cover',
      'media-detail',
    ]);
    expect(component.displayImage(asset)).toBe('/images/marketplace/courier-service.jpg');

    component.selectMedia(1);
    fixture.detectChanges();

    expect(component.selectedMedia()?.id).toBe('media-detail');
    expect(component.displayImage(asset)).toBe('/images/marketplace/warehouse-transit.jpg');
    expect(fixture.nativeElement.textContent).toContain('Foto 2 dari 2');
  });

  it('opens the media inspector and supports keyboard gallery navigation', () => {
    const asset = listing({
      media: [
        {
          id: 'media-cover',
          assetId: 'listing-1',
          url: '/images/marketplace/courier-service.jpg',
          originalName: 'courier-service.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 120,
          width: 1440,
          height: 900,
          sortOrder: 0,
          createdAt: '2026-07-28T03:05:00.000Z',
        },
        {
          id: 'media-detail',
          assetId: 'listing-1',
          url: '/images/marketplace/warehouse-transit.jpg',
          originalName: 'warehouse-transit.jpg',
          mimeType: 'image/jpeg',
          sizeBytes: 140,
          width: 1600,
          height: 1000,
          sortOrder: 1,
          createdAt: '2026-07-28T03:06:00.000Z',
        },
      ],
    });
    component.assets.set([asset]);

    component.openMediaPreview(asset);

    expect(component.mediaPreviewOpen()).toBe(true);
    expect(component.mediaPositionLabel(asset)).toBe('Foto 1 dari 2');
    expect(component.selectedMediaMetadata()).toContain('1440 x 900 px');

    component.handleMediaPreviewKeydown(new KeyboardEvent('keydown', { key: 'ArrowRight' }));

    expect(component.selectedMediaIndex()).toBe(1);
    expect(component.selectedMediaName(asset)).toBe('warehouse-transit.jpg');

    component.handleMediaPreviewKeydown(new KeyboardEvent('keydown', { key: 'Escape' }));

    expect(component.mediaPreviewOpen()).toBe(false);
  });

  it('requires a seller-facing reason before rejection', () => {
    component.beginDecision('REJECT');

    expect(component.pendingDecision()).toBeNull();
    expect(component.reviewError()).toContain('alasan penolakan');

    component.updateReviewNote({
      target: { value: 'Foto layanan belum memperlihatkan kendaraan yang digunakan.' },
    } as unknown as Event);
    component.beginDecision('REJECT');

    expect(component.pendingDecision()).toBe('REJECT');
  });

  it('approves a produk and replaces it with the API response', () => {
    const approvedListing = listing({
      status: 'ACTIVE',
      reviewNote: 'Informasi layanan lengkap.',
      reviewedAt: '2026-07-28T05:00:00.000Z',
      reviewerId: admin.id,
      reviewer: admin,
    });
    adminApi.reviewAsset.mockReturnValue(of(approvedListing));
    assets[0] = approvedListing;
    component.updateReviewNote({
      target: { value: 'Informasi layanan lengkap.' },
    } as unknown as Event);

    expect(component.listingReviewIssueCount(component.selectedAsset()!)).toBe(0);

    component.beginDecision('APPROVE');
    component.confirmDecision();

    expect(adminApi.reviewAsset).toHaveBeenCalledTimes(1);
    expect(adminApi.reviewAsset).toHaveBeenCalledWith(
      'listing-1',
      'APPROVE',
      'Informasi layanan lengkap.',
    );
    expect(component.mobileReviewOpen()).toBe(false);
    expect(component.counts().PENDING_APPROVAL).toBe(0);
    expect(component.counts().ACTIVE).toBe(2);
    expect(component.notice()).toContain('sekarang aktif');
  });

  it('searches review history by seller and category', () => {
    jest.useFakeTimers();
    component.setFilter('ALL');
    component.setSearch({
      target: { value: 'sewa gudang' },
    } as unknown as Event);
    jest.advanceTimersByTime(250);
    jest.useRealTimers();

    expect(component.filteredAssets().map((asset) => asset.id)).toEqual(['listing-2']);
  });

  it('shows rental rate, optional deposit and unit stock in listing review details', () => {
    assets[0] = listing({
      defaultPriceAmount: 1100000,
      depositAmount: 500000,
      totalQuantity: 3,
    });
    component.load();
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent || '';
    expect(text).toContain('Tarif sewa');
    expect(text).toContain('1.100.000');
    expect(text).toContain('Deposit simulasi');
    expect(text).toContain('500.000');
    expect(text).toContain('Jumlah unit');
    expect(text).toContain('3 unit');
  });
});
