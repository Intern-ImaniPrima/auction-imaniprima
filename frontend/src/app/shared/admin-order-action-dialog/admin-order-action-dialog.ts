import { AppModal } from '../modal/modal';
import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { AppIcon } from '../icon/icon';

export type AdminOrderAction = 'CANCEL' | 'COMPLETE';

export interface AdminOrderActionConfirmation {
  action: AdminOrderAction;
  reason?: string;
  completionNote?: string;
}

export interface AdminOrderCompletionBlock {
  message: string;
  allowedAt: Date | null;
}

@Component({
  selector: 'app-admin-order-action-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppModal, AppIcon, DatePipe],
  templateUrl: './admin-order-action-dialog.html',
  styleUrl: './admin-order-action-dialog.scss',
})
export class AdminOrderActionDialog {
  readonly action = input.required<AdminOrderAction>();
  readonly subject = input.required<string>();
  readonly busy = input(false);
  readonly reasonRequired = input(true);
  readonly completionNoteRequired = input(true);
  readonly completionBlock = input<AdminOrderCompletionBlock | null>(null);
  readonly blocked = computed(
    () => this.action() === 'COMPLETE' && this.completionBlock() !== null,
  );
  readonly confirmed = output<AdminOrderActionConfirmation>();
  readonly dismissed = output<void>();

  readonly note = signal('');
  readonly noteTouched = signal(false);
  readonly trimmedNote = computed(() => this.note().trim());
  readonly noteRequired = computed(() =>
    this.action() === 'CANCEL' ? this.reasonRequired() : this.completionNoteRequired(),
  );
  readonly noteMaxLength = computed(() => (this.action() === 'CANCEL' ? 500 : 1000));
  readonly noteError = computed(() => {
    const length = this.trimmedNote().length;
    if (this.noteRequired() && length === 0) {
      return this.action() === 'CANCEL'
        ? 'Alasan pembatalan wajib diisi.'
        : 'Catatan pelaksanaan wajib diisi.';
    }
    if (length > 0 && length < 10) return 'Catatan minimal 10 karakter.';
    if (length > this.noteMaxLength()) {
      return `Catatan maksimal ${this.noteMaxLength()} karakter.`;
    }
    return null;
  });

  updateNote(event: Event): void {
    this.note.set((event.target as HTMLTextAreaElement).value);
  }

  dismiss(): void {
    if (this.busy()) return;
    this.dismissed.emit();
  }

  confirm(): void {
    if (this.busy() || this.blocked()) return;

    this.noteTouched.set(true);
    if (this.noteError()) return;

    const note = this.trimmedNote();
    this.confirmed.emit({
      action: this.action(),
      ...(this.action() === 'CANCEL' && note ? { reason: note } : {}),
      ...(this.action() === 'COMPLETE' && note ? { completionNote: note } : {}),
    });
  }
}
