import { Component, ElementRef, afterRenderEffect, inject, input } from '@angular/core';
import { AppIcon } from '../icon/icon';

@Component({
  selector: 'app-feedback',
  imports: [AppIcon],
  template: `
    <div
      class="feedback"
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
    </div>
  `,
  styleUrl: './feedback.scss',
})
export class AppFeedback {
  readonly message = input.required<string>();
  readonly tone = input<'error' | 'success' | 'info'>('info');
  readonly focusMessage = input(false);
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
