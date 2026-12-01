import {
  DestroyRef,
  Directive,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
} from '@angular/core';

@Directive({
  selector: 'dialog[appModal]',
  host: {
    '(cancel)': 'cancel($event)',
    '(click)': 'backdrop($event)',
    '(keydown)': 'wrapFocus($event)',
  },
})
export class AppModal {
  readonly modalBusy = input(false);
  readonly modalDismiss = output<void>();
  private readonly node = inject<ElementRef<HTMLDialogElement>>(ElementRef).nativeElement;
  private returnFocus: HTMLElement | null = null;

  constructor() {
    afterNextRender(() => {
      if (this.node.isConnected && !this.node.open && typeof this.node.showModal === 'function') {
        this.returnFocus = this.node.ownerDocument.activeElement as HTMLElement | null;
        this.node.showModal();
      }
    });
    inject(DestroyRef).onDestroy(() => {
      if (this.node.open && typeof this.node.close === 'function') this.node.close();
      queueMicrotask(() => {
        const active = this.node.ownerDocument.activeElement;
        if (
          this.returnFocus?.isConnected &&
          (active === this.node.ownerDocument.body ||
            active === this.node ||
            this.node.contains(active))
        ) {
          this.returnFocus.focus({ preventScroll: true });
        }
      });
    });
  }

  cancel(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.modalBusy()) this.modalDismiss.emit();
  }

  wrapFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab' || !this.node.open) return;
    const controls = Array.from(
      this.node.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, a[href], [tabindex]',
      ),
    ).filter(
      (element) =>
        element.tabIndex >= 0 &&
        !element.matches(':disabled') &&
        element.getClientRects().length > 0,
    );
    const target = event.shiftKey ? controls.at(-1) : controls[0];
    const boundary = event.shiftKey ? controls[0] : controls.at(-1);
    // Native inertness protects the page; wrap the edge so Tab stays in the form, not browser chrome.
    if (target && this.node.ownerDocument.activeElement === boundary) {
      event.preventDefault();
      target.focus();
    }
  }

  backdrop(event: MouseEvent): void {
    if (event.target !== this.node || event.detail === 0) return;
    const rect = this.node.getBoundingClientRect();
    if (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    )
      this.cancel(event);
  }
}
