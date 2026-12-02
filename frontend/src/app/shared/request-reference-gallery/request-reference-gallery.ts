import { ChangeDetectionStrategy, Component, computed, effect, input, signal } from '@angular/core';
import { AppIcon } from '../icon/icon';
import { requestReferenceImages } from '../../core/request-reference-images';

@Component({
  selector: 'app-request-reference-gallery',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppIcon],
  template: `
    @if (images().length) {
      <section aria-label="Foto referensi kebutuhan">
        <h3>Foto referensi kebutuhan</h3>
        <div class="visual">
          @for (image of images(); track image.url; let index = $index) {
            @if (selected() === index) {
              <img
                [src]="image.url"
                [alt]="image.alt"
                loading="lazy"
                (error)="markFailed(image.url)"
              />
            }
          }
          @if (images().length > 1) {
            <button
              class="previous"
              type="button"
              aria-label="Foto sebelumnya"
              title="Foto sebelumnya"
              (click)="move(-1)"
            >
              <svg iconArrowLeftS aria-hidden="true"></svg>
            </button>
            <button
              class="next"
              type="button"
              aria-label="Foto berikutnya"
              title="Foto berikutnya"
              (click)="move(1)"
            >
              <svg iconArrowRightS aria-hidden="true"></svg>
            </button>
            <span class="counter">{{ selected() + 1 }} / {{ images().length }}</span>
          }
        </div>
        @if (images().length > 1) {
          <div class="thumbnails" aria-label="Pilih foto referensi">
            @for (image of images(); track image.url; let index = $index) {
              <button
                type="button"
                [attr.aria-label]="'Tampilkan foto referensi ' + (index + 1)"
                [title]="'Tampilkan foto referensi ' + (index + 1)"
                [attr.aria-pressed]="selected() === index"
                (click)="selected.set(index)"
              >
                <img [src]="image.url" alt="" loading="lazy" />
              </button>
            }
          </div>
        }
        <p>
          Ilustrasi kebutuhan Buyer, bukan foto aset Seller yang sudah dipilih.
          <a href="/images/curated/credits.json" target="_blank" rel="noopener"
            >Sumber dan lisensi foto</a
          >
        </p>
      </section>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    section {
      margin-block: 1.5rem;
    }
    h3 {
      font-size: var(--text-base);
      margin: 0 0 0.75rem;
    }
    .visual {
      position: relative;
      aspect-ratio: 16 / 9;
      max-height: 360px;
      background: var(--color-surface-muted);
      overflow: hidden;
      border: 1px solid var(--color-border-strong);
      border-radius: 6px;
    }
    .visual > img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
    button {
      cursor: pointer;
      border: 1px solid var(--color-border-strong);
      background: var(--color-surface);
      color: var(--color-text);
      border-radius: 4px;
    }
    button:focus-visible {
      outline: var(--focus-outline);
      outline-offset: 3px;
    }
    .visual button {
      position: absolute;
      top: calc(50% - 20px);
      width: 40px;
      height: 40px;
      display: grid;
      place-items: center;
    }
    .previous {
      left: 12px;
    }
    .next {
      right: 12px;
    }
    svg {
      width: 20px;
      height: 20px;
    }
    .counter {
      position: absolute;
      bottom: 12px;
      right: 12px;
      background: #173e42;
      color: #fff;
      padding: 4px 8px;
      border-radius: 4px;
      font-size: var(--text-sm);
    }
    .thumbnails {
      display: flex;
      gap: 8px;
      overflow-x: auto;
      padding: 8px 3px;
    }
    .thumbnails button {
      flex: 0 0 76px;
      height: 56px;
      padding: 2px;
    }
    .thumbnails button[aria-pressed='true'] {
      border: 3px solid var(--color-accent);
    }
    .thumbnails img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    p {
      font-size: var(--text-sm);
      color: var(--color-text-secondary);
      margin: 0.25rem 0 0;
    }
    a {
      color: var(--color-text);
      text-underline-offset: 3px;
    }
  `,
})
export class RequestReferenceGallery {
  readonly metadata = input<Record<string, unknown> | null | undefined>();
  private readonly failed = signal<string[]>([]);
  readonly images = computed(() =>
    requestReferenceImages(this.metadata()).filter((image) => !this.failed().includes(image.url)),
  );
  readonly selected = signal(0);

  constructor() {
    effect(() => {
      const count = this.images().length;
      if (this.selected() >= count) this.selected.set(0);
    });
  }

  move(delta: number): void {
    const count = this.images().length;
    if (count) this.selected.set((this.selected() + delta + count) % count);
  }

  markFailed(url: string): void {
    this.failed.update((images) => [...images, url]);
  }
}
