import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { AdminMarketplaceApiService } from '../../core/admin-marketplace-api.service';
import {
  AttributeType,
  Category,
  CategoryAttribute,
  MarketplaceConfig,
  PageResult,
  User,
} from '../../core/models';
import { SessionMode, SessionService } from '../../core/session.service';
import { AdminMarketplaceConfigPage } from './admin-marketplace-config-page';
import { ToastService } from '../../shared/feedback/toast.service';

const admin: User = {
  id: 'admin-config-1',
  name: 'Admin Config',
  email: 'admin.config@imaniprima.local',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['ADMIN'],
};

const config: MarketplaceConfig = {
  id: 'config-1',
  listingApprovalRequired: true,
  sellerKybRequired: true,
  buyerKycRequired: false,
  buyerKycThresholdAmount: 5000000,
  marketplaceMode: 'MULTI_SELLER',
  defaultCurrency: 'IDR',
  paymentSimulationMode: 'WALLET',
  createdAt: '2026-07-28T01:00:00.000Z',
  updatedAt: '2026-07-28T01:00:00.000Z',
};

const numberType: AttributeType = {
  id: 'type-number',
  code: 'NUMERIC_SPEC',
  name: 'Numeric Spec',
  valueType: 'NUMBER',
  description: 'Numeric specification.',
  isActive: true,
};

const selectType: AttributeType = {
  id: 'type-select',
  code: 'SINGLE_SELECT_SPEC',
  name: 'Single Select Spec',
  valueType: 'SINGLE_SELECT',
  description: 'Single option.',
  isActive: true,
};

function category(overrides: Partial<Category> = {}): Category {
  return {
    id: 'category-1',
    name: 'Sewa Peralatan',
    slug: 'equipment-rental',
    description: 'Kategori penyewaan peralatan.',
    durationUnit: 'day',
    status: 'ACTIVE',
    attributes: [
      {
        id: 'attribute-1',
        categoryId: 'category-1',
        attributeTypeId: numberType.id,
        label: 'Beban Maksimum',
        isRequired: true,
        isFilterable: true,
        isActive: true,
        validation: { min: 0 },
        sortOrder: 0,
        attributeType: numberType,
      },
    ],
    ...overrides,
  };
}

function pageResult(items: Category[]): PageResult<Category> {
  return {
    items,
    meta: {
      page: 1,
      limit: 100,
      total: items.length,
      totalPages: items.length ? 1 : 0,
    },
  };
}

