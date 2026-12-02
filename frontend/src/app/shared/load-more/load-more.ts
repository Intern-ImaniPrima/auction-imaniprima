import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { InfiniteScrollDirective } from '../infinite-scroll.directive';
import { Spinner } from '../spinner/spinner';

// Loads the next page by itself when the end of a list scrolls into view and shows a spinner
// while it does. A button appears only after a failed load, or in browsers without
// IntersectionObserver.
@Component({
  selector: 'app-load-more',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfiniteScrollDirective, Spinner],
  template: `
    @if (loading()) {
      <app-spinner />
    } @else if (failed()) {
      <button type="button" (click)="more.emit()">Coba lagi</button>
    } @else if (!supported) {
      <button type="button" (click)="more.emit()">Muat lagi</button>
    }
    <div
      class="sentinel"
      appInfiniteScroll
      [paused]="loading() || failed()"
      (reached)="more.emit()"
    ></div>
  `,
  styleUrl: './load-more.scss',
})
export class LoadMore {
  readonly loading = input(false);
  readonly failed = input(false);
  readonly more = output<void>();

  readonly supported = InfiniteScrollDirective.supported;
}
