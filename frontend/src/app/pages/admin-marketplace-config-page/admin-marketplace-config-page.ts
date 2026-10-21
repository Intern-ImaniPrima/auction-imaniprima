import { Component, OnInit, computed, inject, signal } from '@angular/core';
import {
  LucideAlertTriangle,
  LucideArchive,
  LucideCheck,
  LucideChevronRight,
  LucideCircleDollarSign,
  LucideListFilter,
  LucidePencil,
  LucidePlus,
  LucideRefreshCw,
  LucideRotateCcw,
  LucideSave,
  LucideSearch,
  LucideSettings2,
  LucideShieldCheck,
  LucideStore,
  LucideTags,
  LucideX,
} from '@lucide/angular';
import { finalize, forkJoin } from 'rxjs';

import {
  AdminMarketplaceApiService,
  CategoryAttributeCreatePayload,
  CategoryCreatePayload,
  CategoryUpdatePayload,
  MarketplaceConfigUpdate,
} from '../../core/admin-marketplace-api.service';
import {
  AttributeType,
  AttributeValueType,
  Category,
  CategoryAttribute,
  CategoryStatus,
  MarketplaceConfig,
  MarketplaceMode,
  PaymentSimulationMode,
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { MoneyPipe } from '../../shared/money.pipe';

type WorkspaceSection = 'POLICIES' | 'CATEGORIES' | 'ATTRIBUTE_TYPES';
type CategoryFilter = 'ALL' | CategoryStatus;
type CategoryEditorMode = 'CREATE' | 'EDIT';

interface ConfigDraft {
  listingApprovalRequired: boolean;
  sellerKybRequired: boolean;
  buyerKycRequired: boolean;
  buyerKycThresholdAmount: number | null;
  marketplaceMode: MarketplaceMode;
  defaultCurrency: string;
  paymentSimulationMode: PaymentSimulationMode;
}

interface CategoryDraft {
  name: string;
  slug: string;
  description: string;
  durationUnit: string;
}

interface AttributeDraft {
  attributeTypeId: string;
  label: string;
  isRequired: boolean;
  isFilterable: boolean;
  sortOrder: number;
  optionsText: string;
  optionLabels: Record<string, string>;
  addressSource: string;
  minimum: string;
  maximum: string;
}

const EMPTY_CATEGORY_DRAFT: CategoryDraft = {
  name: '',
  slug: '',
  description: '',
  durationUnit: 'day',
};

const EMPTY_ATTRIBUTE_DRAFT: AttributeDraft = {
  attributeTypeId: '',
  label: '',
  isRequired: false,
  isFilterable: false,
  sortOrder: 0,
  optionsText: '',
  optionLabels: {},
  addressSource: '',
  minimum: '',
  maximum: '',
};

const ATTRIBUTE_TYPE_COPY: Readonly<Record<string, { name: string; description: string }>> = {
  DURATION_UNIT: {
    name: 'Satuan durasi',
    description: 'Satuan waktu untuk harga listing, seperti jam, hari, malam, atau layanan.',
  },
  TEXT_SPEC: {
    name: 'Spesifikasi teks',
    description: 'Isian teks bebas untuk informasi khusus yang berbeda pada setiap kategori.',
  },
  NUMERIC_SPEC: {
    name: 'Spesifikasi angka',
    description: 'Nilai numerik untuk kapasitas, batas beban, luas area, dan ukuran terukur lain.',
  },
  SINGLE_SELECT_SPEC: {
    name: 'Pilihan tunggal',
    description: 'Satu pilihan dari daftar nilai yang ditentukan oleh konfigurasi kategori.',
  },
  LOCATION: {
    name: 'Lokasi',
    description: 'Informasi lokasi aset, venue, atau cakupan area layanan seller.',
  },
  DIMENSION: {
    name: 'Dimensi',
    description: 'Ukuran terstruktur seperti panjang, lebar, tinggi, atau luas.',
  },
};

@Component({
  selector: 'app-admin-marketplace-config-page',
  imports: [
    MoneyPipe,
    LucideAlertTriangle,
    LucideArchive,
    LucideCheck,
    LucideChevronRight,
    LucideCircleDollarSign,
    LucideListFilter,
    LucidePencil,
    LucidePlus,
    LucideRefreshCw,
    LucideRotateCcw,
    LucideSave,
    LucideSearch,
    LucideSettings2,
    LucideShieldCheck,
    LucideStore,
    LucideTags,
    LucideX,
  ],
  templateUrl: './admin-marketplace-config-page.html',
  styleUrls: ['./admin-marketplace-config-page.scss', './admin-config-mobile.scss'],
})
export class AdminMarketplaceConfigPage implements OnInit {
  private readonly marketplaceApi = inject(AdminMarketplaceApiService);
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);

  readonly activeSection = signal<WorkspaceSection>('POLICIES');
  readonly config = signal<MarketplaceConfig | null>(null);
  readonly configDraft = signal<ConfigDraft | null>(null);
  readonly categories = signal<Category[]>([]);
  readonly attributeTypes = signal<AttributeType[]>([]);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly actionBusy = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly categoryFilter = signal<CategoryFilter>('ALL');
  readonly categorySearch = signal('');
  readonly selectedCategoryId = signal<string | null>(null);
  readonly categoryEditorMode = signal<CategoryEditorMode | null>(null);
  readonly categoryDraft = signal<CategoryDraft>({ ...EMPTY_CATEGORY_DRAFT });
  readonly categoryFormError = signal<string | null>(null);
  readonly pendingCategoryStatus = signal<CategoryStatus | null>(null);

  readonly editingAttributeId = signal<string | null>(null);
  readonly attributeEditorOpen = signal(false);
  readonly attributeDraft = signal<AttributeDraft>({ ...EMPTY_ATTRIBUTE_DRAFT });
  readonly attributeFormError = signal<string | null>(null);
  readonly pendingAttributeStatus = signal<{
    attributeId: string;
    targetActive: boolean;
  } | null>(null);

  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly configDirty = computed(() => {
    const config = this.config();
    const draft = this.configDraft();

    if (!config || !draft) {
      return false;
    }

    return (
      config.listingApprovalRequired !== draft.listingApprovalRequired ||
      config.sellerKybRequired !== draft.sellerKybRequired ||
      config.buyerKycRequired !== draft.buyerKycRequired ||
      config.buyerKycThresholdAmount !== draft.buyerKycThresholdAmount ||
      config.marketplaceMode !== draft.marketplaceMode ||
      config.defaultCurrency !== draft.defaultCurrency.trim().toUpperCase() ||
      config.paymentSimulationMode !== draft.paymentSimulationMode
    );
  });
  readonly activeCategoryCount = computed(
    () => this.categories().filter((category) => category.status === 'ACTIVE').length,
  );
  readonly archivedCategoryCount = computed(
    () => this.categories().filter((category) => category.status === 'ARCHIVED').length,
  );
  readonly totalAttributeCount = computed(() =>
    this.categories().reduce(
      (total, category) =>
        total +
        (category.attributes || []).filter((attribute) => this.isAttributeActive(attribute)).length,
      0,
    ),
  );
  readonly filteredCategories = computed(() => {
    const filter = this.categoryFilter();
    const query = this.categorySearch().trim().toLocaleLowerCase('id-ID');

    return [...this.categories()]
      .filter((category) => filter === 'ALL' || category.status === filter)
      .filter((category) => {
        if (!query) {
          return true;
        }

        return [category.name, category.slug, category.description]
          .filter(Boolean)
          .some((value) => String(value).toLocaleLowerCase('id-ID').includes(query));
      })
      .sort((left, right) => {
        if (left.status !== right.status) {
          return left.status === 'ACTIVE' ? -1 : 1;
        }

        return left.name.localeCompare(right.name, 'id-ID');
      });
  });
  readonly selectedCategory = computed(() => {
    const selectedId = this.selectedCategoryId();
    const visibleCategories = this.filteredCategories();

    return (
      visibleCategories.find((category) => category.id === selectedId) ??
      visibleCategories[0] ??
      null
    );
  });
  readonly sortedSelectedAttributes = computed(() =>
    [...(this.selectedCategory()?.attributes || [])].sort((left, right) => {
      if (this.isAttributeActive(left) !== this.isAttributeActive(right)) {
        return this.isAttributeActive(left) ? -1 : 1;
      }

      return left.sortOrder - right.sortOrder;
    }),
  );
  readonly editingAttribute = computed(() => {
    const editingId = this.editingAttributeId();
    return (
      this.selectedCategory()?.attributes?.find((attribute) => attribute.id === editingId) ?? null
    );
  });
  readonly selectedAttributeType = computed(() => {
    const typeId = this.attributeDraft().attributeTypeId;
    return this.attributeTypes().find((type) => type.id === typeId) ?? null;
  });
  readonly pendingStatusAttribute = computed(() => {
    const pendingStatus = this.pendingAttributeStatus();
    return (
      this.selectedCategory()?.attributes?.find((item) => item.id === pendingStatus?.attributeId) ??
      null
    );
  });

  ngOnInit(): void {
    this.load();
  }

  load(showNotice = false): void {
    this.notice.set(null);
    this.error.set(null);
    this.loadFailed.set(false);
    this.closeEditors();

    if (!this.isAdmin()) {
      this.error.set('Akses Administrator diperlukan untuk mengubah konfigurasi marketplace.');
      return;
    }

    if (this.session.mode() === 'demo') {
      this.applyLoadedData(
        this.store.marketplaceConfig(),
        this.store.categories(),
        this.store.attributeTypes(),
      );
      if (showNotice) {
        this.notice.set('Konfigurasi demo berhasil diperbarui.');
      }
      return;
    }

    this.loading.set(true);
    forkJoin({
      config: this.marketplaceApi.getConfig(),
      categories: this.marketplaceApi.listCategories(),
      attributeTypes: this.marketplaceApi.listAttributeTypes(),
    })
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: ({ config, categories, attributeTypes }) => {
          this.applyLoadedData(config, categories.items, attributeTypes);
          if (showNotice) {
            this.notice.set('Konfigurasi marketplace berhasil diperbarui.');
          }
        },
        error: (requestError) => {
          this.config.set(null);
          this.configDraft.set(null);
          this.categories.set([]);
          this.attributeTypes.set([]);
          this.selectedCategoryId.set(null);
          this.loadFailed.set(true);
          this.error.set(
            this.apiErrorMessage(
              requestError,
              'Konfigurasi marketplace belum dapat dimuat dari server.',
            ),
          );
        },
      });
  }

  setSection(section: WorkspaceSection): void {
    this.activeSection.set(section);
    this.notice.set(null);
    this.error.set(null);
    this.closeEditors();
  }

  setPolicyBoolean(
    field: 'listingApprovalRequired' | 'sellerKybRequired' | 'buyerKycRequired',
    event: Event,
  ): void {
    this.configDraft.update((draft) =>
      draft
        ? {
            ...draft,
            [field]: (event.target as HTMLInputElement).checked,
          }
        : null,
    );
    this.clearFeedback();
  }

  setMarketplaceMode(mode: MarketplaceMode): void {
    this.configDraft.update((draft) => (draft ? { ...draft, marketplaceMode: mode } : null));
    this.clearFeedback();
  }

  setPaymentMode(mode: PaymentSimulationMode): void {
    this.configDraft.update((draft) => (draft ? { ...draft, paymentSimulationMode: mode } : null));
    this.clearFeedback();
  }

  setCurrency(event: Event): void {
    const value = (event.target as HTMLInputElement).value.toUpperCase().slice(0, 3);
    this.configDraft.update((draft) => (draft ? { ...draft, defaultCurrency: value } : null));
    this.clearFeedback();
  }

  setKycThreshold(event: Event): void {
    const rawValue = (event.target as HTMLInputElement).value;
    const amount = rawValue === '' ? null : Number(rawValue);
    this.configDraft.update((draft) =>
      draft
        ? {
            ...draft,
            buyerKycThresholdAmount: Number.isFinite(amount) ? amount : null,
          }
        : null,
    );
    this.clearFeedback();
  }

  resetConfigDraft(): void {
    const config = this.config();
    if (config) {
      this.configDraft.set(this.toConfigDraft(config));
    }
    this.clearFeedback();
  }

  saveConfig(): void {
    const draft = this.configDraft();
    const currentConfig = this.config();

    if (!draft || !currentConfig || !this.configDirty() || this.actionBusy()) {
      return;
    }

    const currency = draft.defaultCurrency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
      this.error.set('Kode mata uang harus terdiri dari tiga huruf, misalnya IDR.');
      return;
    }

    if (
      draft.buyerKycThresholdAmount !== null &&
      (!Number.isFinite(draft.buyerKycThresholdAmount) || draft.buyerKycThresholdAmount <= 0)
    ) {
      this.error.set('Batas nominal KYC harus berupa angka positif atau dikosongkan.');
      return;
    }

    const payload: MarketplaceConfigUpdate = {};
    if (currentConfig.listingApprovalRequired !== draft.listingApprovalRequired) {
      payload.listingApprovalRequired = draft.listingApprovalRequired;
    }
    if (currentConfig.sellerKybRequired !== draft.sellerKybRequired) {
      payload.sellerKybRequired = draft.sellerKybRequired;
    }
    if (currentConfig.buyerKycRequired !== draft.buyerKycRequired) {
      payload.buyerKycRequired = draft.buyerKycRequired;
    }
    if (currentConfig.buyerKycThresholdAmount !== draft.buyerKycThresholdAmount) {
      payload.buyerKycThresholdAmount = draft.buyerKycThresholdAmount;
    }
    if (currentConfig.marketplaceMode !== draft.marketplaceMode) {
      payload.marketplaceMode = draft.marketplaceMode;
    }
    if (currentConfig.defaultCurrency !== currency) {
      payload.defaultCurrency = currency;
    }
    if (currentConfig.paymentSimulationMode !== draft.paymentSimulationMode) {
      payload.paymentSimulationMode = draft.paymentSimulationMode;
    }

    this.actionBusy.set('config');
    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      const updatedConfig = this.store.updateMarketplaceConfig(payload);
      this.finishConfigSave(updatedConfig);
      return;
    }

    this.marketplaceApi.updateConfig(payload).subscribe({
      next: (updatedConfig) => this.finishConfigSave(updatedConfig),
      error: (requestError) => {
        this.actionBusy.set(null);
        this.error.set(
          this.apiErrorMessage(
            requestError,
            'Perubahan kebijakan marketplace belum dapat disimpan.',
          ),
        );
      },
    });
  }

  setCategoryFilter(filter: CategoryFilter): void {
    this.categoryFilter.set(filter);
    this.selectedCategoryId.set(null);
    this.closeEditors();
  }

  setCategorySearch(event: Event): void {
    this.categorySearch.set((event.target as HTMLInputElement).value);
    this.selectedCategoryId.set(null);
    this.closeEditors();
  }

  selectCategory(category: Category): void {
    this.selectedCategoryId.set(category.id);
    this.closeEditors();
  }

  openCreateCategory(): void {
    this.categoryDraft.set({ ...EMPTY_CATEGORY_DRAFT });
    this.categoryEditorMode.set('CREATE');
    this.categoryFormError.set(null);
    this.pendingCategoryStatus.set(null);
  }

  openEditCategory(): void {
    const category = this.selectedCategory();
    if (!category) {
      return;
    }

    this.categoryDraft.set({
      name: category.name,
      slug: category.slug,
      description: category.description || '',
      durationUnit: category.durationUnit || 'day',
    });
    this.categoryEditorMode.set('EDIT');
    this.categoryFormError.set(null);
    this.pendingCategoryStatus.set(null);
  }

  updateCategoryDraft(field: keyof CategoryDraft, event: Event): void {
    let value = (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value;
    if (field === 'slug') {
      value = value.toLowerCase().replace(/[^a-z0-9-]/g, '');
    }

    this.categoryDraft.update((draft) => ({ ...draft, [field]: value }));
    this.categoryFormError.set(null);
  }

  closeCategoryEditor(): void {
    this.categoryEditorMode.set(null);
    this.categoryFormError.set(null);
  }

  saveCategory(): void {
    const mode = this.categoryEditorMode();
    const draft = this.categoryDraft();
    const category = this.selectedCategory();

    if (!mode || this.actionBusy()) {
      return;
    }

    const name = draft.name.trim();
    const slug = draft.slug.trim();
    const description = draft.description.trim();
    const durationUnit = draft.durationUnit.trim();

    if (name.length < 2) {
      this.categoryFormError.set('Nama kategori harus berisi minimal 2 karakter.');
      return;
    }

    if (slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      this.categoryFormError.set('Slug hanya boleh berisi huruf kecil, angka, dan tanda hubung.');
      return;
    }

    if (!durationUnit) {
      this.categoryFormError.set('Satuan durasi wajib dipilih.');
      return;
    }

    if (mode === 'EDIT' && !category) {
      return;
    }

    this.actionBusy.set('category');
    this.clearFeedback();

    if (mode === 'CREATE') {
      const payload: CategoryCreatePayload = {
        name,
        ...(slug ? { slug } : {}),
        description: description || null,
        durationUnit,
      };

      if (this.session.mode() === 'demo') {
        this.finishCategoryCreate(this.store.createCategory(payload));
        return;
      }

      this.marketplaceApi.createCategory(payload).subscribe({
        next: (createdCategory) => this.finishCategoryCreate(createdCategory),
        error: (requestError) => this.handleCategoryError(requestError),
      });
      return;
    }

    const payload: CategoryUpdatePayload = {
      name,
      slug,
      description: description || null,
      durationUnit,
    };

    if (this.session.mode() === 'demo') {
      const updatedCategory = this.store.updateCategory(category!.id, payload);
      if (updatedCategory) {
        this.finishCategoryUpdate(updatedCategory, 'Kategori berhasil diperbarui.');
      } else {
        this.handleCategoryError(new Error('Category not found'));
      }
      return;
    }

    this.marketplaceApi.updateCategory(category!.id, payload).subscribe({
      next: (updatedCategory) =>
        this.finishCategoryUpdate(updatedCategory, 'Kategori berhasil diperbarui.'),
      error: (requestError) => this.handleCategoryError(requestError),
    });
  }

  requestCategoryStatus(status: CategoryStatus): void {
    if (!this.selectedCategory() || this.actionBusy()) {
      return;
    }

    this.pendingCategoryStatus.set(status);
    this.categoryEditorMode.set(null);
  }

  cancelCategoryStatus(): void {
    this.pendingCategoryStatus.set(null);
  }

  confirmCategoryStatus(): void {
    const category = this.selectedCategory();
    const targetStatus = this.pendingCategoryStatus();

    if (!category || !targetStatus || category.status === targetStatus || this.actionBusy()) {
      return;
    }

    this.actionBusy.set('category-status');
    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      const updatedCategory =
        targetStatus === 'ARCHIVED'
          ? this.store.archiveCategory(category.id)
          : this.store.updateCategory(category.id, { status: 'ACTIVE' });
      if (updatedCategory) {
        this.finishCategoryStatus(updatedCategory);
      } else {
        this.handleCategoryError(new Error('Category not found'));
      }
      return;
    }

    const request =
      targetStatus === 'ARCHIVED'
        ? this.marketplaceApi.archiveCategory(category.id)
        : this.marketplaceApi.updateCategory(category.id, { status: 'ACTIVE' });

    request.subscribe({
      next: (updatedCategory) => this.finishCategoryStatus(updatedCategory),
      error: (requestError) => this.handleCategoryError(requestError),
    });
  }

  openCreateAttribute(): void {
    const category = this.selectedCategory();
    const firstType = this.attributeTypes()[0];

    if (!category || category.status === 'ARCHIVED' || !firstType) {
      return;
    }

    this.editingAttributeId.set(null);
    this.attributeDraft.set({
      ...EMPTY_ATTRIBUTE_DRAFT,
      attributeTypeId: firstType.id,
      sortOrder: category.attributes?.length || 0,
    });
    this.attributeEditorOpen.set(true);
    this.attributeFormError.set(null);
    this.pendingAttributeStatus.set(null);
  }

  openEditAttribute(attribute: CategoryAttribute): void {
    this.editingAttributeId.set(attribute.id);
    this.attributeDraft.set({
      attributeTypeId: attribute.attributeTypeId || attribute.attributeType?.id || '',
      label: attribute.label,
      isRequired: attribute.isRequired,
      isFilterable: attribute.isFilterable,
      sortOrder: attribute.sortOrder,
      optionsText: this.attributeOptions(attribute).join(', '),
      optionLabels: { ...((attribute.options?.['labels'] || {}) as Record<string, string>) },
      addressSource: String(attribute.options?.['addressSource'] || ''),
      minimum: this.validationNumber(attribute, 'min'),
      maximum: this.validationNumber(attribute, 'max'),
    });
    this.attributeEditorOpen.set(true);
    this.attributeFormError.set(null);
    this.pendingAttributeStatus.set(null);
  }

  updateAttributeText(
    field: 'attributeTypeId' | 'label' | 'optionsText' | 'minimum' | 'maximum' | 'addressSource',
    event: Event,
  ): void {
    const value = (event.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)
      .value;
    this.attributeDraft.update((draft) => ({ ...draft, [field]: value }));
    this.attributeFormError.set(null);
  }

  updateAttributeBoolean(field: 'isRequired' | 'isFilterable', event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.attributeDraft.update((draft) => ({ ...draft, [field]: checked }));
    this.attributeFormError.set(null);
  }

  draftOptions(): string[] {
    return [
      ...new Set(
        this.attributeDraft()
          .optionsText.split(',')
          .map((value) => value.trim())
          .filter(Boolean),
      ),
    ];
  }

  updateOptionLabel(value: string, event: Event): void {
    const label = (event.target as HTMLInputElement).value;
    this.attributeDraft.update((draft) => ({
      ...draft,
      optionLabels: { ...draft.optionLabels, [value]: label },
    }));
    this.attributeFormError.set(null);
  }

  updateAttributeSortOrder(event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    this.attributeDraft.update((draft) => ({
      ...draft,
      sortOrder: Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0,
    }));
    this.attributeFormError.set(null);
  }

  closeAttributeEditor(): void {
    this.attributeEditorOpen.set(false);
    this.editingAttributeId.set(null);
    this.attributeFormError.set(null);
  }

  saveAttribute(): void {
    const category = this.selectedCategory();
    const draft = this.attributeDraft();
    const editingAttribute = this.editingAttribute();
    const attributeType = this.selectedAttributeType();

    if (!category || category.status === 'ARCHIVED' || !attributeType || this.actionBusy()) {
      return;
    }

    const label = draft.label.trim();
    if (label.length < 2) {
      this.attributeFormError.set('Label atribut harus berisi minimal 2 karakter.');
      return;
    }

    const options = draft.optionsText
      .split(',')
      .map((option) => option.trim())
      .filter(Boolean);
    if (attributeType.valueType === 'SINGLE_SELECT' && options.length < 2) {
      this.attributeFormError.set('Atribut pilihan tunggal memerlukan minimal dua pilihan.');
      return;
    }

    const minimum = this.optionalNumber(draft.minimum);
    const maximum = this.optionalNumber(draft.maximum);
    if (minimum === undefined || maximum === undefined) {
      this.attributeFormError.set('Batas minimum dan maksimum harus berupa angka.');
      return;
    }

    if (minimum !== null && maximum !== null && minimum > maximum) {
      this.attributeFormError.set('Batas minimum tidak boleh lebih besar dari maksimum.');
      return;
    }

    const labels = Object.fromEntries(
      options
        .filter((value) => draft.optionLabels[value]?.trim())
        .map((value) => [value, draft.optionLabels[value].trim()]),
    );
    const configuredOptions: Record<string, unknown> | null =
      attributeType.valueType === 'SINGLE_SELECT'
        ? {
            ...editingAttribute?.options,
            values: options,
            ...(Object.keys(labels).length ? { labels } : {}),
          }
        : attributeType.valueType === 'LOCATION' &&
            (draft.addressSource || editingAttribute?.options)
          ? {
              ...editingAttribute?.options,
              ...(draft.addressSource ? { addressSource: draft.addressSource } : {}),
            }
          : null;
    if (
      configuredOptions &&
      attributeType.valueType === 'SINGLE_SELECT' &&
      !Object.keys(labels).length
    )
      delete configuredOptions['labels'];
    if (configuredOptions && attributeType.valueType === 'LOCATION' && !draft.addressSource)
      delete configuredOptions['addressSource'];
    const commonPayload: Omit<CategoryAttributeCreatePayload, 'attributeTypeId'> = {
      label,
      isRequired: draft.isRequired,
      isFilterable: draft.isFilterable,
      options: configuredOptions,
      validation:
        attributeType.valueType === 'NUMBER'
          ? {
              ...(minimum !== null ? { min: minimum } : {}),
              ...(maximum !== null ? { max: maximum } : {}),
            }
          : null,
      sortOrder: draft.sortOrder,
    };

    this.actionBusy.set('attribute');
    this.clearFeedback();

    if (editingAttribute) {
      if (this.session.mode() === 'demo') {
        const updatedAttribute = this.store.updateCategoryAttribute(
          category.id,
          editingAttribute.id,
          commonPayload,
        );
        if (updatedAttribute) {
          this.finishAttributeSave(updatedAttribute, false);
        } else {
          this.handleAttributeError(new Error('Category attribute not found'));
        }
        return;
      }

      this.marketplaceApi
        .updateCategoryAttribute(category.id, editingAttribute.id, commonPayload)
        .subscribe({
          next: (updatedAttribute) => this.finishAttributeSave(updatedAttribute, false),
          error: (requestError) => this.handleAttributeError(requestError),
        });
      return;
    }

    const createPayload: CategoryAttributeCreatePayload = {
      attributeTypeId: attributeType.id,
      ...commonPayload,
    };

    if (this.session.mode() === 'demo') {
      const createdAttribute = this.store.createCategoryAttribute(category.id, createPayload);
      if (createdAttribute) {
        this.finishAttributeSave(createdAttribute, true);
      } else {
        this.handleAttributeError(new Error('Category attribute could not be created'));
      }
      return;
    }

    this.marketplaceApi.createCategoryAttribute(category.id, createPayload).subscribe({
      next: (createdAttribute) => this.finishAttributeSave(createdAttribute, true),
      error: (requestError) => this.handleAttributeError(requestError),
    });
  }

  requestAttributeStatus(attribute: CategoryAttribute, targetActive: boolean): void {
    this.pendingAttributeStatus.set({
      attributeId: attribute.id,
      targetActive,
    });
    this.attributeEditorOpen.set(false);
  }

  cancelAttributeStatus(): void {
    this.pendingAttributeStatus.set(null);
  }

  confirmAttributeStatus(): void {
    const category = this.selectedCategory();
    const attribute = this.pendingStatusAttribute();
    const pendingStatus = this.pendingAttributeStatus();

    if (!category || !attribute || !pendingStatus || this.actionBusy()) {
      return;
    }

    this.actionBusy.set('attribute-status');
    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      const updatedAttribute = this.store.updateCategoryAttribute(category.id, attribute.id, {
        isActive: pendingStatus.targetActive,
      });
      if (updatedAttribute) {
        this.finishAttributeStatus(updatedAttribute, pendingStatus.targetActive);
      } else {
        this.handleAttributeError(new Error('Category attribute not found'));
      }
      return;
    }

    this.marketplaceApi
      .updateCategoryAttribute(category.id, attribute.id, {
        isActive: pendingStatus.targetActive,
      })
      .subscribe({
        next: (updatedAttribute) =>
          this.finishAttributeStatus(updatedAttribute, pendingStatus.targetActive),
        error: (requestError) => this.handleAttributeError(requestError),
      });
  }

  categoryFilterCount(filter: CategoryFilter): number {
    if (filter === 'ACTIVE') {
      return this.activeCategoryCount();
    }

    if (filter === 'ARCHIVED') {
      return this.archivedCategoryCount();
    }

    return this.categories().length;
  }

  attributeOptions(attribute: CategoryAttribute): string[] {
    const values = attribute.options?.['values'];
    return Array.isArray(values) ? values.map(String) : [];
  }

  isAttributeActive(attribute: CategoryAttribute): boolean {
    return attribute.isActive !== false;
  }

  activeAttributeCount(category: Category): number {
    return (category.attributes || []).filter((attribute) => this.isAttributeActive(attribute))
      .length;
  }

  attributeUsageTotal(attribute: CategoryAttribute): number {
    return attribute.usage?.total || 0;
  }

  valueTypeLabel(valueType: AttributeValueType): string {
    const labels: Record<AttributeValueType, string> = {
      TEXT: 'Teks',
      NUMBER: 'Angka',
      SINGLE_SELECT: 'Pilihan tunggal',
      BOOLEAN: 'Ya / tidak',
      LOCATION: 'Lokasi',
      DIMENSION: 'Dimensi',
      JSON: 'Data terstruktur',
    };

    return labels[valueType];
  }

  attributeTypeName(type: AttributeType): string {
    return ATTRIBUTE_TYPE_COPY[type.code]?.name || type.name;
  }

  attributeTypeDescription(type: AttributeType): string {
    return (
      ATTRIBUTE_TYPE_COPY[type.code]?.description ||
      type.description ||
      'Belum ada keterangan penggunaan untuk tipe ini.'
    );
  }

  durationUnitLabel(value?: string | null): string {
    const labels: Record<string, string> = {
      minute: 'Menit',
      hour: 'Jam',
      day: 'Hari',
      night: 'Malam',
      week: 'Minggu',
      month: 'Bulan',
      service: 'Layanan',
    };

    return labels[(value || '').toLowerCase()] || value || 'Belum diatur';
  }

  paymentModeLabel(mode: PaymentSimulationMode): string {
    return mode === 'WALLET' ? 'Wallet' : 'Tandai sudah dibayar';
  }

  private applyLoadedData(
    config: MarketplaceConfig,
    categories: Category[],
    attributeTypes: AttributeType[],
  ): void {
    this.config.set(config);
    this.configDraft.set(this.toConfigDraft(config));
    this.categories.set(categories);
    this.attributeTypes.set(attributeTypes);
    this.ensureSelectedCategory();
  }

  private toConfigDraft(config: MarketplaceConfig): ConfigDraft {
    return {
      listingApprovalRequired: config.listingApprovalRequired,
      sellerKybRequired: config.sellerKybRequired,
      buyerKycRequired: config.buyerKycRequired,
      buyerKycThresholdAmount: config.buyerKycThresholdAmount,
      marketplaceMode: config.marketplaceMode,
      defaultCurrency: config.defaultCurrency,
      paymentSimulationMode: config.paymentSimulationMode,
    };
  }

  private finishConfigSave(updatedConfig: MarketplaceConfig): void {
    this.config.set(updatedConfig);
    this.configDraft.set(this.toConfigDraft(updatedConfig));
    this.actionBusy.set(null);
    this.notice.set('Kebijakan marketplace berhasil disimpan.');
  }

  private finishCategoryCreate(createdCategory: Category): void {
    this.categories.update((items) => [
      { ...createdCategory, attributes: createdCategory.attributes || [] },
      ...items,
    ]);
    this.selectedCategoryId.set(createdCategory.id);
    this.categoryFilter.set('ALL');
    this.categorySearch.set('');
    this.categoryEditorMode.set(null);
    this.actionBusy.set(null);
    this.notice.set(`Kategori ${createdCategory.name} berhasil dibuat.`);
  }

  private finishCategoryUpdate(updatedCategory: Category, message: string): void {
    this.categories.update((items) =>
      items.map((item) =>
        item.id === updatedCategory.id
          ? {
              ...updatedCategory,
              attributes: updatedCategory.attributes ?? item.attributes ?? [],
            }
          : item,
      ),
    );
    this.selectedCategoryId.set(updatedCategory.id);
    this.categoryEditorMode.set(null);
    this.pendingCategoryStatus.set(null);
    this.actionBusy.set(null);
    this.notice.set(message);
  }

  private finishCategoryStatus(updatedCategory: Category): void {
    const statusLabel = updatedCategory.status === 'ARCHIVED' ? 'diarsipkan' : 'diaktifkan kembali';
    this.finishCategoryUpdate(
      updatedCategory,
      `Kategori ${updatedCategory.name} berhasil ${statusLabel}.`,
    );
    this.categoryFilter.set('ALL');
  }

  private finishAttributeSave(attribute: CategoryAttribute, created: boolean): void {
    const category = this.selectedCategory();
    if (!category) {
      return;
    }

    this.categories.update((items) =>
      items.map((item) => {
        if (item.id !== category.id) {
          return item;
        }

        const existingAttributes = item.attributes || [];
        const attributes = created
          ? [...existingAttributes, attribute]
          : existingAttributes.map((existing) =>
              existing.id === attribute.id ? attribute : existing,
            );

        return {
          ...item,
          attributes: attributes.sort((left, right) => left.sortOrder - right.sortOrder),
        };
      }),
    );
    this.actionBusy.set(null);
    this.closeAttributeEditor();
    this.notice.set(
      created
        ? `Atribut ${attribute.label} berhasil ditambahkan.`
        : `Atribut ${attribute.label} berhasil diperbarui.`,
    );
  }

  private finishAttributeStatus(attribute: CategoryAttribute, targetActive: boolean): void {
    const categoryId = this.selectedCategory()?.id;
    if (!categoryId) {
      return;
    }

    this.categories.update((items) =>
      items.map((category) =>
        category.id === categoryId
          ? {
              ...category,
              attributes: (category.attributes || []).map((item) =>
                item.id === attribute.id ? attribute : item,
              ),
            }
          : category,
      ),
    );
    this.actionBusy.set(null);
    this.pendingAttributeStatus.set(null);
    this.notice.set(
      targetActive
        ? `Atribut ${attribute.label} berhasil diaktifkan kembali.`
        : `Atribut ${attribute.label} berhasil dinonaktifkan tanpa menghapus data lama.`,
    );
  }

  private handleCategoryError(requestError: unknown): void {
    this.actionBusy.set(null);
    this.categoryFormError.set(
      this.apiErrorMessage(requestError, 'Perubahan kategori belum dapat disimpan.'),
    );
  }

  private handleAttributeError(requestError: unknown): void {
    this.actionBusy.set(null);
    this.attributeFormError.set(
      this.apiErrorMessage(requestError, 'Perubahan atribut kategori belum dapat disimpan.'),
    );
  }

  private optionalNumber(value: string): number | null | undefined {
    if (!value.trim()) {
      return null;
    }

    const parsedValue = Number(value);
    return Number.isFinite(parsedValue) ? parsedValue : undefined;
  }

  private validationNumber(attribute: CategoryAttribute, key: 'min' | 'max'): string {
    const value = attribute.validation?.[key];
    return typeof value === 'number' ? String(value) : '';
  }

  private ensureSelectedCategory(): void {
    const selectedId = this.selectedCategoryId();
    if (!this.categories().some((category) => category.id === selectedId)) {
      this.selectedCategoryId.set(this.categories()[0]?.id || null);
    }
  }

  private closeEditors(): void {
    this.closeCategoryEditor();
    this.closeAttributeEditor();
    this.pendingCategoryStatus.set(null);
    this.pendingAttributeStatus.set(null);
  }

  private clearFeedback(): void {
    this.notice.set(null);
    this.error.set(null);
  }

  private apiErrorMessage(error: unknown, fallback: string): string {
    if (typeof error !== 'object' || error === null) {
      return fallback;
    }

    const requestError = error as {
      error?: {
        message?: string;
        errors?: Array<{ message?: string }>;
      };
      message?: string;
    };

    return (
      requestError.error?.message ||
      requestError.error?.errors?.find((item) => item.message)?.message ||
      requestError.message ||
      fallback
    );
  }
}
