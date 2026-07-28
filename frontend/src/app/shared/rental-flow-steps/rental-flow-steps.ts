import { Component, input } from '@angular/core';
import { LucideCheck } from '@lucide/angular';

@Component({
  selector: 'app-rental-flow-steps',
  imports: [LucideCheck],
  templateUrl: './rental-flow-steps.html',
  styleUrl: './rental-flow-steps.scss',
})
export class RentalFlowSteps {
  readonly current = input.required<1 | 2 | 3 | 4>();
  readonly steps = [
    { number: 1, label: 'Pilih listing' },
    { number: 2, label: 'Pilih jadwal' },
    { number: 3, label: 'Pembayaran' },
    { number: 4, label: 'Dikonfirmasi' },
  ] as const;
}
