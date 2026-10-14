import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, input } from '@angular/core';
import {
  LucideCalendarClock,
  LucideClipboardList,
  LucideLockKeyhole,
  LucidePackageCheck,
} from '@lucide/angular';

import { OrderSpecificationSnapshot } from '../../core/models';

@Component({
  selector: 'app-order-specification-snapshot',
  imports: [
    DatePipe,
    DecimalPipe,
    LucideCalendarClock,
    LucideClipboardList,
    LucideLockKeyhole,
    LucidePackageCheck,
  ],
  templateUrl: './order-specification-snapshot.html',
  styleUrl: './order-specification-snapshot.scss',
})
export class OrderSpecificationSnapshotPanel {
  readonly snapshot = input<OrderSpecificationSnapshot | null | undefined>(null);

  formatValue(value: unknown): string {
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

    return String(value).replaceAll('_', ' ');
  }

  private humanizeKey(key: string): string {
    const label = key
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/[_-]+/g, ' ')
      .trim();

    return label ? `${label.charAt(0).toUpperCase()}${label.slice(1)}` : key;
  }
}
