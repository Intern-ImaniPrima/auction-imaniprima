import {
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  TrackingApiService,
  TrackingCandidatePage,
  TrackingTargetType,
} from '../../core/tracking-api.service';

@Component({
  selector: 'app-order-unit-picker',
  imports: [RouterLink],
  template: `
    <fieldset>
      <legend>Kendaraan untuk pesanan ini</legend>
      <p role="status">{{ selected().length }} / {{ requiredQuantity() }} unit dipilih</p>
      @for (unit of units(); track unit.id) {
        <label>
          <input
            type="checkbox"
            [checked]="selected().includes(unit.id)"
            [disabled]="!unit.selectable"
            (change)="toggle(unit.id, $any($event.target).checked)"
          />
          <span
            >{{ unit.label }}
            @if (unit.reason) {
              <small>{{ unit.reason }}</small>
            }
          </span>
        </label>
      }
      @if (loading()) {
        <p role="status">Memuat unit...</p>
      }
      @if (error()) {
        <p role="alert">{{ error() }}</p>
        <button type="button" (click)="load(retryPage())">Coba lagi</button>
      }
      @if (!loading() && !error() && !units().length) {
        <p>Belum ada unit pelacakan untuk stok pesanan ini.</p>
      }
      @if (!loading() && !error() && page() < totalPages()) {
        <button type="button" (click)="load(page() + 1)">Muat unit lainnya</button>
      }
      <a routerLink="/tracking">Kelola unit pelacakan</a>
    </fieldset>
  `,
  styles: [
    `
      :host {
        display: block;
        margin: 16px 0;
        min-width: 0;
      }
      fieldset {
        border: 1px solid var(--ui-border);
        border-radius: 8px;
        padding: 16px;
        margin: 0;
      }
      legend {
        font-size: 16px;
        font-weight: 600;
      }
      label {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 8px 0;
        min-height: 44px;
        overflow-wrap: anywhere;
      }
      input {
        flex: 0 0 18px;
        width: 18px;
        height: 18px;
        accent-color: var(--color-brand);
      }
      span {
        min-width: 0;
        font-size: 16px;
      }
      small {
        display: block;
        font-size: 14px;
      }
      p,
      a,
      button {
        font-size: 14px;
        line-height: 1.5;
      }
      a {
        display: block;
        margin-top: 12px;
      }
      button {
        min-height: 44px;
      }
    `,
  ],
})
export class OrderUnitPicker {
  readonly targetType = input.required<TrackingTargetType>();
  readonly targetId = input.required<string>();
  readonly requiredQuantity = input.required<number>();
  readonly selectedChange = output<string[] | null>();
  readonly units = signal<TrackingCandidatePage['items']>([]);
  readonly selected = signal<string[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly page = signal(1);
  readonly retryPage = signal(1);
  readonly totalPages = signal(1);
  private readonly api = inject(TrackingApiService);
  private readonly destroyRef = inject(DestroyRef);
  private generation = 0;

  constructor() {
    effect(() => {
      const type = this.targetType(),
        id = this.targetId();
      this.generation++;
      this.units.set([]);
      this.selected.set([]);
      this.page.set(1);
      this.selectedChange.emit(null);
      untracked(() => this.load(1, type, id));
    });
  }

  load(page: number, type = this.targetType(), id = this.targetId()): void {
    const generation = this.generation;
    this.retryPage.set(page);
    this.loading.set(true);
    this.error.set(null);
    this.api
      .candidates(type, id, page)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          if (generation !== this.generation) return;
          this.units.update((units) =>
            page === 1 ? response.items : [...units, ...response.items],
          );
          this.selected.update((ids) => [
            ...new Set([
              ...ids,
              ...response.items.filter((unit) => unit.selected).map((unit) => unit.id),
            ]),
          ]);
          this.page.set(response.meta.page);
          this.totalPages.set(response.meta.totalPages);
          this.loading.set(false);
          this.emitSelection();
        },
        error: () => {
          if (generation !== this.generation) return;
          this.loading.set(false);
          this.error.set('Pilihan kendaraan belum dapat dimuat.');
          this.selectedChange.emit(null);
        },
      });
  }

  toggle(id: string, checked: boolean): void {
    if (!this.units().some((unit) => unit.id === id && unit.selectable)) return;
    this.selected.update((ids) =>
      checked ? [...new Set([...ids, id])] : ids.filter((value) => value !== id),
    );
    this.emitSelection();
  }

  private emitSelection(): void {
    this.selectedChange.emit(
      this.selected().length === this.requiredQuantity() ? this.selected() : null,
    );
  }
}
