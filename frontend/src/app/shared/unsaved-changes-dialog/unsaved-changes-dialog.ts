import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { UnsavedChangesService } from '../../core/unsaved-changes.service';

@Component({
  selector: 'app-unsaved-changes-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<dialog
    #dialog
    aria-labelledby="unsaved-title"
    aria-describedby="unsaved-description"
    (cancel)="$event.preventDefault(); state.answer(false)"
  >
    <h2 id="unsaved-title">Keluar tanpa menyimpan?</h2>
    <p id="unsaved-description">
      Perubahan Anda belum disimpan. Jika keluar, isian ini akan hilang.
    </p>
    <div class="actions">
      <button type="button" (click)="state.answer(false)">Lanjutkan mengisi</button>
      <button type="button" class="discard" (click)="state.answer(true)">
        Keluar tanpa menyimpan
      </button>
    </div>
  </dialog>`,
  styles: `
    dialog {
      width: min(480px, calc(100% - 32px));
      box-sizing: border-box;
      padding: 24px;
      border: 1px solid var(--color-border);
      border-radius: 8px;
      background: var(--color-surface);
      color: var(--color-text);
    }
    dialog::backdrop {
      background: rgb(0 0 0 / 50%);
    }
    h2 {
      margin: 0 0 12px;
      font-size: var(--text-xl);
    }
    p {
      margin: 0 0 24px;
      line-height: 1.5;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      justify-content: flex-end;
    }
    button {
      min-height: 44px;
      padding: 10px 16px;
      border: 1px solid var(--color-border);
      border-radius: 8px;
      font: inherit;
      background: var(--color-surface);
      color: var(--color-text);
      cursor: pointer;
    }
    .discard {
      background: var(--color-danger-text);
      border-color: var(--color-danger-text);
      color: #fff;
    }
  `,
})
export class UnsavedChangesDialog {
  readonly state = inject(UnsavedChangesService);
  readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');
  constructor() {
    effect(() => {
      const node = this.dialog()?.nativeElement;
      if (!node) return;
      if (this.state.requested() && !node.open) node.showModal();
      else if (!this.state.requested() && node.open) node.close();
    });
  }
}
