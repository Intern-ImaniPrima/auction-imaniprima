import { DatePipe } from '@angular/common';
import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideAlertCircle,
  LucideCheck,
  LucideCheckCircle2,
  LucideClock3,
  LucideDownload,
  LucideFileCheck2,
  LucideFileText,
  LucideIdCard,
  LucideRefreshCw,
  LucideSend,
  LucideShieldCheck,
  LucideUploadCloud,
  LucideX,
  LucideXCircle,
} from '@lucide/angular';
import { finalize } from 'rxjs';

import {
  DocumentType,
  VerificationRequest,
  VerificationRequestStatus,
  VerificationStatus,
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import {
  SubmitVerificationUploadPayload,
  VerificationApiService,
} from '../../core/verification-api.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

const MAX_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_DOCUMENT_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_DOCUMENT_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];

interface DocumentOption {
  value: DocumentType;
  label: string;
}

@Component({
  selector: 'app-verification-page',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    LucideAlertCircle,
    LucideCheck,
    LucideCheckCircle2,
    LucideClock3,
    LucideDownload,
    LucideFileCheck2,
    LucideFileText,
    LucideIdCard,
    LucideRefreshCw,
    LucideSend,
    LucideShieldCheck,
    LucideUploadCloud,
    LucideX,
    LucideXCircle,
  ],
  templateUrl: './verification-page.html',
  styleUrls: ['./verification-page.scss', './verification-seller-clean.scss'],
})
export class VerificationPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly verificationApi = inject(VerificationApiService);

  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);
  readonly documentInput = viewChild<ElementRef<HTMLInputElement>>('documentInput');

  readonly apiRequests = signal<VerificationRequest[]>([]);
  readonly selectedFile = signal<File | null>(null);
  readonly draggingFile = signal(false);
  readonly loading = signal(false);
  readonly historyLoadFailed = signal(false);
  readonly submitting = signal(false);
  readonly downloadBusyId = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);

  readonly isSeller = computed(() => this.session.hasRole('VENDOR'));
  readonly verificationKind = computed(() => (this.isSeller() ? 'KYB' : 'KYC'));
  readonly accountTypeLabel = computed(() => (this.isSeller() ? 'Akun Seller' : 'Akun Buyer'));
  readonly documentOptions = computed<DocumentOption[]>(() =>
    this.isSeller()
      ? [
          { value: 'COMPANY_LEGAL_DOCUMENT', label: 'Dokumen legal perusahaan' },
          { value: 'BUSINESS_LICENSE', label: 'Izin usaha' },
          { value: 'TAX_DOCUMENT', label: 'Dokumen perpajakan' },
          { value: 'OTHER', label: 'Dokumen pendukung lain' },
        ]
      : [
          { value: 'PERSONAL_ID', label: 'Identitas pribadi' },
          { value: 'TAX_DOCUMENT', label: 'Dokumen perpajakan' },
          { value: 'OTHER', label: 'Dokumen pendukung lain' },
        ],
  );
  readonly requests = computed(() => {
    const items =
      this.session.mode() === 'demo'
        ? this.store.verifications().filter((request) => request.userId === this.session.user().id)
        : this.apiRequests();

    return [...items].sort(
      (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime(),
    );
  });
  readonly latestRequest = computed(() => this.requests()[0] ?? null);
  readonly effectiveStatus = computed<VerificationStatus>(() => {
    const latestRequest = this.latestRequest();

    if (latestRequest?.status === 'PENDING') return 'PENDING';
    if (latestRequest?.status === 'APPROVED') return 'VERIFIED';
    if (
      latestRequest?.status === 'REJECTED' &&
      this.session.user().verificationStatus !== 'VERIFIED'
    ) {
      return 'REJECTED';
    }

    return this.session.user().verificationStatus;
  });
  readonly canSubmit = computed(
    () => this.effectiveStatus() === 'UNVERIFIED' || this.effectiveStatus() === 'REJECTED',
  );
  readonly progressStep = computed(() => {
    if (this.effectiveStatus() === 'VERIFIED') return 3;
    if (this.effectiveStatus() === 'PENDING') return 2;
    return 1;
  });

  readonly form = this.fb.nonNullable.group({
    documentType: [
      (this.session.hasRole('VENDOR') ? 'COMPANY_LEGAL_DOCUMENT' : 'PERSONAL_ID') as DocumentType,
      [Validators.required],
    ],
    documentNumber: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    companyName: ['', [Validators.maxLength(160)]],
    submittedNote: ['', [Validators.maxLength(1000)]],
  });

  constructor() {
    if (this.isSeller()) {
      this.form.controls.companyName.addValidators([Validators.required, Validators.minLength(2)]);
      this.form.controls.companyName.updateValueAndValidity({ emitEvent: false });
    }
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.clearFeedback();
    this.historyLoadFailed.set(false);

    if (this.session.mode() === 'demo') {
      return;
    }

    this.loading.set(true);
    this.verificationApi
      .listMine()
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (requests) => {
          this.apiRequests.set(requests);
          this.historyLoadFailed.set(false);
        },
        error: () => {
          this.historyLoadFailed.set(true);
          this.error.set('Riwayat verifikasi belum dapat dimuat dari server.');
        },
      });
  }

  refresh(): void {
    if (this.session.mode() === 'api') {
      this.session.refreshCurrentUser().subscribe({ error: () => undefined });
    }

    this.load();
  }

  onFileInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.setFile(input.files?.[0] ?? null);
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.draggingFile.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    this.draggingFile.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.draggingFile.set(false);
    this.setFile(event.dataTransfer?.files?.[0] ?? null);
  }

  setFile(file: File | null): void {
    this.error.set(null);

    if (!file) {
      this.clearSelectedFile();
      return;
    }

    if (!this.isAllowedFile(file)) {
      this.clearSelectedFile();
      this.error.set('Dokumen harus berupa PDF, JPG, atau PNG.');
      return;
    }

    if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
      this.clearSelectedFile();
      this.error.set('Ukuran dokumen melebihi batas 5 MB.');
      return;
    }

    if (file.size === 0) {
      this.clearSelectedFile();
      this.error.set('Dokumen kosong tidak dapat diunggah.');
      return;
    }

    this.selectedFile.set(file);
  }

  clearSelectedFile(): void {
    this.selectedFile.set(null);
    const input = this.documentInput()?.nativeElement;

    if (input) {
      input.value = '';
    }
  }

  submit(): void {
    this.clearFeedback();
    this.form.markAllAsTouched();

    if (!this.canSubmit()) {
      this.error.set('Akun ini belum dapat mengirim pengajuan baru.');
      return;
    }

    if (this.form.invalid) {
      this.error.set('Lengkapi data wajib sebelum mengirim pengajuan.');
      return;
    }

    const document = this.selectedFile();

    if (!document) {
      this.error.set('Pilih dokumen yang akan diverifikasi.');
      return;
    }

    const rawValue = this.form.getRawValue();
    const payload: SubmitVerificationUploadPayload = {
      documentType: rawValue.documentType,
      documentNumber: rawValue.documentNumber,
      companyName: this.isSeller() ? rawValue.companyName : undefined,
      submittedNote: rawValue.submittedNote,
    };

    if (this.session.mode() === 'demo') {
      this.store.submitVerification(this.session.user(), {
        ...payload,
        documentUrl: `demo-upload://${encodeURIComponent(document.name)}`,
        documentOriginalName: document.name,
        documentMimeType: document.type,
        documentSizeBytes: document.size,
      });
      this.session.updateVerificationStatus('PENDING');
      this.finishSubmission();
      return;
    }

    this.submitting.set(true);
    this.verificationApi
      .submitWithUpload(payload, document)
      .pipe(finalize(() => this.submitting.set(false)))
      .subscribe({
        next: (request) => {
          this.apiRequests.update((items) => [request, ...items]);
          this.session.updateVerificationStatus('PENDING');
          this.session.refreshCurrentUser().subscribe({ error: () => undefined });
          this.finishSubmission();
        },
        error: (error) => this.error.set(this.errorMessage(error)),
      });
  }

  downloadDocument(request: VerificationRequest): void {
    if (this.downloadBusyId()) {
      return;
    }

    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      const demoDocument = new Blob(
        [
          `Dokumen demo verifikasi\nJenis: ${this.documentTypeLabel(request.documentType)}\nNomor: ${
            request.documentNumber || '-'
          }\n`,
        ],
        { type: 'text/plain' },
      );
      this.saveBlob(demoDocument, request.documentOriginalName || `verifikasi-${request.id}.txt`);
      this.notice.set('Dokumen contoh berhasil diunduh.');
      return;
    }

    this.downloadBusyId.set(request.id);
    this.verificationApi
      .downloadDocument(request.id)
      .pipe(finalize(() => this.downloadBusyId.set(null)))
      .subscribe({
        next: (document) => this.saveBlob(document, this.documentName(request)),
        error: () => this.error.set('Dokumen belum dapat diunduh dari server.'),
      });
  }

  statusLabel(status: VerificationStatus = this.effectiveStatus()): string {
    return {
      UNVERIFIED: 'Belum diajukan',
      PENDING: 'Sedang ditinjau',
      VERIFIED: 'Terverifikasi',
      REJECTED: 'Perlu diperbaiki',
    }[status];
  }

  statusDescription(): string {
    return {
      UNVERIFIED: `Lengkapi dokumen ${this.verificationKind()} untuk mengaktifkan kepercayaan akun.`,
      PENDING: 'Tim operasional sedang memeriksa dokumen yang Anda kirim.',
      VERIFIED: 'Identitas akun telah disetujui dan status verifikasi aktif.',
      REJECTED: 'Periksa catatan reviewer, lalu kirim dokumen perbaikan.',
    }[this.effectiveStatus()];
  }

  requestStatusLabel(status: VerificationRequestStatus): string {
    return {
      PENDING: 'Dalam peninjauan',
      APPROVED: 'Disetujui',
      REJECTED: 'Ditolak',
    }[status];
  }

  documentTypeLabel(type: DocumentType): string {
    const labels: Record<DocumentType, string> = {
      PERSONAL_ID: 'Identitas pribadi',
      COMPANY_LEGAL_DOCUMENT: 'Dokumen legal perusahaan',
      TAX_DOCUMENT: 'Dokumen perpajakan',
      BUSINESS_LICENSE: 'Izin usaha',
      OTHER: 'Dokumen pendukung',
    };

    return labels[type];
  }

  documentName(request: VerificationRequest): string {
    if (request.documentOriginalName) {
      return request.documentOriginalName;
    }

    const extension =
      request.documentMimeType === 'image/jpeg'
        ? '.jpg'
        : request.documentMimeType === 'image/png'
          ? '.png'
          : '.pdf';
    return `${request.documentType.toLowerCase()}-${request.id}${extension}`;
  }

  formatBytes(size?: number | null): string {
    if (!size) return 'Ukuran tidak tersedia';
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  private finishSubmission(): void {
    this.notice.set('Dokumen berhasil dikirim dan masuk ke antrean peninjauan.');
    this.clearSelectedFile();
    this.form.reset({
      documentType: this.isSeller() ? 'COMPANY_LEGAL_DOCUMENT' : 'PERSONAL_ID',
      documentNumber: '',
      companyName: '',
      submittedNote: '',
    });
  }

  private isAllowedFile(file: File): boolean {
    const normalizedName = file.name.toLowerCase();
    return (
      ALLOWED_DOCUMENT_TYPES.has(file.type) ||
      ALLOWED_DOCUMENT_EXTENSIONS.some((extension) => normalizedName.endsWith(extension))
    );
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

  private clearFeedback(): void {
    this.notice.set(null);
    this.error.set(null);
  }

  private errorMessage(error: unknown): string {
    const response = error as { error?: { message?: string } };
    const message = response?.error?.message;

    if (message === 'A pending verification request already exists') {
      return 'Masih ada pengajuan yang sedang ditinjau.';
    }

    if (message === 'User is already verified') {
      return 'Akun ini sudah terverifikasi.';
    }

    return message || 'Dokumen belum berhasil dikirim. Coba kembali.';
  }
}
