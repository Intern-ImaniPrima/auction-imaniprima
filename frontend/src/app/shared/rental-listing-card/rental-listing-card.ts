import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppIcon } from '../icon/icon';

import { attributeOptionLabel } from '../../core/category-attributes';
import { listingImageUrl, listingMediaThumbnailUrl } from '../../core/listing-media';
import { Asset, AssetType, Availability, Category } from '../../core/models';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { MoneyPipe } from '../money.pipe';
import { parseWibDateTime } from '../../core/wib-date-time';
import { availableQuantity } from '../../core/rental-capacity';

const ASSET_TYPE_LABELS: Record<AssetType, string> = {
  DOCUMENT_HANDLING: 'Penanganan Dokumen',
  COURIER_SERVICE: 'Layanan Kurir',
  VEHICLE: 'Kendaraan',
  WAREHOUSE: 'Gudang',
  MANPOWER: 'Tenaga Kerja',
  OTHER: 'Layanan Lain',
};

interface Highlight {
  label: string;
  value: string;
}

// Summary card of a bookable listing, shared by the catalogue, the home page and the map panel:
// photos the buyer can flip through, where and from whom, two specifications, the rate and the
// first open day.
@Component({
  selector: 'app-rental-listing-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, RouterLink, AppIcon],
  templateUrl: './rental-listing-card.html',
  styleUrl: './rental-listing-card.scss',
})
export class RentalListingCard {
  readonly asset = input.required<Asset>();
  readonly price = input.required<number>();
  readonly currency = input<string | undefined>(undefined);
  // Start of the earliest open availability window.
  readonly availableFrom = input.required<string>();
  readonly slots = input<Availability[]>([]);
  readonly booking = input<{ start: string; end: string; quantity: number } | null>(null);
  readonly bookingQuery = computed(() => {
    const value = this.booking();
    if (!value) return null;
    const slot = this.slots().find(
      (slot) =>
        availableQuantity(slot, parseWibDateTime(value.start), parseWibDateTime(value.end)) >=
        value.quantity,
    );
    return slot
      ? { slot: slot.id, start: value.start, end: value.end, quantity: value.quantity }
      : null;
  });
  // Attribute definitions for listings whose values arrive without them.
  readonly categories = input<Category[]>([]);
  // `row` puts one photo beside the text, for narrow panels.
  readonly layout = input<'grid' | 'row'>('grid');
  readonly headingLevel = input(2);

  readonly photoIndex = signal(0);

  readonly photos = computed(() => {
    const asset = this.asset();
    const uploaded = [...(asset.media || [])]
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .map((media) => listingMediaThumbnailUrl(media))
      .filter((url): url is string => Boolean(url));
    if (uploaded.length > 0) return uploaded;
    const single = listingImageUrl(asset);
    return single ? [single] : [];
  });
  readonly categoryLabel = computed(
    () => this.asset().category?.name || ASSET_TYPE_LABELS[this.asset().assetType],
  );
  readonly unitLabel = computed(() => rentalDurationUnitLabel(this.asset().category?.durationUnit));
  readonly verified = computed(() => this.asset().owner?.verificationStatus === 'VERIFIED');
  readonly availabilityLabel = computed(() => availabilityDayLabel(this.availableFrom()));
  readonly capacityState = computed(() => {
    if (!this.slots().length)
      return { status: 'unknown', label: `Tersedia ${this.availabilityLabel()}` };
    const now = Date.now();
    const windows = this.slots().filter(
      (slot) => slot.status === 'AVAILABLE' && Date.parse(slot.endAt) > now,
    );
    const segments = windows
      .flatMap((slot) => slot.capacitySegments || [])
      .filter((segment) => Date.parse(segment.endAt) > now);
    const reserved = segments.some((segment) => segment.reservedQuantity > 0);
    const free = windows.some(
      (slot) =>
        !slot.capacitySegments?.length ||
        slot.capacitySegments.some(
          (segment) => Date.parse(segment.endAt) > now && segment.availableQuantity > 0,
        ),
    );
    if (!free)
      return {
        status: 'full',
        label: reserved ? 'Jadwal penuh dipesan' : 'Unit sementara tidak tersedia',
      };
    return reserved
      ? {
          status: 'partial',
          label:
            (this.asset().totalQuantity ?? 1) > 1
              ? 'Sebagian unit sudah dipesan'
              : 'Sebagian jadwal sudah dipesan',
        }
      : { status: 'open', label: 'Cek jadwal sewa' };
  });

