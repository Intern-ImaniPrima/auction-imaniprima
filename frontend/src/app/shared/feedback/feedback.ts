import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  inject,
  input,
  output,
} from '@angular/core';
import { AppIcon } from '../icon/icon';

@Component({
  selector: 'app-feedback',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppIcon],
  template: `
    <div
      class="feedback"
      [class.error]="tone() === 'error'"
      [class.success]="tone() === 'success'"
      [attr.data-tone]="tone()"
      [attr.role]="tone() === 'error' ? 'alert' : 'status'"
      tabindex="-1"
    >
      @if (tone() === 'error') {
        <svg iconCloseCircle size="20" aria-hidden="true"></svg>
      } @else if (tone() === 'success') {
        <svg iconCheckboxCircle size="20" aria-hidden="true"></svg>
      } @else {
        <svg iconInformation size="20" aria-hidden="true"></svg>
      }
      <span>{{ message() }}</span>
      <ng-content />
      @if (dismissible()) {
        <button
          type="button"
          class="feedback-dismiss"
          title="Tutup pesan"
          [attr.aria-label]="dismissLabel()"
          (click)="dismissed.emit()"
        >
          <svg iconClose size="16" aria-hidden="true"></svg>
        </button>
      }
    </div>
  `,
  styleUrl: './feedback.scss',
})
export class AppFeedback {
  readonly message = input.required<string>();
  readonly tone = input<'error' | 'success' | 'info'>('info');
  readonly focusMessage = input(false);
  readonly dismissible = input(false);
  readonly dismissLabel = input('Tutup pesan');
  readonly dismissed = output<void>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    afterRenderEffect(() => {
      if (!this.message() || !this.focusMessage()) return;
      const message = this.host.nativeElement.querySelector<HTMLElement>('.feedback');
      message?.focus({ preventScroll: true });
      message?.scrollIntoView?.({ block: 'nearest' });
    });
  }
}
