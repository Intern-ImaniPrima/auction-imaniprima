import { DatePipe } from '@angular/common';
import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  LucideCheck,
  LucideDownload,
  LucideFileText,
  LucideImage,
  LucidePaperclip,
  LucideTrash2,
  LucideUpload,
  LucideX,
} from '@lucide/angular';

import { FulfillmentEvidence, PaymentTargetType } from '../../core/models';
import { OperationsApiService } from '../../core/operations-api.service';
import { SessionService } from '../../core/session.service';

type FulfillmentTargetType = Extract<PaymentTargetType, 'AUCTION_ORDER' | 'RENTAL_ORDER'>;
type EvidenceAction = 'UPLOAD' | `DELETE:${string}` | `DOWNLOAD:${string}`;

const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 5;
let evidencePanelSequence = 0;

@Component({
  selector: 'app-fulfillment-evidence-panel',
  imports: [
    DatePipe,
    ReactiveFormsModule,
    LucideCheck,
    LucideDownload,
    LucideFileText,
    LucideImage,
    LucidePaperclip,
    LucideTrash2,
    LucideUpload,
    LucideX,
  ],
  templateUrl: './fulfillment-evidence-panel.html',
  styleUrl: './fulfillment-evidence-panel.scss',
})
export class FulfillmentEvidencePanel {
  private readonly operationsApi = inject(OperationsApiService);
  readonly session = inject(SessionService);

  readonly targetType = input.required<FulfillmentTargetType>();
  readonly targetId = input.required<string>();
  readonly evidence = input<FulfillmentEvidence[]>([]);
  readonly canManage = input(false);
  readonly immutable = input(false);
  readonly evidenceChanged = output<FulfillmentEvidence[]>();

  readonly items = signal<FulfillmentEvidence[]>([]);
  readonly selectedFile = signal<File | null>(null);
  readonly action = signal<EvidenceAction | null>(null);
  readonly pendingRemovalId = signal<string | null>(null);
  readonly notice = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly remainingSlots = computed(() => Math.max(0, MAX_FILES - this.items().length));
  readonly uploadAvailable = computed(
    () => this.canManage() && !this.immutable() && this.remainingSlots() > 0,
  );

