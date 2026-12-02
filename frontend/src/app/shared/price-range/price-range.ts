import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';

import { MoneyPipe } from '../money.pipe';

export interface PriceRangeValue {
  min?: number;
  max?: number;
}

const BINS = 28;

// Price range with the distribution of listing rates drawn behind two handles. Ranges are
// spread on a square-root scale so the many cheap listings and the few expensive ones both get
// room.
@Component({
  selector: 'app-price-range',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe],
  templateUrl: './price-range.html',
  styleUrl: './price-range.scss',
})
export class PriceRange {
  // Rates of the listings the filter applies to.
  readonly prices = input.required<number[]>();
  readonly value = input<PriceRangeValue>({});
  readonly changed = output<PriceRangeValue>();

  readonly low = signal(0);
  readonly high = signal(BINS);

  readonly bounds = computed(() => {
    const prices = this.prices();
    if (prices.length === 0) return { min: 0, max: 0 };
    return { min: Math.min(...prices), max: Math.max(...prices) };
  });
  readonly bars = computed(() => {
    const counts = Array.from({ length: BINS }, () => 0);
    for (const price of this.prices()) counts[this.binOf(price)] += 1;
    const peak = Math.max(1, ...counts);
    return counts.map((count) => Math.max(count ? 8 : 0, Math.round((count / peak) * 100)));
  });
  readonly lowPrice = computed(() => this.priceAt(this.low()));
  readonly highPrice = computed(() => this.priceAt(this.high()));
  readonly minInputText = computed(() => {
    const min = this.value().min;
    return min !== undefined ? String(min) : '';
  });
  readonly maxInputText = computed(() => {
    const max = this.value().max;
    return max !== undefined ? String(max) : '';
  });

  constructor() {
    // Handles follow the applied filter and new price data.
    effect(() => {
      const value = this.value();
      this.bounds();
      untracked(() => {
        this.low.set(value.min !== undefined ? this.positionOf(value.min) : 0);
        this.high.set(value.max !== undefined ? this.positionOf(value.max) : BINS);
      });
    });
  }

  readonly steps = BINS;

  applyManualBound(bound: 'min' | 'max', event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim();
    const current = this.value();
    const parsed = raw === '' ? undefined : Math.max(0, Math.round(Number(raw)));
    if (parsed !== undefined && !Number.isFinite(parsed)) {
      return;
    }

    let min = bound === 'min' ? parsed : current.min;
    let max = bound === 'max' ? parsed : current.max;
    if (min !== undefined && max !== undefined && min > max) {
      if (bound === 'min') max = min;
      else min = max;
    }

    this.changed.emit({
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
    });
  }

  moveLow(event: Event): void {
    this.low.set(Math.min(Number((event.target as HTMLInputElement).value), this.high() - 1));
    (event.target as HTMLInputElement).value = String(this.low());
  }

  moveHigh(event: Event): void {
    this.high.set(Math.max(Number((event.target as HTMLInputElement).value), this.low() + 1));
    (event.target as HTMLInputElement).value = String(this.high());
  }

  commit(): void {
    this.changed.emit({
      min: this.low() > 0 ? this.lowPrice() : undefined,
      max: this.high() < BINS ? this.highPrice() : undefined,
    });
  }

  reset(): void {
    this.low.set(0);
    this.high.set(BINS);
    this.changed.emit({});
  }

  // A press on the track moves the nearer handle there; the handles themselves drag natively.
  pressTrack(event: PointerEvent, track: HTMLElement): void {
    if (event.target !== track) return;
    const box = track.getBoundingClientRect();
    const position = Math.round(((event.clientX - box.left) / box.width) * BINS);
    if (Math.abs(position - this.low()) <= Math.abs(position - this.high())) {
      this.low.set(Math.min(Math.max(0, position), this.high() - 1));
    } else {
      this.high.set(Math.max(Math.min(BINS, position), this.low() + 1));
    }
    this.commit();
  }

  inRange(index: number): boolean {
    return index >= this.low() && index < this.high();
  }

  private priceAt(position: number): number {
    const { min, max } = this.bounds();
    const ratio = position / BINS;
    const value = (Math.sqrt(min) + (Math.sqrt(max) - Math.sqrt(min)) * ratio) ** 2;
    const step = value >= 1_000_000 ? 50_000 : value >= 100_000 ? 10_000 : 1_000;
    return Math.round(value / step) * step;
  }

  private positionOf(price: number): number {
    const { min, max } = this.bounds();
    if (max <= min) return 0;
    const ratio = (Math.sqrt(price) - Math.sqrt(min)) / (Math.sqrt(max) - Math.sqrt(min));
    return Math.min(BINS, Math.max(0, Math.round(ratio * BINS)));
  }

  private binOf(price: number): number {
    const { min, max } = this.bounds();
    if (max <= min) return 0;
    const ratio = (Math.sqrt(price) - Math.sqrt(min)) / (Math.sqrt(max) - Math.sqrt(min));
    return Math.min(BINS - 1, Math.max(0, Math.floor(ratio * BINS)));
  }
}