describe('AdminMarketplaceConfigPage', () => {
  let fixture: ComponentFixture<AdminMarketplaceConfigPage>;
  let component: AdminMarketplaceConfigPage;
  let marketplaceApi: {
    [
      K in
        | 'getConfig'
        | 'updateConfig'
        | 'listCategories'
        | 'createCategory'
        | 'updateCategory'
        | 'archiveCategory'
        | 'listAttributeTypes'
        | 'createCategoryAttribute'
        | 'updateCategoryAttribute'
        | 'removeCategoryAttribute'
    ]: jest.Mock<AdminMarketplaceApiService[K]>;
  };
  let sessionUser: ReturnType<typeof signal<User>>;
  let sessionMode: ReturnType<typeof signal<SessionMode>>;

  beforeEach(async () => {
    sessionUser = signal({ ...admin });
    sessionMode = signal<SessionMode>('api');
    marketplaceApi = {
      getConfig: jest.fn<AdminMarketplaceApiService['getConfig']>(),
      updateConfig: jest.fn<AdminMarketplaceApiService['updateConfig']>(),
      listCategories: jest.fn<AdminMarketplaceApiService['listCategories']>(),
      createCategory: jest.fn<AdminMarketplaceApiService['createCategory']>(),
      updateCategory: jest.fn<AdminMarketplaceApiService['updateCategory']>(),
      archiveCategory: jest.fn<AdminMarketplaceApiService['archiveCategory']>(),
      listAttributeTypes: jest.fn<AdminMarketplaceApiService['listAttributeTypes']>(),
      createCategoryAttribute: jest.fn<AdminMarketplaceApiService['createCategoryAttribute']>(),
      updateCategoryAttribute: jest.fn<AdminMarketplaceApiService['updateCategoryAttribute']>(),
      removeCategoryAttribute: jest.fn<AdminMarketplaceApiService['removeCategoryAttribute']>(),
    };
    marketplaceApi.getConfig.mockReturnValue(of(config));
    marketplaceApi.listCategories.mockReturnValue(of(pageResult([category()])));
    marketplaceApi.listAttributeTypes.mockReturnValue(of([numberType, selectType]));

    await TestBed.configureTestingModule({
      imports: [AdminMarketplaceConfigPage],
      providers: [
        {
          provide: SessionService,
          useValue: {
            user: sessionUser,
            mode: sessionMode,
          },
        },
        { provide: AdminMarketplaceApiService, useValue: marketplaceApi },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminMarketplaceConfigPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('loads global policy, category attributes, and the predefined type library', () => {
    expect(marketplaceApi.getConfig).toHaveBeenCalledTimes(1);
    expect(marketplaceApi.listCategories).toHaveBeenCalledTimes(1);
    expect(marketplaceApi.listCategories).toHaveBeenCalledWith();
    expect(marketplaceApi.listAttributeTypes).toHaveBeenCalledTimes(1);
    expect(marketplaceApi.listAttributeTypes).toHaveBeenCalledWith();
    expect(component.configDraft()?.defaultCurrency).toBe('IDR');
    expect(component.activeCategoryCount()).toBe(1);
    expect(component.totalAttributeCount()).toBe(1);
    expect(component.selectedCategory()?.name).toBe('Sewa Peralatan');
    expect(component.attributeTypeName(numberType)).toBe('Spesifikasi angka');
    expect(component.attributeTypeDescription(selectType)).toContain('daftar nilai');
  });

  it('shows a recoverable load state without presenting stale configuration', () => {
    marketplaceApi.getConfig.mockReturnValue(
      throwError(() => new Error('Marketplace API tidak terhubung.')),
    );

    component.load();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(true);
    expect(component.config()).toBeNull();
    expect(component.categories()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Konfigurasi belum dapat dimuat');

    marketplaceApi.getConfig.mockReturnValue(of(config));
    (fixture.nativeElement.querySelector('.load-failure button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBe(false);
    expect(component.config()?.id).toBe(config.id);
  });

  it('saves marketplace policy changes as an explicit API payload', () => {
    const updatedConfig: MarketplaceConfig = {
      ...config,
      listingApprovalRequired: false,
      buyerKycRequired: true,
      paymentSimulationMode: 'MARK_AS_PAID',
    };
    marketplaceApi.updateConfig.mockReturnValue(of(updatedConfig));

    component.setPolicyBoolean('listingApprovalRequired', {
      target: { checked: false },
    } as unknown as Event);
    component.setPolicyBoolean('buyerKycRequired', {
      target: { checked: true },
    } as unknown as Event);
    component.setPaymentMode('MARK_AS_PAID');
    component.saveConfig();

    expect(marketplaceApi.updateConfig).toHaveBeenCalledTimes(1);
    expect(marketplaceApi.updateConfig).toHaveBeenCalledWith({
      listingApprovalRequired: false,
      buyerKycRequired: true,
      paymentSimulationMode: 'MARK_AS_PAID',
    });
    expect(component.configDirty()).toBe(false);
    // A saved policy is a result, not a decision: it is confirmed by a toast.
    expect(TestBed.inject(ToastService).toasts().at(-1)?.message).toContain('berhasil disimpan');
  });

  it('creates a generic category without vertical-specific fields', () => {
    const createdCategory = category({
      id: 'category-venue',
      name: 'Sewa Venue',
      slug: 'venue-rental',
      description: 'Kategori penyewaan venue.',
      attributes: [],
    });
    marketplaceApi.createCategory.mockReturnValue(of(createdCategory));

    component.setSection('CATEGORIES');
    component.openCreateCategory();
    component.updateCategoryDraft('name', {
      target: { value: 'Sewa Venue' },
    } as unknown as Event);
    component.updateCategoryDraft('slug', {
      target: { value: 'venue-rental' },
    } as unknown as Event);
    component.updateCategoryDraft('description', {
      target: { value: 'Kategori penyewaan venue.' },
    } as unknown as Event);
    component.saveCategory();

    expect(marketplaceApi.createCategory).toHaveBeenCalledTimes(1);
    expect(marketplaceApi.createCategory).toHaveBeenCalledWith({
      name: 'Sewa Venue',
      slug: 'venue-rental',
      description: 'Kategori penyewaan venue.',
      durationUnit: 'day',
      trackingEnabled: false,
    });
    expect(component.selectedCategory()?.id).toBe('category-venue');
    expect(component.activeCategoryCount()).toBe(2);
  });

  it('lets the admin allow simulated tracking for a category', () => {
    marketplaceApi.updateCategory.mockReturnValue(of(category({ trackingEnabled: true })));
    component.setSection('CATEGORIES');
    component.openEditCategory();
    fixture.detectChanges();

    const toggle = Array.from<HTMLLabelElement>(
      fixture.nativeElement.querySelectorAll('label.toggle-row'),
    ).find((row) => row.textContent?.includes('Unit dapat dilacak'));
    const checkbox = toggle?.querySelector('input') as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    component.saveCategory();

    expect(marketplaceApi.updateCategory).toHaveBeenCalledWith(
      'category-1',
      expect.objectContaining({ trackingEnabled: true }),
    );
  });

  it('validates and creates a single-select category attribute', () => {
    const createdAttribute: CategoryAttribute = {
      id: 'attribute-condition',
      categoryId: 'category-1',
      attributeTypeId: selectType.id,
      label: 'Kondisi Peralatan',
      isRequired: true,
      isFilterable: true,
      isActive: true,
      options: { values: ['NEW', 'GOOD', 'FAIR'] },
      validation: null,
      sortOrder: 1,
      attributeType: selectType,
    };
    marketplaceApi.createCategoryAttribute.mockReturnValue(of(createdAttribute));

    component.setSection('CATEGORIES');
    component.openCreateAttribute();
    component.updateAttributeText('attributeTypeId', {
      target: { value: selectType.id },
    } as unknown as Event);
    component.updateAttributeText('label', {
      target: { value: 'Kondisi Peralatan' },
    } as unknown as Event);
    component.updateAttributeText('optionsText', {
      target: { value: 'NEW, GOOD, FAIR' },
    } as unknown as Event);
    component.updateAttributeBoolean('isRequired', {
      target: { checked: true },
    } as unknown as Event);
    component.updateAttributeBoolean('isFilterable', {
      target: { checked: true },
    } as unknown as Event);
    component.saveAttribute();

    expect(marketplaceApi.createCategoryAttribute).toHaveBeenCalledTimes(1);
    expect(marketplaceApi.createCategoryAttribute).toHaveBeenCalledWith('category-1', {
      attributeTypeId: selectType.id,
      label: 'Kondisi Peralatan',
      isRequired: true,
      isFilterable: true,
      options: { values: ['NEW', 'GOOD', 'FAIR'] },
      validation: null,
      sortOrder: 1,
    });
    expect(component.totalAttributeCount()).toBe(2);
  });

  it.each(['-1', '0', '1.5', ''])('does not silently clamp invalid display order %s', (value) => {
    component.setSection('CATEGORIES');
    component.openCreateAttribute();
    component.updateAttributeSortOrder({ target: { value } } as unknown as Event);
    component.saveAttribute();
    expect(component.attributeFormError()).toContain('Urutan tampilan');
    expect(marketplaceApi.createCategoryAttribute).not.toHaveBeenCalled();
  });

  it('requires confirmation before deactivating a category attribute', () => {
    const existingAttribute = category().attributes?.[0] as CategoryAttribute;
    const inactiveAttribute: CategoryAttribute = {
      ...existingAttribute,
      isActive: false,
      usage: {
        listingValues: 2,
        jobRequestValues: 1,
        total: 3,
      },
    };
    marketplaceApi.updateCategoryAttribute.mockReturnValue(of(inactiveAttribute));

    component.setSection('CATEGORIES');
    component.requestAttributeStatus(existingAttribute, false);

    expect(marketplaceApi.updateCategoryAttribute).not.toHaveBeenCalled();
    expect(component.pendingStatusAttribute()?.id).toBe(existingAttribute.id);

    component.confirmAttributeStatus();

    expect(marketplaceApi.updateCategoryAttribute).toHaveBeenCalledTimes(1);
    expect(marketplaceApi.updateCategoryAttribute).toHaveBeenCalledWith(
      'category-1',
      existingAttribute.id,
      {
        isActive: false,
      },
    );
    expect(component.totalAttributeCount()).toBe(0);
    expect(component.attributeUsageTotal(inactiveAttribute)).toBe(3);
    expect(component.notice()).toContain('tanpa menghapus data lama');
  });

  it('edits display labels while preserving option codes and other configuration', () => {
    const attribute: CategoryAttribute = {
      ...category().attributes![0],
      attributeTypeId: selectType.id,
      attributeType: selectType,
      options: { values: ['A', 'B'], labels: { A: 'Pilihan lama' }, placeholder: 'Pilih kondisi' },
    };
    component.categories.set([category({ attributes: [attribute] })]);
    marketplaceApi.updateCategoryAttribute.mockReturnValue(of(attribute));
    component.openEditAttribute(attribute);
    component.updateOptionLabel('A', { target: { value: 'Pilihan baru' } } as unknown as Event);
    component.saveAttribute();
    expect(marketplaceApi.updateCategoryAttribute).toHaveBeenLastCalledWith(
      'category-1',
      attribute.id,
      expect.objectContaining({
        options: {
          values: ['A', 'B'],
          labels: { A: 'Pilihan baru' },
          placeholder: 'Pilih kondisi',
        },
      }),
    );
  });

  it('lets Admin bind a location explicitly and restore legacy automatic behavior', () => {
    const locationType: AttributeType = {
      ...numberType,
      id: 'type-location',
      code: 'LOCATION',
      valueType: 'LOCATION',
    };
    component.attributeTypes.set([locationType]);
    const attribute: CategoryAttribute = {
      ...category().attributes![0],
      attributeTypeId: locationType.id,
      attributeType: locationType,
      options: { addressSource: 'MANUAL', placeholder: 'Area' },
    };
    component.categories.set([category({ attributes: [attribute] })]);
    marketplaceApi.updateCategoryAttribute.mockReturnValue(of(attribute));
    component.openEditAttribute(attribute);
    component.updateAttributeText('addressSource', {
      target: { value: 'PRIMARY_AREA' },
    } as unknown as Event);
    component.saveAttribute();
    expect(marketplaceApi.updateCategoryAttribute).toHaveBeenLastCalledWith(
      'category-1',
      attribute.id,
      expect.objectContaining({ options: { addressSource: 'PRIMARY_AREA', placeholder: 'Area' } }),
    );
    component.openEditAttribute(attribute);
    component.updateAttributeText('addressSource', { target: { value: '' } } as unknown as Event);
    component.saveAttribute();
    expect(marketplaceApi.updateCategoryAttribute).toHaveBeenLastCalledWith(
      'category-1',
      attribute.id,
      expect.objectContaining({ options: { placeholder: 'Area' } }),
    );
  });

  it('requires confirmation before archiving a category', () => {
    const archivedCategory = category({ status: 'ARCHIVED' });
    marketplaceApi.archiveCategory.mockReturnValue(of(archivedCategory));

    component.setSection('CATEGORIES');
    component.requestCategoryStatus('ARCHIVED');

    expect(marketplaceApi.archiveCategory).not.toHaveBeenCalled();
    expect(component.pendingCategoryStatus()).toBe('ARCHIVED');

    component.confirmCategoryStatus();

    expect(marketplaceApi.archiveCategory).toHaveBeenCalledTimes(1);
    expect(marketplaceApi.archiveCategory).toHaveBeenCalledWith('category-1');
    expect(component.archivedCategoryCount()).toBe(1);
    expect(component.notice()).toContain('diarsipkan');
  });

  it('keeps editor and confirmation state while saving', () => {
    component.categoryEditorMode.set('CREATE');
    component.attributeEditorOpen.set(true);
    component.pendingCategoryStatus.set('ARCHIVED');
    component.pendingAttributeStatus.set({ attributeId: 'attribute-1', targetActive: false });
    component.actionBusy.set('category');
    component.closeCategoryEditor();
    component.closeAttributeEditor();
    component.cancelCategoryStatus();
    component.cancelAttributeStatus();
    expect(component.categoryEditorMode()).toBe('CREATE');
    expect(component.attributeEditorOpen()).toBe(true);
    expect(component.pendingCategoryStatus()).toBe('ARCHIVED');
    expect(component.pendingAttributeStatus()).not.toBeNull();
    component.actionBusy.set(null);
    component.closeCategoryEditor();
    component.closeAttributeEditor();
    component.cancelCategoryStatus();
    component.cancelAttributeStatus();
    expect(component.categoryEditorMode()).toBeNull();
    expect(component.attributeEditorOpen()).toBe(false);
    expect(component.pendingCategoryStatus()).toBeNull();
    expect(component.pendingAttributeStatus()).toBeNull();
  });

  it('rejects 1-char slug, omits empty slug on EDIT, and only offers backend-supported duration units', () => {
    marketplaceApi.updateCategory.mockReturnValue(of(category()));
    component.setSection('CATEGORIES');
    component.openEditCategory();

    component.updateCategoryDraft('slug', { target: { value: 'a' } } as unknown as Event);
    component.saveCategory();
    expect(component.categoryFormError()).toContain('Slug minimal 2 karakter');
    expect(marketplaceApi.updateCategory).not.toHaveBeenCalled();

    component.updateCategoryDraft('slug', { target: { value: '' } } as unknown as Event);
    component.saveCategory();
    expect(marketplaceApi.updateCategory).toHaveBeenCalledWith(
      'category-1',
      expect.not.objectContaining({ slug: '' }),
    );

    component.openCreateCategory();
    fixture.detectChanges();
    const optionValues = Array.from(
      fixture.nativeElement.querySelectorAll('select option') as NodeListOf<HTMLOptionElement>,
    ).map((option) => option.value);
    expect(optionValues).not.toContain('minute');
    expect(optionValues).not.toContain('month');
    expect(optionValues).not.toContain('service');
  });

  it('explains marketplace mode and payment simulation choices inline', () => {
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Banyak Seller dapat mendaftar');
    expect(fixture.nativeElement.textContent).toContain('mengisi saldo wallet simulasi');

    component.setMarketplaceMode('SINGLE_SELLER');
    component.setPaymentMode('MARK_AS_PAID');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Hanya satu pengelola atau Seller');
    expect(fixture.nativeElement.textContent).toContain('tanpa pemotongan saldo wallet');
  });
});
