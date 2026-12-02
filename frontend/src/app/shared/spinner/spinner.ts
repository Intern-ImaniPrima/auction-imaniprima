import { ChangeDetectionStrategy, Component, input } from '@angular/core';

// The one loading indicator: a small spinning ring with no visible text. Screen readers hear
// the label.
@Component({
  selector: 'app-spinner',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
  styleUrl: './spinner.scss',
  host: {
    role: 'status',
    '[attr.aria-label]': 'label()',
    '[class.large]': "size() === 'large'",
  },
})
export class Spinner {
  readonly label = input('Memuat');
  readonly size = input<'small' | 'large'>('small');
}
