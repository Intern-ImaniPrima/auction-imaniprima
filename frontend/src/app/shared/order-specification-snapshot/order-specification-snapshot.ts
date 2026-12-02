import { DatePipe, DecimalPipe } from '@angular/common';
import { isNoPreference } from '../../core/request-preference';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { AppIcon } from '../icon/icon';

import { OrderSpecificationSnapshot } from '../../core/models';
import { attributeOptionLabel } from '../../core/category-attributes';
import { transactionAddress } from '../../core/region-address';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { serviceDurationLabel } from '../../core/service-pricing';
import { BookingRangePipe } from '../booking-range.pipe';

import { MoneyPipe } from '../money.pipe';

@Component({
  selector: 'app-order-specification-snapshot',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, DatePipe, BookingRangePipe, DecimalPipe, AppIcon],
  templateUrl: './order-specification-snapshot.html',
  styleUrl: './order-specification-snapshot.scss',
})
export class OrderSpecificationSnapshotPanel {
  readonly transactionAddress = transactionAddress;
  readonly durationUnitLabel = rentalDurationUnitLabel;
  readonly snapshot = input<OrderSpecificationSnapshot | null | undefined>(null);
  readonly fixedOffer = input(false);
  readonly embedded = input(false);
  // Receipts show the agreed total once at document level, so they hide the schedule price here.
  readonly showPrice = input(true);
  readonly unmatchedRequestAttributes = computed(() => {
    const current = this.snapshot();
    const offeredIds = new Set(
      current?.offer?.attributes.map((item) => item.categoryAttributeId) || [],
    );
    return (
      current?.request?.attributes.filter((item) => !offeredIds.has(item.categoryAttributeId)) || []
    );
  });
  readonly additionalListingAttributes = computed(() => {
    const current = this.snapshot();
    const offered = new Map(
      current?.offer?.attributes.map((item) => [item.categoryAttributeId, item.offered]) || [],
    );
    return (
      current?.listing?.attributes.filter(
        (item) =>
          !offered.has(item.categoryAttributeId) ||
          JSON.stringify(item.value) !== JSON.stringify(offered.get(item.categoryAttributeId)),
      ) || []
    );
  });
  readonly contractAmount = input<number | null>(null);
  readonly contractCurrency = input('IDR');
  // Units actually bought. A multi-Seller award may take part of an offer; the reservation frozen
  // in the snapshot holds the allocated units, the offer keeps what the Seller proposed. Older
  // snapshots without that fall back to the offer.
  readonly purchasedQuantity = computed(() => {
    const offered = this.snapshot()?.offer?.quantity ?? 1;
    const reserved = this.snapshot()?.availability?.quantity;
    return reserved && reserved < offered ? reserved : offered;
  });
  readonly serviceDurationLabel = serviceDurationLabel;

  formatValue(value: unknown, options?: unknown): string {
    if (isNoPreference(value)) return 'Tidak ada preferensi';
    if (value === null || value === undefined || value === '') {
      return 'Tidak dicantumkan';
    }

    if (typeof value === 'boolean') {
      return value ? 'Ya' : 'Tidak';
    }

    if (typeof value === 'number') {
      return new Intl.NumberFormat('id-ID').format(value);
    }

    if (Array.isArray(value)) {
      return value.map((item) => this.formatValue(item)).join(', ');
    }

    if (typeof value === 'object') {
      return Object.entries(value as Record<string, unknown>)
        .map(([key, item]) => `${this.humanizeKey(key)}: ${this.formatValue(item)}`)
        .join(', ');
    }

    return attributeOptionLabel(String(value), options);
  }

  private humanizeKey(key: string): string {
    const label = key
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .trim();

    return label ? `${label.charAt(0).toUpperCase()}${label.slice(1)}` : key;
  }
}