  // The first two category attributes as label and value, or capacity and service area.
  readonly highlights = computed<Highlight[]>(() => {
    const asset = this.asset();
    const definitions = this.categories().flatMap((category) => category.attributes || []);
    const values = (asset.attributeValues || [])
      .map((attributeValue) => {
        const definition =
          attributeValue.categoryAttribute ||
          definitions.find((attribute) => attribute.id === attributeValue.categoryAttributeId);
        const raw = attributeValue.value;
        const labels = definition?.options as
          { labels?: Record<string, unknown> } | null | undefined;
        // A configured option label (for example the Indonesian name of a code) wins over the code.
        const value =
          typeof raw === 'string' && typeof labels?.labels?.[raw] === 'string'
            ? attributeOptionLabel(raw, definition?.options)
            : formatAttributeValue(raw);
        if (!definition || value === '' || definition.attributeType?.code === 'LOCATION') {
          return null;
        }
        // "Kapasitas maksimum (ton)" with 25 reads as "Kapasitas maksimum" with "25 ton", so the
        // label stays on one line and every card's values line up.
        const unit = /^(.*\S)\s*\(([^()]+)\)$/.exec(definition.label);
        if (unit && /^[\d.,]+$/.test(value)) {
          return { label: unit[1], value: `${value} ${unit[2]}`, sortOrder: definition.sortOrder };
        }
        return { label: definition.label, value, sortOrder: definition.sortOrder };
      })
      .filter((item): item is Highlight & { sortOrder: number } => item !== null)
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .slice(0, 2)
      .map(({ label, value }) => ({ label, value }));
    if (values.length > 0) return values;

    const fallback: Highlight[] = [];
    if (asset.capacityValue !== null && asset.capacityValue !== undefined) {
      fallback.push({
        label: 'Kapasitas',
        value: `${asset.capacityValue}${asset.capacityUnit ? ` ${asset.capacityUnit}` : ''}`,
      });
    }
    if (asset.serviceArea) fallback.push({ label: 'Area layanan', value: asset.serviceArea });
    return fallback.slice(0, 2);
  });

  // Follows the photo strip as the buyer swipes or scrolls it.
  onTrackScroll(track: HTMLElement): void {
    this.photoIndex.set(Math.round(track.scrollLeft / Math.max(1, track.clientWidth)));
  }

  showPhoto(track: HTMLElement, step: number, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    const last = this.photos().length - 1;
    const next = Math.min(last, Math.max(0, this.photoIndex() + step));
    this.photoIndex.set(next);
    track.scrollTo({ left: next * track.clientWidth, behavior: 'smooth' });
  }

  onPhotoKey(track: HTMLElement, event: KeyboardEvent): void {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      Home: -this.photos().length,
      End: this.photos().length,
    };
    if (event.key in steps) this.showPhoto(track, steps[event.key], event);
  }
}

function availabilityDayLabel(value: string): string {
  const target = new Date(value);
  const today = new Date();
  const dayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const targetStart = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const dayDifference = Math.round((targetStart - dayStart) / 86_400_000);

  if (dayDifference <= 0) return 'hari ini';
  if (dayDifference === 1) return 'besok';

  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' }).format(target);
}

function formatAttributeValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Tersedia' : 'Tidak tersedia';
  if (Array.isArray(value)) return value.map(String).join(', ');
  if (typeof value === 'object') return '';

  const text = String(value).replaceAll('_', ' ').trim();
  if (text === text.toUpperCase()) {
    return text.toLowerCase().replace(/\b\w/g, (character) => character.toUpperCase());
  }
  return text;
}
