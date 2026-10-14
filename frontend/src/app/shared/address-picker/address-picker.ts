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
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { LucideChevronDown, LucideSearch, LucideX } from '@lucide/angular';
import { environment } from '../../../environments/environment';
import { RegionAddress } from '../../core/region-address';

interface Region {
  code: string;
  name: string;
}
const LEVELS = ['provinces', 'regencies', 'districts', 'villages'];

@Component({
  selector: 'app-address-picker',
  imports: [LucideChevronDown, LucideSearch, LucideX],
  templateUrl: './address-picker.html',
  styleUrl: './address-picker.scss',
})
export class AddressPicker {
  private readonly http = inject(HttpClient);
  private readonly destroyRef = inject(DestroyRef);
  readonly initial = input<RegionAddress | null>(null);
  readonly legacyLabel = input('');
  readonly changed = output<RegionAddress | null>();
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
  readonly filtered = computed(() =>
    this.options().filter((item) =>
      item.name.toLocaleLowerCase('id').includes(this.query().trim().toLocaleLowerCase('id')),
    ),
  );

  constructor() {
    effect(() => {
      const address = this.initial();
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
  }

  open(index: number): void {
    if (index > 0 && !this.selected()[index - 1]) return;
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
    this.dialog()?.nativeElement.close();
  }

  search(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }
  updateStreet(event: Event): void {
    this.street.set((event.target as HTMLTextAreaElement).value);
    this.emit();
  }

  private emit(): void {
    const [province, regency, district, village] = this.selected();
    if (!province || !regency || !district || !village || this.street().trim().length < 5) {
      this.changed.emit(null);
      return;
    }
    this.changed.emit({
      provinceCode: province.code,
      regencyCode: regency.code,
      districtCode: district.code,
      villageCode: village.code,
      province: province.name,
      regency: regency.name,
      district: district.name,
      village: village.name,
      street: this.street().trim(),
    });
  }
}
