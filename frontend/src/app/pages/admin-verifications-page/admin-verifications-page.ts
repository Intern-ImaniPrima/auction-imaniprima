import { PageNavigation } from '../../shared/page-navigation/page-navigation';
import { AppModal } from '../../shared/modal/modal';
import { DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  Injector,
  OnDestroy,
  OnInit,
  computed,
  afterNextRender,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { AppIcon } from '../../shared/icon/icon';
import { Subscription, finalize, forkJoin } from 'rxjs';

import { AdminApiService } from '../../core/admin-api.service';
import { apiErrorMessage, shortReference } from '../../core/order-display';
import {
  DocumentType,
  UserStatus,
  VerificationAttachment,
  VerificationRequest,
  VerificationRequestStatus,
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import { AppFeedback } from '../../shared/feedback/feedback';
import { Spinner } from '../../shared/spinner/spinner';
import { ToastService } from '../../shared/feedback/toast.service';

type VerificationFilter = 'ALL' | VerificationRequestStatus;
type ReviewDecision = 'APPROVE' | 'REJECT';

interface FilterOption {
  value: VerificationFilter;
  label: string;
}

interface VerificationDocumentPreview {
  requestId: string;
  name: string;
  mimeType: string;
  objectUrl: string;
}

@Component({
  selector: 'app-admin-verifications-page',
  imports: [PageNavigation, AppModal, Spinner, DatePipe, AppIcon, AppFeedback],
  templateUrl: './admin-verifications-page.html',
  styleUrls: [
    './admin-verifications-page.scss',
    './admin-verifications-theme.scss',
    './admin-verifications-mobile.scss',
  ],
})
export class AdminVerificationsPage implements OnInit, OnDestroy {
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
    { value: 'PENDING', label: 'Perlu direview' },
    { value: 'ALL', label: 'Semua' },
    { value: 'APPROVED', label: 'Disetujui' },
    { value: 'REJECTED', label: 'Ditolak' },
  ];

  readonly requests = signal<VerificationRequest[]>([]);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly activeFilter = signal<VerificationFilter>('PENDING');
  readonly searchQuery = signal('');
  readonly selectedRequestId = signal<string | null>(null);
  readonly reviewNote = signal('');
  readonly reviewError = signal<string | null>(null);
  readonly pendingDecision = signal<ReviewDecision | null>(null);
  readonly actionBusyId = signal<string | null>(null);
  readonly downloadBusyId = signal<string | null>(null);
  readonly previewBusyId = signal<string | null>(null);
  readonly documentPreview = signal<VerificationDocumentPreview | null>(null);

  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly counts = signal<Record<VerificationFilter, number>>({
    ALL: 0,
    PENDING: 0,
    APPROVED: 0,
    REJECTED: 0,
  });
  readonly filteredRequests = computed(() => {
    const filter = this.activeFilter();
    const query = this.searchQuery().trim().toLocaleLowerCase('id-ID');

    return [...this.requests()]
      .filter((request) => filter === 'ALL' || request.status === filter)
      .filter((request) => {
        if (!query) {
          return true;
        }

        return [
          request.user?.name,
          request.user?.email,
          request.companyName,
          request.documentNumber,
          request.documentOriginalName,
          this.documentTypeLabel(request.documentType),
        ]
          .filter(Boolean)
          .some((value) => String(value).toLocaleLowerCase('id-ID').includes(query));
      })
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
  });
  readonly selectedRequest = computed(() => {
    const requests = this.filteredRequests();
    const selectedId = this.selectedRequestId();

    return requests.find((request) => request.id === selectedId) ?? requests[0] ?? null;
  });
  readonly reviewNoteLength = computed(() => this.reviewNote().length);
  readonly reviewBusy = computed(() => this.actionBusyId() === this.selectedRequest()?.id);

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => {
      if (this.searchTimer) clearTimeout(this.searchTimer);
      this.loadRequest?.unsubscribe();
    });
    this.load();
  }

  ngOnDestroy(): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.closeDocumentPreview();
  }

  @HostListener('document:keydown.escape')
  closePreviewOnEscape(): void {
    if (this.documentPreview()) {
      this.closeDocumentPreview();
    }
  }

  load(showNotice = false, preserveNotice = false): void {
    if (!preserveNotice) this.notice.set(null);
    this.error.set(null);
    this.loadFailed.set(false);
    this.cancelDecision();
    this.closeDocumentPreview();

    if (!this.isAdmin()) {
      this.error.set('Akses Admin diperlukan untuk membuka antrean verifikasi.');
      return;
    }

    const sequence = ++this.loadSequence;
    this.loadRequest?.unsubscribe();
    this.loading.set(true);
    this.loadRequest = forkJoin({
      result: this.adminApi.listVerifications({
        page: this.page(),
        limit: 20,
        status:
          this.activeFilter() === 'ALL'
            ? undefined
            : (this.activeFilter() as VerificationRequestStatus),
        q: this.searchQuery(),
      }),
      counts: forkJoin(
        this.filters.map((filter) =>
          this.adminApi.listVerifications({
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
          this.requests.set(result.items);
          this.totalItems.set(result.meta.total);
          this.totalPages.set(Math.max(1, result.meta.totalPages));
          this.counts.set(
            Object.fromEntries(
              this.filters.map((filter, index) => [filter.value, counts[index].meta.total]),
            ) as Record<VerificationFilter, number>,
          );
          if (showNotice) {
            this.toast.success('Antrean verifikasi berhasil diperbarui.');
          }
        },
        error: (requestError) => {
          if (sequence !== this.loadSequence) return;
          this.requests.set([]);
          this.totalItems.set(0);
          this.totalPages.set(1);
          this.counts.set({
            PENDING: 0,
            APPROVED: 0,
            REJECTED: 0,
            ALL: 0,
          });
          this.selectedRequestId.set(null);
          this.loadFailed.set(true);
          this.error.set(
            this.apiErrorMessage(requestError, 'Antrean verifikasi belum dapat dimuat.'),
          );
        },
      });
  }

  changePage(delta: number): void {
    const page = this.page() + delta;
    if (this.loading() || page < 1 || page > this.totalPages()) return;
    this.page.set(page);
    this.selectedRequestId.set(null);
    this.load();
  }

  setFilter(filter: VerificationFilter): void {
    this.mobileReviewOpen.set(false);
    this.closeDocumentPreview();
    this.activeFilter.set(filter);
    this.page.set(1);
    this.selectedRequestId.set(null);
    this.resetReviewForm();
    this.load();
  }

  setSearch(event: Event): void {
    this.mobileReviewOpen.set(false);
    this.closeDocumentPreview();
    this.searchQuery.set((event.target as HTMLInputElement).value);
    this.page.set(1);
    this.selectedRequestId.set(null);
    this.resetReviewForm();
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(), 250);
  }

  selectRequest(request: VerificationRequest): void {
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
    this.closeDocumentPreview();
    this.selectedRequestId.set(request.id);
    this.reviewNote.set(request.status === 'PENDING' ? '' : request.reviewNote || '');
    this.reviewError.set(null);
    this.pendingDecision.set(null);
  }

  isSelected(request: VerificationRequest): boolean {
    return this.selectedRequest()?.id === request.id;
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

  shortReference(reference: string): string {
    return shortReference(reference);
  }

  updateReviewNote(event: Event): void {
    this.reviewNote.set((event.target as HTMLTextAreaElement).value.slice(0, 1000));
    this.reviewError.set(null);
    this.pendingDecision.set(null);
  }

  beginDecision(decision: ReviewDecision): void {
    const request = this.selectedRequest();
    const note = this.reviewNote().trim();

    this.reviewError.set(null);

    if (!request || request.status !== 'PENDING' || this.reviewBusy()) {
      return;
    }

    if (note.length === 1) {
      this.reviewError.set('Catatan review harus berisi minimal 2 karakter.');
      return;
    }

    if (decision === 'REJECT' && note.length < 2) {
      this.reviewError.set(
        'Tuliskan alasan penolakan agar pemohon tahu apa yang perlu diperbaiki.',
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
    const request = this.selectedRequest();
    const decision = this.pendingDecision();
    const note = this.reviewNote().trim();

    if (!request || request.status !== 'PENDING' || !decision || this.reviewBusy()) {
      return;
    }

    this.notice.set(null);
    this.error.set(null);
    this.actionBusyId.set(request.id);

    this.adminApi.reviewVerification(request.id, decision, note || undefined).subscribe({
      next: (reviewedRequest) => {
        this.actionBusyId.set(null);
        this.finishReview(reviewedRequest, decision);
      },
      error: (reviewError) => {
        this.actionBusyId.set(null);
        this.error.set(this.apiErrorMessage(reviewError, 'Keputusan review belum dapat disimpan.'));
      },
    });
  }

  downloadDocument(request: VerificationRequest, attachment?: VerificationAttachment): void {
    if (this.downloadBusyId()) {
      return;
    }

    this.notice.set(null);
    this.error.set(null);

    this.downloadBusyId.set(attachment?.id ?? request.id);
    const download = attachment
      ? this.adminApi.downloadVerificationDocument(request.id, attachment.id)
      : this.adminApi.downloadVerificationDocument(request.id);
    download.pipe(finalize(() => this.downloadBusyId.set(null))).subscribe({
      next: (document) =>
        this.saveBlob(document, attachment?.documentOriginalName ?? this.documentName(request)),
      error: (downloadError) => {
        this.error.set(this.apiErrorMessage(downloadError, 'Dokumen belum dapat diunduh.'));
      },
    });
  }

  previewDocument(request: VerificationRequest, attachment?: VerificationAttachment): void {
    if (this.previewBusyId()) {
      return;
    }

    this.notice.set(null);
    this.error.set(null);
    this.closeDocumentPreview();

    this.previewBusyId.set(attachment?.id ?? request.id);
    const download = attachment
      ? this.adminApi.downloadVerificationDocument(request.id, attachment.id)
      : this.adminApi.downloadVerificationDocument(request.id);
    download.pipe(finalize(() => this.previewBusyId.set(null))).subscribe({
      next: (document) => this.openDocumentPreview(request, document, attachment),
      error: (previewError) => {
        this.error.set(this.apiErrorMessage(previewError, 'Pratinjau dokumen belum dapat dimuat.'));
      },
    });
  }

  mimeTypeLabel(mimeType?: string | null): string {
    switch (mimeType) {
      case 'application/pdf':
        return 'PDF';
      case 'image/jpeg':
        return 'Gambar JPEG';
      case 'image/png':
        return 'Gambar PNG';
      case 'image/webp':
        return 'Gambar WebP';
      default:
        return 'Dokumen';
    }
  }

  closeDocumentPreview(): void {
    const preview = this.documentPreview();

    if (preview) {
      URL.revokeObjectURL(preview.objectUrl);
      this.documentPreview.set(null);
    }
  }

  isImagePreview(preview: VerificationDocumentPreview): boolean {
    return this.canPreviewDocument(preview.mimeType);
  }

  canPreviewDocument(mimeType?: string | null): boolean {
    return mimeType === 'image/jpeg' || mimeType === 'image/png';
  }

  filterCount(filter: VerificationFilter): number {
    return this.counts()[filter];
  }

  applicantName(request: VerificationRequest): string {
    return request.user?.name || request.companyName || request.userId;
  }

  statusLabel(status: VerificationRequestStatus): string {
    return {
      PENDING: 'Perlu direview',
      APPROVED: 'Disetujui',
      REJECTED: 'Ditolak',
    }[status];
  }

  accountStatusLabel(status?: UserStatus): string {
    if (!status) {
      return 'Tidak tersedia';
    }

    return {
      ACTIVE: 'Aktif',
      SUSPENDED: 'Ditangguhkan',
      DELETED: 'Dihapus',
    }[status];
  }

  /** Older requests got an automatic "Uploaded document: <file>" note; that is not the applicant's. */
  applicantNote(note: string | null | undefined): string {
    return note && !/^Uploaded document: /.test(note) ? note : '';
  }

  documentTypeLabel(type: DocumentType): string {
    return {
      PERSONAL_ID: 'Identitas pribadi',
      COMPANY_LEGAL_DOCUMENT: 'Dokumen legal perusahaan',
      TAX_DOCUMENT: 'Dokumen perpajakan',
      BUSINESS_LICENSE: 'Izin usaha',
      OTHER: 'Dokumen pendukung',
    }[type];
  }

  verificationKind(request: VerificationRequest): 'KYC' | 'KYB' {
    if (
      request.companyName ||
      ['COMPANY_LEGAL_DOCUMENT', 'TAX_DOCUMENT', 'BUSINESS_LICENSE'].includes(request.documentType)
    ) {
      return 'KYB';
    }

    return 'KYC';
  }

  verificationSubjectLabel(request: VerificationRequest): 'Buyer' | 'Seller' {
    return this.verificationKind(request) === 'KYB' ? 'Seller' : 'Buyer';
  }

  fileSize(size?: number | null): string {
    if (!size) return 'Ukuran tidak tersedia';
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  accountReviewReady(request: VerificationRequest): boolean {
    return Boolean(request.user?.name && request.user.email && request.user.status === 'ACTIVE');
  }

  applicantReviewReady(request: VerificationRequest): boolean {
    if (this.verificationKind(request) === 'KYB') {
      return Boolean(request.companyName?.trim());
    }

    return Boolean(request.user?.name);
  }

  documentIdentityReady(request: VerificationRequest): boolean {
    return Boolean(request.documentType && request.documentNumber?.trim());
  }

  documentFileReady(request: VerificationRequest): boolean {
    return Boolean(
      request.documentUrl &&
      request.documentOriginalName &&
      request.documentMimeType &&
      request.documentSizeBytes,
    );
  }

  verificationReadyCount(request: VerificationRequest): number {
    return [
      this.accountReviewReady(request),
      this.applicantReviewReady(request),
      this.documentIdentityReady(request),
      this.documentFileReady(request),
    ].filter(Boolean).length;
  }

  verificationIssueCount(request: VerificationRequest): number {
    return 4 - this.verificationReadyCount(request);
  }

  private finishReview(reviewedRequest: VerificationRequest, decision: ReviewDecision): void {
    this.mobileReviewOpen.set(false);
    this.closeDocumentPreview();
    this.requests.update((requests) =>
      requests.map((request) => (request.id === reviewedRequest.id ? reviewedRequest : request)),
    );
    this.selectedRequestId.set(null);
    this.resetReviewForm();
    this.load(false, true);
    this.notice.set(
      decision === 'APPROVE'
        ? `Verifikasi ${this.applicantName(reviewedRequest)} telah disetujui.`
        : `Verifikasi ${this.applicantName(reviewedRequest)} telah ditolak dengan catatan perbaikan.`,
    );
    afterNextRender(
      () => {
        const feedback = this.hostElement.nativeElement.querySelector<HTMLElement>(
          '#verification-review-result',
        );
        feedback?.focus();
        feedback?.scrollIntoView?.({ block: 'nearest' });
      },
      { injector: this.injector },
    );
  }

  private resetReviewForm(): void {
    this.reviewNote.set('');
    this.reviewError.set(null);
    this.pendingDecision.set(null);
  }

  private documentName(request: VerificationRequest): string {
    if (request.documentOriginalName) {
      return request.documentOriginalName;
    }

    const extension =
      request.documentMimeType === 'image/jpeg'
        ? 'jpg'
        : request.documentMimeType === 'image/png'
          ? 'png'
          : 'pdf';
    return `verifikasi-${request.id}.${extension}`;
  }

  private openDocumentPreview(
    request: VerificationRequest,
    document: Blob,
    attachment?: VerificationAttachment,
  ): void {
    const objectUrl = URL.createObjectURL(document);
    const mimeType =
      document.type ||
      attachment?.documentMimeType ||
      request.documentMimeType ||
      'application/octet-stream';

    this.documentPreview.set({
      requestId: attachment?.id ?? request.id,
      name:
        attachment?.documentOriginalName ||
        request.documentOriginalName ||
        this.documentName(request),
      mimeType,
      objectUrl,
    });
  }

  private saveBlob(document: Blob, fileName: string): void {
    const objectUrl = URL.createObjectURL(document);
    const anchor = window.document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.style.display = 'none';
    window.document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  }

  private apiErrorMessage(error: unknown, fallback: string): string {
    return apiErrorMessage(error, fallback);
  }
}
