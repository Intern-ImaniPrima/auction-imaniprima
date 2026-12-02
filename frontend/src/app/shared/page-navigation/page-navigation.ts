import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { AppIcon } from '../icon/icon';
import { ButtonDirective } from '../button/button.directive';

@Component({
  selector: 'app-page-navigation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppIcon, ButtonDirective],
  template: `<nav [attr.aria-label]="label()">
    <button
      appButton="secondary"
      type="button"
      [disabled]="busy() || page() <= 1"
      (click)="changed.emit(-1)"
      aria-label="Halaman sebelumnya"
    >
      <svg iconArrowLeft size="18"></svg>
    </button>
    <span>Halaman {{ page() }} dari {{ pages() }}</span>
    <button
      appButton="secondary"
      type="button"
      [disabled]="busy() || page() >= pages()"
      (click)="changed.emit(1)"
      aria-label="Halaman berikutnya"
    >
      <svg iconArrowRight size="18"></svg>
    </button>
  </nav>`,
  styles: `
    nav {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: var(--space-3);
      padding: var(--space-4);
    }
    span {
      color: var(--color-text-secondary);
      font-size: var(--text-sm);
      text-align: center;
    }
    button {
      flex: 0 0 44px;
      width: 44px;
      height: 44px;
      padding: 0;
    }
  `,
})
export class PageNavigation {
  readonly page = input.required<number>();
  readonly pages = input.required<number>();
  readonly busy = input(false);
  readonly label = input('Halaman hasil');
  readonly changed = output<number>();
}
