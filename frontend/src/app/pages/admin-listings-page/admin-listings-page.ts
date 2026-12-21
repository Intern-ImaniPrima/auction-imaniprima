import { PageNavigation } from '../../shared/page-navigation/page-navigation';
import { AppModal } from '../../shared/modal/modal';
import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { AppIcon } from '../../shared/icon/icon';
import { Subscription, finalize, forkJoin } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { apiErrorMessage, shortReference } from '../../core/order-display';
import {
  Asset,
  AssetMedia,
  AssetStatus,
  AssetType,
  ListingAttributeValue,
  UserStatus,
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import {
  listingImageUrl,
  listingMediaThumbnailUrl,
  listingMediaUrl,
} from '../../core/listing-media';
import { attributeOptionLabel } from '../../core/category-attributes';
import { AppFeedback } from '../../shared/feedback/feedback';
import { Spinner } from '../../shared/spinner/spinner';
import { ToastService } from '../../shared/feedback/toast.service';
import { MoneyPipe } from '../../shared/money.pipe';

type ListingFilter = 'ALL' | 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED';
type ReviewDecision = 'APPROVE' | 'REJECT';

interface FilterOption {
  value: ListingFilter;
  label: string;
}

@Component({
  selector: 'app-admin-listings-page',
  imports: [PageNavigation, AppModal, Spinner, DatePipe, MoneyPipe, AppIcon, AppFeedback],
  templateUrl: './admin-listings-page.html',
  styleUrls: [
    './admin-listings-page.scss',
    './admin-listings-theme.scss',
    './admin-listings-media.scss',
    './admin-listings-terms.scss',
    './admin-listings-mobile.scss',
  ],
})
export class AdminListingsPage implements OnInit {
  private readonly hostElement = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly mobileReviewBack = viewChild<ElementRef<HTMLButtonElement>>('mobileReviewBack');
  readonly mobileReviewOpen = signal(false);
  private readonly adminApi = inject(AdminApiService);
  private readonly destroyRef = inject(DestroyRef);
  private loadRequest: Subscription | null = null;
  private loadSequence = 0;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  readonly page = signal(1);
  readonly totalPages = signal(1);
  readonly totalItems = signal(0);
  readonly session = inject(SessionService);

  readonly filters: FilterOption[] = [
    { value: 'PENDING_APPROVAL', label: 'Perlu direview' },
    { value: 'ALL', label: 'Semua' },
    { value: 'ACTIVE', label: 'Aktif' },
    { value: 'REJECTED', label: 'Ditolak' },
  ];

  readonly assets = signal<Asset[]>([]);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly activeFilter = signal<ListingFilter>('PENDING_APPROVAL');
  readonly searchQuery = signal('');
  readonly selectedAssetId = signal<string | null>(null);
  readonly selectedMediaIndex = signal(0);
  readonly reviewNote = signal('');
  readonly reviewError = signal<string | null>(null);
  readonly pendingDecision = signal<ReviewDecision | null>(null);
  readonly actionBusyId = signal<string | null>(null);
  readonly brokenImageIds = signal<Set<string>>(new Set());
  readonly mediaPreviewOpen = signal(false);

  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly counts = signal<Record<ListingFilter, number>>({
    ALL: 0,
    PENDING_APPROVAL: 0,
    ACTIVE: 0,
    REJECTED: 0,
  });
  readonly filteredAssets = computed(() => {
    const filter = this.activeFilter();
    const query = this.searchQuery().trim().toLocaleLowerCase('id-ID');

    return [...this.assets()]
      .filter((asset) => filter === 'ALL' || asset.status === filter)
      .filter((asset) => {
        if (!query) {
          return true;
        }

        return [
          asset.name,
          asset.owner?.name,
          asset.owner?.email,
          asset.category?.name,
          asset.baseLocation,
          asset.serviceArea,
          this.assetTypeLabel(asset.assetType),
        ]
          .filter(Boolean)
          .some((value) => String(value).toLocaleLowerCase('id-ID').includes(query));
      })
      .sort(
        (left, right) =>
          Date.parse(right.submittedAt || right.createdAt) -
          Date.parse(left.submittedAt || left.createdAt),
      );
  });
  readonly selectedAsset = computed(() => {
    const assets = this.filteredAssets();
    const selectedId = this.selectedAssetId();

    return assets.find((asset) => asset.id === selectedId) ?? assets[0] ?? null;
  });
  readonly selectedMedia = computed(
    () => this.listingMedia(this.selectedAsset())[this.selectedMediaIndex()] ?? null,
  );
  readonly reviewNoteLength = computed(() => this.reviewNote().length);
  readonly reviewBusy = computed(() => this.actionBusyId() === this.selectedAsset()?.id);

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.loadRequest?.unsubscribe();
    });
    this.load();
  }

  @HostListener('document:keydown', ['$event'])
  handleMediaPreviewKeydown(event: KeyboardEvent): void {
    if (!this.mediaPreviewOpen()) {
      return;
    }

    if (event.key === 'Escape') {
      this.closeMediaPreview();
      return;
    }

    if (event.key === 'ArrowLeft') {
      this.previousMedia();
    } else if (event.key === 'ArrowRight') {
      this.nextMedia();
    }
  }

  load(showNotice = false, preserveNotice = false): void {
    if (!preserveNotice) this.notice.set(null);
    this.error.set(null);
    this.loadFailed.set(false);
    this.cancelDecision();
    this.closeMediaPreview();
    this.selectedMediaIndex.set(0);

    if (!this.isAdmin()) {
      this.error.set('Akses Administrator diperlukan untuk membuka antrean review produk.');
      return;
    }

    const sequence = ++this.loadSequence;
    this.loadRequest?.unsubscribe();
    this.loading.set(true);
    this.loadRequest = forkJoin({
      result: this.adminApi.listAssets({
        page: this.page(),
        limit: 20,
        status: this.activeFilter() === 'ALL' ? undefined : (this.activeFilter() as AssetStatus),
        q: this.searchQuery(),
      }),
      counts: forkJoin(
        this.filters.map((filter) =>
          this.adminApi.listAssets({
            limit: 1,
            status: filter.value === 'ALL' ? undefined : filter.value,
            q: this.searchQuery(),
          }),
        ),
      ),
    })
      .pipe(
        finalize(() => {
          if (sequence === this.loadSequence) this.loading.set(false);
        }),
      )
      .subscribe({
        next: ({ result, counts }) => {
          if (sequence !== this.loadSequence) return;
          if (this.page() > Math.max(1, result.meta.totalPages)) {
            this.page.set(Math.max(1, result.meta.totalPages));
            this.load();
            return;
          }
          this.assets.set(result.items);
          this.totalItems.set(result.meta.total);
          this.totalPages.set(Math.max(1, result.meta.totalPages));
          this.counts.set(
            Object.fromEntries(
              this.filters.map((filter, index) => [filter.value, counts[index].meta.total]),
            ) as Record<ListingFilter, number>,
          );
          if (showNotice) {
            this.toast.success('Antrean review produk berhasil diperbarui.');
          }
        },
        error: (requestError) => {
          if (sequence !== this.loadSequence) return;
          this.assets.set([]);
          this.totalItems.set(0);
          this.totalPages.set(1);
          this.counts.set({
            PENDING_APPROVAL: 0,
            ACTIVE: 0,
            REJECTED: 0,
            ALL: 0,
          });
          this.selectedAssetId.set(null);
          this.loadFailed.set(true);
          this.error.set(this.apiErrorMessage(requestError, 'Antrean produk belum dapat dimuat.'));
        },
      });
  }

  changePage(delta: number): void {
    const page = this.page() + delta;
    if (this.loading() || page < 1 || page > this.totalPages()) return;
    this.page.set(page);
    this.selectedAssetId.set(null);
    this.load();
  }

  setFilter(filter: ListingFilter): void {
    this.mobileReviewOpen.set(false);
    this.closeMediaPreview();
    this.activeFilter.set(filter);
    this.page.set(1);
    this.selectedAssetId.set(null);
    this.selectedMediaIndex.set(0);
    this.resetReviewForm();
    this.load();
  }

  setSearch(event: Event): void {
    this.mobileReviewOpen.set(false);
    this.closeMediaPreview();
    this.searchQuery.set((event.target as HTMLInputElement).value);
    this.page.set(1);
    this.selectedAssetId.set(null);
    this.selectedMediaIndex.set(0);
    this.resetReviewForm();
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(), 250);
  }

  selectAsset(asset: Asset): void {
    this.mobileReviewOpen.set(true);
    afterNextRender(
      () => {
        const button = this.mobileReviewBack()?.nativeElement;
        if (button?.getClientRects().length) {
          button.focus();
          button.scrollIntoView({ block: 'center' });
        }
      },
      { injector: this.injector },
    );
    this.closeMediaPreview();
    this.selectedAssetId.set(asset.id);
    this.selectedMediaIndex.set(0);
    this.reviewNote.set(asset.status === 'PENDING_APPROVAL' ? '' : asset.reviewNote || '');
    this.reviewError.set(null);
    this.pendingDecision.set(null);
  }

  isSelected(asset: Asset): boolean {
    return this.selectedAsset()?.id === asset.id;
  }

  closeMobileReview(): void {
    this.mobileReviewOpen.set(false);
    afterNextRender(
      () => {
        this.hostElement.nativeElement
          .querySelector<HTMLButtonElement>('.queue-item.active')
          ?.focus();
      },
      { injector: this.injector },
    );
  }

  updateReviewNote(event: Event): void {
    this.reviewNote.set((event.target as HTMLTextAreaElement).value.slice(0, 1000));
    this.reviewError.set(null);
    this.pendingDecision.set(null);
  }

  beginDecision(decision: ReviewDecision): void {
    const asset = this.selectedAsset();
    const note = this.reviewNote().trim();

    this.reviewError.set(null);

    if (!asset || asset.status !== 'PENDING_APPROVAL' || this.reviewBusy()) {
      return;
    }

    if (note.length === 1) {
      this.reviewError.set('Catatan review harus berisi minimal 2 karakter.');
      return;
    }

    if (decision === 'REJECT' && note.length < 2) {
      this.reviewError.set(
        'Tuliskan alasan penolakan agar seller tahu bagian produk yang perlu diperbaiki.',
      );
      return;
    }

    this.pendingDecision.set(decision);
  }

  cancelDecision(): void {
    this.pendingDecision.set(null);
    this.reviewError.set(null);
  }

  confirmDecision(): void {
    const asset = this.selectedAsset();
    const decision = this.pendingDecision();
    const note = this.reviewNote().trim();

    if (!asset || asset.status !== 'PENDING_APPROVAL' || !decision || this.reviewBusy()) {
      return;
    }

    this.notice.set(null);
    this.error.set(null);
    this.actionBusyId.set(asset.id);

    this.adminApi.reviewAsset(asset.id, decision, note || undefined).subscribe({
      next: (reviewedAsset) => {
        this.actionBusyId.set(null);
        this.finishReview(reviewedAsset, decision);
      },
      error: (reviewError) => {
        this.actionBusyId.set(null);
        this.error.set(
          this.apiErrorMessage(reviewError, 'Keputusan review produk belum dapat disimpan.'),
        );
      },
    });
  }

  filterCount(filter: ListingFilter): number {
    return this.counts()[filter];
  }

  displayImage(asset: Asset): string | null {
    const media = this.selectedMediaFor(asset);
    const imageKey = media?.id || `asset:${asset.id}`;

    if (this.brokenImageIds().has(imageKey)) {
      return null;
    }

    return media ? listingMediaUrl(media) : listingImageUrl(asset);
  }

  markImageBroken(asset: Asset): void {
    const media = this.selectedMediaFor(asset);
    this.markImageKeyBroken(media?.id || `asset:${asset.id}`);
  }

  listingMedia(asset: Asset | null): AssetMedia[] {
    return [...(asset?.media || [])].sort(
      (left, right) =>
        left.sortOrder - right.sortOrder || left.createdAt.localeCompare(right.createdAt),
    );
  }

  thumbnailImage(media: AssetMedia): string | null {
    return this.brokenImageIds().has(media.id) ? null : listingMediaThumbnailUrl(media);
  }

  markMediaBroken(media: AssetMedia): void {
    this.markImageKeyBroken(media.id);
  }

  selectMedia(index: number): void {
    const lastIndex = this.listingMedia(this.selectedAsset()).length - 1;

    if (index < 0 || index > lastIndex) return;

    this.selectedMediaIndex.set(index);
  }

  previousMedia(): void {
    this.selectMedia(this.selectedMediaIndex() - 1);
  }

  nextMedia(): void {
    this.selectMedia(this.selectedMediaIndex() + 1);
  }

  openMediaPreview(asset: Asset): void {
    if (this.displayImage(asset)) {
      this.mediaPreviewOpen.set(true);
    }
  }

  closeMediaPreview(): void {
    this.mediaPreviewOpen.set(false);
  }

  mediaPositionLabel(asset: Asset): string {
    const media = this.listingMedia(asset);

    return media.length > 0
      ? `Foto ${this.selectedMediaIndex() + 1} dari ${media.length}`
      : 'Foto utama produk';
  }

  selectedMediaName(asset: Asset): string {
    return this.selectedMedia()?.originalName || `${asset.name} - foto utama`;
  }

  selectedMediaMetadata(): string {
    const media = this.selectedMedia();

    if (!media) {
      return 'Belum ada foto produk';
    }

    const details = [
      media.width && media.height ? `${media.width} x ${media.height} px` : null,
      this.fileSize(media.sizeBytes),
      media.mimeType,
    ].filter(Boolean);

    return details.join(' | ');
  }

  private selectedMediaFor(asset: Asset): AssetMedia | null {
    const media = this.listingMedia(asset);
    const index = asset.id === this.selectedAsset()?.id ? this.selectedMediaIndex() : 0;
    return media[index] ?? media[0] ?? null;
  }

  private markImageKeyBroken(imageKey: string): void {
    this.brokenImageIds.update((ids) => {
      const updated = new Set(ids);
      updated.add(imageKey);
      return updated;
    });
  }

  listingAttributes(asset: Asset): ListingAttributeValue[] {
    return [...(asset.attributeValues || [])].sort(
      (left, right) =>
        (left.categoryAttribute?.sortOrder ?? 0) - (right.categoryAttribute?.sortOrder ?? 0),
    );
  }

  attributeValueLabel(attribute: ListingAttributeValue): string {
    const value = attribute.value;

    if (value === null || value === undefined || value === '') {
      return 'Belum diisi';
    }

    if (typeof value === 'boolean') {
      return value ? 'Ya' : 'Tidak';
    }

    if (typeof value === 'number') {
      return new Intl.NumberFormat('id-ID').format(value);
    }

    if (typeof value === 'string') {
      return attribute.categoryAttribute?.attributeType?.valueType === 'SINGLE_SELECT'
        ? attributeOptionLabel(value, attribute.categoryAttribute?.options)
        : value;
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.simpleValueLabel(item)).join(', ');
    }

    if (typeof value === 'object') {
      const record = value as Record<string, unknown>;
      const preferredLabel = record['label'] || record['name'] || record['value'];

      if (preferredLabel !== undefined) {
        return this.simpleValueLabel(preferredLabel);
      }

      return Object.entries(record)
        .map(([key, item]) => `${key}: ${this.simpleValueLabel(item)}`)
        .join(', ');
    }

    return String(value);
  }

  statusLabel(status: AssetStatus): string {
    return {
      INVENTORY: 'Aset internal',
      DRAFT: 'Draf',
      PENDING_APPROVAL: 'Perlu direview',
      ACTIVE: 'Aktif',
      REJECTED: 'Ditolak',
      INACTIVE: 'Tidak aktif',
      ARCHIVED: 'Diarsipkan',
    }[status];
  }

  accountStatusLabel(status?: UserStatus): string {
    if (!status) {
      return 'Status tidak tersedia';
    }

    return {
      ACTIVE: 'Aktif',
      SUSPENDED: 'Ditangguhkan',
      DELETED: 'Dihapus',
    }[status];
  }

  durationUnitLabel(unit?: string | null): string {
    if (!unit) {
      return 'Tidak ditentukan';
    }

    return (
      {
        minute: 'Menit',
        hour: 'Jam',
        day: 'Hari',
        night: 'Malam',
        week: 'Minggu',
        month: 'Bulan',
        service: 'Layanan',
        booking: 'Pemesanan',
      }[unit.toLowerCase()] ?? unit
    );
  }

  shortReference(reference: string): string {
    return shortReference(reference);
  }

  assetTypeLabel(type: AssetType): string {
    return {
      DOCUMENT_HANDLING: 'Penanganan dokumen',
      COURIER_SERVICE: 'Layanan kurir',
      VEHICLE: 'Kendaraan',
      WAREHOUSE: 'Gudang',
      MANPOWER: 'Tenaga kerja',
      OTHER: 'Layanan lainnya',
    }[type];
  }

  capacityLabel(asset: Asset): string {
    if (asset.capacityValue === null || asset.capacityValue === undefined) {
      return 'Tidak dicantumkan';
    }

    return `${new Intl.NumberFormat('id-ID').format(asset.capacityValue)} ${
      asset.capacityUnit || ''
    }`.trim();
  }

  sellerReviewReady(asset: Asset): boolean {
    return Boolean(
      asset.owner?.name &&
      asset.owner.email &&
      asset.owner.status === 'ACTIVE' &&
      asset.owner.verificationStatus === 'VERIFIED',
    );
  }

  listingInformationReady(asset: Asset): boolean {
    return Boolean(
      asset.name.trim() &&
      asset.description?.trim() &&
      asset.baseLocation.trim() &&
      asset.category?.status === 'ACTIVE',
    );
  }

  listingAttributesReady(asset: Asset): boolean {
    const requiredAttributes = this.listingAttributes(asset).filter(
      (attribute) => attribute.categoryAttribute?.isRequired,
    );

    return requiredAttributes.every((attribute) => this.hasReviewValue(attribute.value));
  }

  listingMediaReady(asset: Asset): boolean {
    return Boolean(listingImageUrl(asset));
  }

  listingReadyCount(asset: Asset): number {
    return [
      this.sellerReviewReady(asset),
      this.listingInformationReady(asset),
      this.listingAttributesReady(asset),
      this.listingMediaReady(asset),
    ].filter(Boolean).length;
  }

  listingReviewIssueCount(asset: Asset): number {
    return 4 - this.listingReadyCount(asset);
  }

  private finishReview(reviewedAsset: Asset, decision: ReviewDecision): void {
    this.mobileReviewOpen.set(false);
    this.closeMediaPreview();
    this.assets.update((assets) =>
      assets.map((asset) => (asset.id === reviewedAsset.id ? reviewedAsset : asset)),
    );
    this.selectedAssetId.set(null);
    this.resetReviewForm();
    this.load(false, true);
    this.notice.set(
      decision === 'APPROVE'
        ? `Produk ${reviewedAsset.name} telah disetujui dan sekarang aktif.`
        : `Produk ${reviewedAsset.name} telah ditolak dengan catatan perbaikan.`,
    );
  }

  private resetReviewForm(): void {
    this.selectedMediaIndex.set(0);
    this.reviewNote.set('');
    this.reviewError.set(null);
    this.pendingDecision.set(null);
  }

  private simpleValueLabel(value: unknown): string {
    if (value === null || value === undefined) return '-';
    if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
  }

  private fileSize(size?: number | null): string {
    if (!size) return 'Ukuran tidak tersedia';
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  private hasReviewValue(value: unknown): boolean {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return value.trim().length > 0;
    if (Array.isArray(value)) return value.length > 0;
    return true;
  }

  private apiErrorMessage(error: unknown, fallback: string): string {
    return apiErrorMessage(error, fallback);
  }
}
