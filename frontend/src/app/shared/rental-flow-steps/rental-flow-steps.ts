import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { AppIcon } from '../icon/icon';

@Component({
  selector: 'app-rental-flow-steps',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppIcon],
  templateUrl: './rental-flow-steps.html',
  styleUrl: './rental-flow-steps.scss',
})
export class RentalFlowSteps {
  readonly current = input.required<1 | 2 | 3>();
  readonly completed = input(false);
  readonly steps = [
    { number: 1, label: 'Detail sewa' },
    { number: 2, label: 'Pembayaran' },
    { number: 3, label: 'Selesai' },
  ] as const;
}
