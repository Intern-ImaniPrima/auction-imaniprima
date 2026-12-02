import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppIcon } from '../icon/icon';

export interface ShowcaseSlide {
  image: string | null;
  // Category and place, shown on the photo.
  chip: string;
  title: string;
  subtitle: string;
  link: (string | number)[];
}

export interface ShowcaseSide {
  image: string | null;
  title: string;
  subtitle: string;
  action: string;
  // Small text inside the action pill, such as a rate.
  actionDetail?: string;
  link: (string | number)[];
}

// Showcase at the top of a list page: a large photo carousel with its item on a glass bar, and
// one more item beside it with a dark pill action.
@Component({
  selector: 'app-showcase',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AppIcon],
  templateUrl: './showcase.html',
  styleUrl: './showcase.scss',
  host: { '[class.compact]': 'compact()' },
})
export class Showcase {
  readonly slides = input.required<ShowcaseSlide[]>();
  readonly side = input<ShowcaseSide | null>(null);
  /** A short strip for catalogue pages, where the results are the content, not the promotion. */
  readonly compact = input(false);

  readonly index = signal(0);
  readonly current = computed(() => {
    const slides = this.slides();
    return slides[Math.min(this.index(), slides.length - 1)] ?? null;
  });

  step(delta: number): void {
    const count = this.slides().length;
    this.index.update((value) => (value + delta + count) % count);
  }
}
