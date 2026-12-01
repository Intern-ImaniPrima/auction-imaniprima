import {
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { AppIcon } from '../icon/icon';
import { environment } from '../../../environments/environment';
import { RegionAddress } from '../../core/region-address';
import { Spinner } from '../spinner/spinner';
import { MapServices, PlaceResult } from '../../core/map-services';
import { PlaceSearch } from '../place-search/place-search';

interface Region {
  code: string;
  name: string;
}
const LEVELS = ['provinces', 'regencies', 'districts', 'villages'];

@Component({
  selector: 'app-address-picker',
  host: { role: 'group', '[attr.aria-label]': 'label()' },
  imports: [Spinner, AppIcon, PlaceSearch],
  templateUrl: './address-picker.html',
  styleUrl: './address-picker.scss',
})
export class AddressPicker {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  private readonly maps = inject(MapServices);
  readonly label = input('Alamat');
  readonly initial = input<RegionAddress | null>(null);
  readonly suggestion = input<Partial<RegionAddress> | null>(null);
  readonly legacyLabel = input('');
  readonly changed = output<RegionAddress | null>();
  readonly placeSelected = output<PlaceResult>();
  readonly resolvingAddress = signal(false);
  readonly addressNotice = signal<string | null>(null);
  readonly labels = ['Provinsi', 'Kabupaten / Kota', 'Kecamatan', 'Kelurahan / Desa'];
  readonly selected = signal<Array<Region | null>>([null, null, null, null]);
  readonly street = signal('');
  readonly stage = signal(0);
  readonly query = signal('');
  readonly options = signal<Region[]>([]);
  readonly loading = signal(false);
  readonly failed = signal(false);
  readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('regionDialog');
  readonly searchInput = viewChild<ElementRef<HTMLInputElement>>('regionSearch');
  private sequence = 0;
  private addressSequence = 0;
  private lastEmitted: RegionAddress | null | undefined;
  readonly filtered = computed(() =>
    this.options().filter((item) =>
      item.name.toLocaleLowerCase('id').includes(this.query().trim().toLocaleLowerCase('id')),
    ),
  );

  constructor() {
    effect(() => {
      const address = this.initial();
      if (address === this.lastEmitted) return;
      this.addressSequence++;
      this.resolvingAddress.set(false);
      this.selected.set(
        address
          ? [
              { code: address.provinceCode, name: address.province || address.provinceCode },
              { code: address.regencyCode, name: address.regency || address.regencyCode },
              { code: address.districtCode, name: address.district || address.districtCode },
              { code: address.villageCode, name: address.village || address.villageCode },
            ]
          : [null, null, null, null],
      );
      this.street.set(address?.street || '');
    });
    effect(() => {
      const address = this.suggestion();
      if (!address) return;
      this.addressSequence++;
      this.resolvingAddress.set(false);
      untracked(() => this.applySuggestion(address));
    });
    this.destroyRef.onDestroy(() => this.addressSequence++);
  }

  async choosePlace(place: PlaceResult): Promise<void> {
    const sequence = ++this.addressSequence;
    this.placeSelected.emit(place);
    this.resolvingAddress.set(true);
    this.addressNotice.set(null);
    try {
      const config = await this.maps.load();
      if (sequence !== this.addressSequence) return;
      if (!config.searchEnabled) throw new Error('Geocoding unavailable');
      const result = await this.maps.reverse(place.point);
      if (sequence !== this.addressSequence) return;
      if (result.address) {
        this.applySuggestion(result.address);
        this.addressNotice.set(
          result.address.villageCode &&
            result.address.street &&
            result.address.street.trim().length >= 5
            ? 'Alamat dari peta terisi. Periksa nomor bangunan, RT/RW, dan patokan.'
            : result.address.villageCode
              ? 'Wilayah dari peta terisi. Lengkapi nama jalan, nomor bangunan, dan patokan.'
              : 'Sebagian wilayah belum ditemukan. Lengkapi pilihan wilayah dan alamat.',
        );
      } else {
        this.addressNotice.set(
          'Wilayah titik ini belum ditemukan. Pilih wilayah dan isi alamat manual.',
        );
      }
    } catch {
      if (sequence === this.addressSequence)
        this.addressNotice.set(
          'Alamat peta belum dapat dibaca. Coba lagi atau isi wilayah dan alamat manual.',
        );
    } finally {
      if (sequence === this.addressSequence) this.resolvingAddress.set(false);
    }
  }

  private applySuggestion(address: Partial<RegionAddress>): void {
    this.sequence++;
    this.loading.set(false);
    this.failed.set(false);
    const selected: Array<Region | null> = [];
    for (const field of ['province', 'regency', 'district', 'village']) {
      const code = address[`${field}Code` as keyof RegionAddress];
      const name = address[field as keyof RegionAddress];
      selected.push(
        code && name && (selected.length === 0 || selected.at(-1)) ? { code, name } : null,
      );
    }
    this.selected.set(selected);
    this.street.set(address.street || '');
    this.close();
    this.emit();
  }

  open(index: number): void {
    if (index > 0 && !this.selected()[index - 1]) return;
    this.addressSequence++;
    this.resolvingAddress.set(false);
    this.stage.set(index);
    this.dialog()?.nativeElement.showModal();
    this.load();
  }

  load(): void {
    const sequence = ++this.sequence;
    const index = this.stage();
    const parent = index ? this.selected()[index - 1]?.code : '';
    this.loading.set(true);
    this.failed.set(false);
    this.query.set('');
    this.options.set([]);
    this.http
      .get<{ data: Region[] }>(
        `${environment.apiBaseUrl}/meta/regions/${LEVELS[index]}${parent ? '?parent=' + encodeURIComponent(parent) : ''}`,
      )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          if (sequence !== this.sequence) return;
          this.options.set(response.data);
          this.loading.set(false);
          if (this.dialog()?.nativeElement.open) this.searchInput()?.nativeElement.focus();
        },
        error: () => {
          if (sequence !== this.sequence) return;
          this.failed.set(true);
          this.loading.set(false);
        },
      });
  }

  choose(region: Region): void {
    this.addressSequence++;
    this.resolvingAddress.set(false);
    this.addressNotice.set(null);
    const index = this.stage();
    this.selected.update((items) =>
      items.map((item, position) => (position < index ? item : position === index ? region : null)),
    );
    this.emit();
    if (index < 3) {
      this.stage.set(index + 1);
      this.load();
    } else this.close();
  }

  close(): void {
    const dialog = this.dialog()?.nativeElement;
    if (dialog?.open) dialog.close();
  }

  search(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }
  updateStreet(event: Event): void {
    this.addressSequence++;
    this.resolvingAddress.set(false);
    this.street.set((event.target as HTMLTextAreaElement).value);
    this.emit();
  }

  private emit(): void {
    const [province, regency, district, village] = this.selected();
    if (!province || !regency || !district || !village || this.street().trim().length < 5) {
      this.lastEmitted = null;
      this.changed.emit(null);
      return;
    }
    const address: RegionAddress = {
      provinceCode: province.code,
      regencyCode: regency.code,
      districtCode: district.code,
      villageCode: village.code,
      province: province.name,
      regency: regency.name,
      district: district.name,
      village: village.name,
      street: this.street().trim(),
    };
    this.lastEmitted = address;
    this.changed.emit(address);
  }
}
