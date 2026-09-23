import { Component, input } from '@angular/core';
import { LucideCheck } from '@lucide/angular';

@Component({
  selector: 'app-rental-flow-steps',
  imports: [LucideCheck],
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