  readonly noteControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.minLength(3), Validators.maxLength(500)],
  });
  readonly fileInputId = `fulfillment-evidence-${++evidencePanelSequence}`;
  readonly noteInputId = `${this.fileInputId}-note`;

  private fileInputElement: HTMLInputElement | null = null;

  constructor() {
    effect(() => {
      this.items.set([...this.evidence()]);
    });
  }

  selectFile(event: Event): void {
    const inputElement = event.target as HTMLInputElement;
    const file = inputElement.files?.item(0) || null;
    this.fileInputElement = inputElement;
    this.clearFeedback();

    if (!file) {
      this.selectedFile.set(null);
      return;
    }

    if (!ALLOWED_TYPES.has(file.type)) {
      this.rejectFile('Gunakan file PDF, JPG, PNG, atau WebP.');
      return;
    }

    if (file.size === 0) {
      this.rejectFile('File bukti tidak boleh kosong.');
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      this.rejectFile('Ukuran file bukti maksimal 10 MB.');
      return;
    }

    this.selectedFile.set(file);
  }

  clearSelectedFile(): void {
    this.selectedFile.set(null);
    if (this.fileInputElement) this.fileInputElement.value = '';
  }

  upload(): void {
    const file = this.selectedFile();
    const note = this.noteControl.value.trim();
    this.clearFeedback();

    if (!this.uploadAvailable()) {
      this.error.set('Bukti tidak dapat ditambahkan pada status transaksi ini.');
      return;
    }

    if (!file) {
      this.error.set('Pilih file bukti terlebih dahulu.');
      return;
    }

    if (this.noteControl.invalid) {
      this.noteControl.markAsTouched();
      this.error.set('Catatan harus terdiri dari 3 sampai 500 karakter.');
      return;
    }

    if (this.session.mode() === 'demo') {
      this.appendEvidence(this.demoEvidence(file, note));
      return;
    }

    this.action.set('UPLOAD');
    const request =
      this.targetType() === 'AUCTION_ORDER'
        ? this.operationsApi.uploadOrderEvidence(this.targetId(), file, note || undefined)
        : this.operationsApi.uploadRentalEvidence(this.targetId(), file, note || undefined);

    request.subscribe({
      next: (uploadedEvidence) => this.appendEvidence(uploadedEvidence),
      error: (uploadError) => {
        this.action.set(null);
        this.error.set(this.apiError(uploadError, 'File bukti belum berhasil diunggah.'));
      },
    });
  }

  download(item: FulfillmentEvidence): void {
    this.clearFeedback();

    if (this.session.mode() === 'demo') {
      this.saveBlob(
        new Blob(['Bukti pemenuhan mode demo.'], { type: item.mimeType }),
        item.originalName,
      );
      return;
    }

    this.action.set(`DOWNLOAD:${item.id}`);
    const request =
      this.targetType() === 'AUCTION_ORDER'
        ? this.operationsApi.downloadOrderEvidence(this.targetId(), item.id)
        : this.operationsApi.downloadRentalEvidence(this.targetId(), item.id);

    request.subscribe({
      next: (document) => {
        this.action.set(null);
        this.saveBlob(document, item.originalName);
      },
      error: (downloadError) => {
        this.action.set(null);
        this.error.set(this.apiError(downloadError, 'File bukti belum berhasil diunduh.'));
      },
    });
  }

  requestRemoval(item: FulfillmentEvidence): void {
    if (!this.canRemove(item)) return;
    this.clearFeedback();
    this.pendingRemovalId.set(item.id);
  }

  cancelRemoval(): void {
    this.pendingRemovalId.set(null);
  }

  remove(item: FulfillmentEvidence): void {
    if (!this.canRemove(item)) return;

    if (this.session.mode() === 'demo') {
      this.commitItems(this.items().filter((evidence) => evidence.id !== item.id));
      this.pendingRemovalId.set(null);
      this.notice.set('Bukti pemenuhan dihapus dari transaksi demo.');
      return;
    }

    this.action.set(`DELETE:${item.id}`);
    const request =
      this.targetType() === 'AUCTION_ORDER'
        ? this.operationsApi.removeOrderEvidence(this.targetId(), item.id)
        : this.operationsApi.removeRentalEvidence(this.targetId(), item.id);

    request.subscribe({
      next: () => {
        this.action.set(null);
        this.pendingRemovalId.set(null);
        this.commitItems(this.items().filter((evidence) => evidence.id !== item.id));
        this.notice.set('Bukti pemenuhan berhasil dihapus.');
      },
      error: (removeError) => {
        this.action.set(null);
        this.error.set(this.apiError(removeError, 'Bukti pemenuhan belum berhasil dihapus.'));
      },
    });
  }

  canRemove(item: FulfillmentEvidence): boolean {
    return (
      this.canManage() &&
      !this.immutable() &&
      (this.session.hasRole('ADMIN') || item.uploaderId === this.session.user().id)
    );
  }

  isImage(item: FulfillmentEvidence): boolean {
    return item.mimeType.startsWith('image/');
  }

  fileSize(sizeBytes: number): string {
    if (sizeBytes < 1024) return `${sizeBytes} B`;
    if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`;
    return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  private appendEvidence(item: FulfillmentEvidence): void {
    this.action.set(null);
    this.commitItems([...this.items(), item]);
    this.clearSelectedFile();
    this.noteControl.reset('');
    this.notice.set('Bukti pemenuhan berhasil ditambahkan.');
  }

  private commitItems(items: FulfillmentEvidence[]): void {
    this.items.set(items);
    this.evidenceChanged.emit(items);
  }

  private demoEvidence(file: File, note: string): FulfillmentEvidence {
    const user = this.session.user();
    const targetType = this.targetType();

    return {
      id: `demo-evidence-${Date.now()}`,
      targetType,
      orderId: targetType === 'AUCTION_ORDER' ? this.targetId() : null,
      rentalOrderId: targetType === 'RENTAL_ORDER' ? this.targetId() : null,
      uploaderId: user.id,
      originalName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      note: note || null,
      createdAt: new Date().toISOString(),
      uploader: { id: user.id, name: user.name, email: user.email },
    };
  }

  private rejectFile(message: string): void {
    this.clearSelectedFile();
    this.error.set(message);
  }

  private clearFeedback(): void {
    this.notice.set(null);
    this.error.set(null);
  }

  private apiError(error: unknown, fallback: string): string {
    const response = error as { error?: { message?: string }; message?: string };
    return response?.error?.message || response?.message || fallback;
  }

  private saveBlob(document: Blob, fileName: string): void {
    const objectUrl = URL.createObjectURL(document);
    const anchor = window.document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = fileName;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  }
}
