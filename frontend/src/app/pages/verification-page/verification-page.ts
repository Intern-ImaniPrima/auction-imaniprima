import { ButtonDirective } from '../../shared/button/button.directive';
import { DatePipe } from '@angular/common';
import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AppIcon } from '../../shared/icon/icon';
import { AccountSettingsNav } from '../../shared/account-settings-nav/account-settings-nav';
import { finalize } from 'rxjs';

import {
  DocumentType,
  VerificationAttachment,
  VerificationRequest,
  VerificationRequestStatus,
  VerificationStatus,
} from '../../core/models';
import { SessionService } from '../../core/session.service';
import {
  SubmitVerificationUploadPayload,
  VerificationApiService,
} from '../../core/verification-api.service';
import { AppFeedback } from '../../shared/feedback/feedback';
import { Spinner } from '../../shared/spinner/spinner';
import { UploadPolicy } from '../../core/upload-policy';

const ALLOWED_DOCUMENT_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_DOCUMENT_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];

interface DocumentOption {
  value: DocumentType;
  label: string;
}

interface PendingAttachment {
  id: number;
  type: DocumentType | '';
  file: File | null;
}

@Component({
  selector: 'app-verification-page',
  imports: [
    Spinner,
    DatePipe,
    ReactiveFormsModule,
    AppIcon,
    ButtonDirective,
    AppFeedback,
    AccountSettingsNav,
  ],
  templateUrl: './verification-page.html',
  styleUrls: ['./verification-page.scss', './verification-seller-clean.scss'],
})
export class VerificationPage implements OnInit {
  readonly uploadPolicy = inject(UploadPolicy);
  private readonly fb = inject(FormBuilder);
  private readonly verificationApi = inject(VerificationApiService);

  readonly session = inject(SessionService);
  readonly documentInput = viewChild<ElementRef<HTMLInputElement>>('documentInput');

  readonly apiRequests = signal<VerificationRequest[]>([]);
  readonly selectedFile = signal<File | null>(null);
  readonly attachments = signal<PendingAttachment[]>([]);
  private attachmentSequence = 0;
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
    const items = this.apiRequests();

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
  readonly selectedDocumentType = toSignal(this.form.controls.documentType.valueChanges, {
    initialValue: this.form.controls.documentType.value,
  });
  readonly documentTypeDescription = computed(() => {
    switch (this.selectedDocumentType()) {
      case 'PERSONAL_ID':
        return 'Gunakan KTP, SIM, atau paspor yang masih berlaku atas nama pemilik akun.';
      case 'COMPANY_LEGAL_DOCUMENT':
        return 'Gunakan akta pendirian, SK Kemenkumham, atau dokumen pendirian badan usaha resmi.';
      case 'BUSINESS_LICENSE':
        return 'Gunakan NIB (Nomor Induk Berusaha), SIUP, atau izin operasional usaha yang aktif.';
      case 'TAX_DOCUMENT':
        return 'Gunakan NPWP pribadi atau NPWP badan usaha yang masih berlaku.';
      default:
        return 'Gunakan surat kuasa, surat domisili, atau dokumen pendukung resmi lainnya.';
    }
  });
  readonly statusBadgeLabel = computed(() => {
    switch (this.effectiveStatus()) {
      case 'VERIFIED':
        return 'Terverifikasi';
      case 'PENDING':
        return 'Menunggu verifikasi';
      case 'REJECTED':
        return 'Perlu perbaikan';
      default:
        return 'Belum diajukan';
    }
  });
  readonly latestRejectionNote = computed(() =>
    this.effectiveStatus() === 'REJECTED' ? this.latestRequest()?.reviewNote || null : null,
  );

  constructor() {
    if (this.isSeller()) {
      this.form.controls.companyName.addValidators([Validators.required, Validators.minLength(2)]);
      this.form.controls.companyName.updateValueAndValidity({ emitEvent: false });
    }
  }

  ngOnInit(): void {
    void this.uploadPolicy.load();
    this.load();
  }

