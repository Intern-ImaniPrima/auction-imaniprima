import { Directive, ElementRef, OnDestroy, effect, inject, input, output } from '@angular/core';

/**
 * Emits `reached` when the host element comes within `rootMargin` of the viewport.
 * While `paused` is true nothing is emitted; when it turns false the host is observed again,
 * so a sentinel that is still on screen after a short page triggers the next load.
 */
@Directive({ selector: '[appInfiniteScroll]' })
export class InfiniteScrollDirective implements OnDestroy {
  readonly paused = input(false);
  readonly rootMargin = input('600px 0px');
  readonly reached = output<void>();

  /** False when the browser cannot observe intersections; callers show a manual button. */
  static readonly supported = typeof IntersectionObserver !== 'undefined';

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private observer: IntersectionObserver | null = null;

  constructor() {
    effect(() => {
      const paused = this.paused();
      const rootMargin = this.rootMargin();
      this.disconnect();
      if (paused || !InfiniteScrollDirective.supported) return;

      this.observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) this.reached.emit();
        },
        { rootMargin },
      );
      this.observer.observe(this.host.nativeElement);
    });
  }

  ngOnDestroy(): void {
    this.disconnect();
  }

  private disconnect(): void {
    this.observer?.disconnect();
    this.observer = null;
  }
}
