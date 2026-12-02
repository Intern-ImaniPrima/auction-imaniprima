import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ListingTrackingMode } from '../../core/models';

@Component({
  selector: 'app-tracking-choice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  template: `
    <fieldset>
      <legend>Pelacakan untuk Buyer</legend>
      <label
        ><input
          type="radio"
          name="trackingMode"
          [checked]="mode() === 'NONE'"
          (change)="changed.emit('NONE')"
        />
        Tanpa pelacakan</label
      >
      <label
        ><input
          type="radio"
          name="trackingMode"
          [checked]="mode() === 'SIMULATED'"
          [disabled]="!allowed()"
          (change)="changed.emit('SIMULATED')"
        />
        Dengan pelacakan simulasi</label
      >
      @if (!allowed()) {
        <p>Tersedia untuk aset bergerak pada kategori yang mengizinkan pelacakan.</p>
      }
      @if (mode() === 'SIMULATED') {
        <p>Simulasi, bukan GPS. Unit dan rute: <a routerLink="/tracking">Pelacakan armada</a>.</p>
      }
    </fieldset>
  `,
  styles: [
    `
      :host {
        display: block;
        grid-column: 1/-1;
      }
      fieldset {
        margin: 0;
        padding: 16px;
        border: 1px solid var(--ui-border);
        border-radius: 8px;
      }
      legend {
        font-weight: 600;
        font-size: 16px;
        padding: 0 4px;
      }
      label {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 44px;
        font-size: 16px;
      }
      input {
        width: 18px;
        height: 18px;
        accent-color: var(--color-brand);
      }
      p {
        margin: 8px 0 0;
        font-size: 14px;
        line-height: 1.5;
      }
    `,
  ],
})
export class TrackingChoice {
  readonly mode = input<ListingTrackingMode | null>(null);
  readonly allowed = input(false);
  readonly changed = output<ListingTrackingMode>();
}