  load(): void {
    this.clearFeedback();
    this.historyLoadFailed.set(false);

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
          this.error.set('Riwayat verifikasi belum dapat dimuat.');
        },
      });
  }

  refresh(): void {
    this.session.refreshCurrentUser().subscribe({ error: () => undefined });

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

    const issue = this.fileIssue(file);
    if (issue) {
      this.clearSelectedFile();
      this.error.set(issue);
      return;
    }

    this.selectedFile.set(file);
  }

  addAttachment(): void {
    if (this.attachments().length >= 3 || this.submitting()) return;
    this.attachments.update((items) => [
      ...items,
      { id: ++this.attachmentSequence, type: '', file: null },
    ]);
  }

  removeAttachment(id: number): void {
    this.attachments.update((items) => items.filter((item) => item.id !== id));
  }

  setAttachmentType(id: number, event: Event): void {
    const type = (event.target as HTMLSelectElement).value;
    const option = this.documentOptions().find((item) => item.value === type);
    this.attachments.update((items) =>
      items.map((item) => (item.id === id ? { ...item, type: option?.value ?? '' } : item)),
    );
  }

  setAttachmentFile(id: number, event: Event): void {
    const input = event.target as HTMLInputElement;
    let file = input.files?.[0] ?? null;
    const issue = file ? this.fileIssue(file) : null;
    if (issue) {
      input.value = '';
      file = null;
    }
    this.error.set(issue);
    this.attachments.update((items) =>
      items.map((item) => (item.id === id ? { ...item, file } : item)),
    );
  }

  clearSelectedFile(): void {
    this.selectedFile.set(null);
    const input = this.documentInput()?.nativeElement;

    if (input) {
      input.value = '';
    }
  }

  submit(): void {
    if (this.submitting()) return;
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
    const attachments: { type: DocumentType; file: File }[] = [];
    for (const { type, file } of this.attachments()) {
      if (!type || !file) {
        this.error.set('Lengkapi jenis dan file dokumen pendukung, atau hapus kolomnya.');
        return;
      }
      attachments.push({ type, file });
    }
    const payload: SubmitVerificationUploadPayload = {
      documentType: rawValue.documentType,
      documentNumber: rawValue.documentNumber,
      companyName: this.isSeller() ? rawValue.companyName : undefined,
      submittedNote: rawValue.submittedNote,
      ...(attachments.length ? { attachments } : {}),
    };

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

  downloadDocument(request: VerificationRequest, attachment?: VerificationAttachment): void {
    if (this.downloadBusyId()) {
      return;
    }

    this.clearFeedback();

    this.downloadBusyId.set(attachment?.id ?? request.id);
    const download = attachment
      ? this.verificationApi.downloadDocument(request.id, attachment.id)
      : this.verificationApi.downloadDocument(request.id);
    download.pipe(finalize(() => this.downloadBusyId.set(null))).subscribe({
      next: (document) =>
        this.saveBlob(
          document,
          attachment?.documentOriginalName ??
            `dokumen-verifikasi${request.documentMimeType === 'image/jpeg' ? '.jpg' : request.documentMimeType === 'image/png' ? '.png' : '.pdf'}`,
        ),
      error: () => this.error.set('Dokumen belum dapat diunduh.'),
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
      PENDING: 'Pengajuan Anda sedang diperiksa.',
      VERIFIED: 'Identitas akun telah disetujui dan status verifikasi aktif.',
      REJECTED: 'Periksa catatan peninjauan, lalu kirim dokumen perbaikan.',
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
    this.attachments.set([]);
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

  private fileIssue(file: File): string | null {
    if (!this.isAllowedFile(file)) return 'Dokumen harus berupa PDF, JPG, atau PNG.';
    if (file.size === 0) return 'Dokumen kosong tidak dapat diunggah.';
    if (file.size > this.uploadPolicy.limits().verification.maxSizeBytes) {
      return `Ukuran dokumen melebihi batas ${this.uploadPolicy.sizeLabel('verification')}.`;
    }
    return null;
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
    const response = error as { error?: { message?: string; errors?: { code?: string } } };
    const message = response?.error?.message;

    if (response?.error?.errors?.code === 'VERIFICATION_PENDING') {
      return 'Masih ada pengajuan yang sedang ditinjau.';
    }

    if (response?.error?.errors?.code === 'VERIFICATION_ALREADY_VERIFIED') {
      return 'Akun ini sudah terverifikasi.';
    }

    return message || 'Dokumen belum berhasil dikirim. Coba kembali.';
  }
}
