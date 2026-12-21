import { DecimalPipe } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  input,
  output,
  viewChild,
} from '@angular/core';
import { AppIcon } from '../icon/icon';
import { BookingRangePipe } from '../booking-range.pipe';
import { serviceDurationLabel } from '../../core/service-pricing';

@Component({
  selector: 'app-payment-review-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, BookingRangePipe, AppIcon],
  template: `
    <dialog #dialog aria-labelledby="payment-review-title" (cancel)="cancel($event)">
      <header>
        <h2 id="payment-review-title">Konfirmasi pembayaran</h2>
        <button
          type="button"
          class="icon-button"
          aria-label="Tutup konfirmasi pembayaran"
          [disabled]="busy()"
          (click)="dismissed.emit()"
        >
          <svg iconClose size="20"></svg>
        </button>
      </header>
      <div class="body">
        <h3>{{ subject() }}</h3>
        <dl>
          <div>
            <dt>Seller</dt>
            <dd>{{ seller() }}</dd>
          </div>
          <div>
            <dt>Jadwal disepakati</dt>
            <dd>{{ startAt() | bookingRange: endAt() }}</dd>
          </div>
          <div>
            <dt>Metode</dt>
            <dd>Wallet</dd>
          </div>
          @if (fixedOffer()) {
            <div>
              <dt>Durasi layanan</dt>
              <dd>{{ serviceDurationLabel(startAt(), endAt()) }}</dd>
            </div>
            <div>
              <dt>Rincian harga</dt>
              <dd>
                1 paket penawaran untuk
                {{ quantity() > 1 ? quantity() + ' unit dan ' : '' }}seluruh jadwal
              </dd>
            </div>
          }
          @if (deposit() > 0) {
            <div>
              <dt>Deposit simulasi</dt>
              <dd>
                {{ currency() }} {{ deposit() | number: '1.0-2' }}, dikembalikan penuh saat selesai
              </dd>
            </div>
          }
          <div class="total">
            <dt>Total pembayaran</dt>
            <dd>{{ currency() }} {{ amount() | number: '1.0-2' }}</dd>
          </div>
        </dl>
        <p>Saldo akan dikurangi sesuai total penawaran yang disepakati.</p>
        @if (error()) {
          <p class="error" role="alert">{{ error() }}</p>
        }
      </div>
      <footer>
        <button type="button" class="secondary" [disabled]="busy()" (click)="dismissed.emit()">
          Batal
        </button>
        <button type="button" [disabled]="busy() || blocked()" (click)="confirmed.emit()">
          <svg iconBankCard size="18"></svg>{{ busy() ? 'Memproses...' : 'Konfirmasi dan bayar' }}
        </button>
      </footer>
    </dialog>
  `,
  styles: `
    dialog {
      box-sizing: border-box;
      width: min(540px, calc(100vw - 24px));
      max-height: calc(100dvh - 32px);
      padding: 0;
      border: 1px solid var(--color-border-strong);
      border-radius: 8px;
      color: var(--color-text);
      background: var(--color-surface);
      overflow: auto;
    }
    dialog::backdrop {
      background: rgb(15 35 35 / 55%);
    }
    header,
    footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 20px;
      background: var(--color-surface-muted);
    }
    header {
      border-bottom: 1px solid var(--color-border);
    }
    h2 {
      margin: 0;
      font-size: 20px;
    }
    h3 {
      margin: 0 0 16px;
      font-size: 18px;
      overflow-wrap: anywhere;
    }
    .body {
      padding: 20px;
    }
    dl {
      margin: 0;
    }
    dl div {
      display: grid;
      grid-template-columns: 120px minmax(0, 1fr);
      gap: 16px;
      padding: 12px 0;
      border-bottom: 1px solid var(--color-border);
    }
    dt {
      color: var(--color-text-secondary);
    }
    dd {
      margin: 0;
      overflow-wrap: anywhere;
      font-weight: 600;
    }
    .total {
      margin-top: 8px;
    }
    p {
      color: var(--color-text-secondary);
      font-size: 14px;
      line-height: 1.6;
    }
    button {
      display: inline-flex;
      justify-content: center;
      align-items: center;
      gap: 8px;
      min-height: 44px;
      padding: 10px 14px;
      border: 1px solid var(--color-brand);
      border-radius: 6px;
      font: inherit;
      font-weight: 600;
      color: var(--color-text-inverse);
      background: var(--color-brand);
      cursor: pointer;
    }
    .secondary,
    .icon-button {
      background: var(--color-surface);
      color: var(--color-brand-text);
    }
    .icon-button {
      width: 44px;
      padding: 0;
      flex-shrink: 0;
    }
    button:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .error {
      color: var(--color-danger-text);
      background: var(--color-page);
      padding: 12px;
    }
    @media (max-width: 380px) {
      header,
      footer,
      .body {
        padding: 14px;
      }
      h2 {
        font-size: 18px;
      }
      dl div {
        grid-template-columns: 1fr;
        gap: 5px;
      }
      footer {
        flex-wrap: wrap;
      }
      footer button {
        flex: 1 1 auto;
      }
    }
  `,
})
export class PaymentReviewDialog implements AfterViewInit {
  readonly serviceDurationLabel = serviceDurationLabel;
  readonly fixedOffer = input(false);
  readonly subject = input.required<string>();
  readonly seller = input.required<string>();
  readonly startAt = input<string | null>(null);
  readonly endAt = input<string | null>(null);
  readonly amount = input.required<number>();
  readonly quantity = input(1);
  /** Already included in amount; shown so the Buyer sees what returns on completion. */
  readonly deposit = input(0);
  readonly currency = input('IDR');
  readonly busy = input(false);
  readonly blocked = input(false);
  readonly error = input<string | null>(null);
  readonly confirmed = output<void>();
  readonly dismissed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  ngAfterViewInit(): void {
    this.dialog().nativeElement.showModal?.();
  }
  cancel(event: Event): void {
    event.preventDefault();
    if (!this.busy()) this.dismissed.emit();
  }
}
