import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { ShellIcon } from '../shell-icon/shell-icon';
import { ToastService } from './toast.service';

/** One host in the app shell. Desktop: top right. Phone: above the tab bar or action bar. */
@Component({
  selector: 'app-toast-host',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Lives in the always-loaded shell: shell icons only, never the full page icon set.
  imports: [ShellIcon],
  template: `
    <div class="toast-stack" aria-live="polite" aria-relevant="additions">
      @for (toast of toasts.toasts(); track toast.id) {
        <div
          class="toast"
          [attr.data-tone]="toast.tone"
          [attr.role]="toast.tone === 'error' ? 'alert' : 'status'"
          (mouseenter)="toasts.pause(toast.id)"
          (mouseleave)="toasts.resume(toast.id)"
          (focusin)="toasts.pause(toast.id)"
          (focusout)="toasts.resume(toast.id)"
        >
          @if (toast.tone === 'error') {
            <svg iconCloseCircle size="20" aria-hidden="true"></svg>
          } @else if (toast.tone === 'success') {
            <svg iconCheckboxCircle size="20" aria-hidden="true"></svg>
          } @else {
            <svg iconInformation size="20" aria-hidden="true"></svg>
          }
          <span class="toast-message">{{ toast.message }}</span>
          <button
            type="button"
            class="toast-close"
            aria-label="Tutup pesan"
            (click)="toasts.dismiss(toast.id)"
          >
            <svg iconClose size="18" aria-hidden="true"></svg>
          </button>
        </div>
      }
    </div>
  `,
  styleUrl: './toast-host.scss',
})
export class ToastHost {
  readonly toasts = inject(ToastService);
}
