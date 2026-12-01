import { ButtonDirective } from '../../shared/button/button.directive';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { Observable, Subscription, catchError, map, of } from 'rxjs';
import { MarketApiService, PublicAuction } from '../../core/market-api.service';
import { Category, PageResult } from '../../core/models';
import { SessionService } from '../../core/session.service';
import { BookingRangePipe } from '../../shared/booking-range.pipe';
import { MoneyPipe } from '../../shared/money.pipe';
import { AppIcon } from '../../shared/icon/icon';
import { Spinner } from '../../shared/spinner/spinner';

@Component({
  selector: 'app-public-auctions-page',
  imports: [
    RouterLink,
    FormsModule,
    DatePipe,
    BookingRangePipe,
    MoneyPipe,
    AppIcon,
    Spinner,
    ButtonDirective,
  ],
  templateUrl: './public-auctions-page.html',
  styleUrl: './public-auctions-page.scss',
})
export class PublicAuctionsPage implements OnInit {
  private readonly api = inject(MarketApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  readonly session = inject(SessionService);
  readonly items = signal<PublicAuction[]>([]);
  readonly auction = signal<PublicAuction | null>(null);
  readonly categories = signal<Category[]>([]);
  readonly detailId = signal<string | null>(null);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly loadMoreError = signal<string | null>(null);
  readonly total = signal(0);
  readonly page = signal(1);
  query = '';
  categoryId = '';
  private appliedFilters = { query: '', categoryId: '' };
  private pending?: Subscription;

  constructor() {
    this.destroyRef.onDestroy(() => this.pending?.unsubscribe());
  }

  ngOnInit(): void {
    this.api
      .listCategories(true)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => of(null)),
      )
      .subscribe((result) => this.categories.set(result?.items || []));
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.detailId.set(params.get('id'));
      this.page.set(1);
      this.load();
    });
  }

  search(): void {
    this.page.set(1);
    this.load();
  }
  more(): void {
    if (!this.loading()) {
      this.load(this.page() + 1);
    }
  }

  clearFilters(): void {
    this.query = '';
    this.categoryId = '';
    this.search();
  }

  load(requestedPage = this.page()): void {
    this.pending?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);
    this.loadMoreError.set(null);
    if (requestedPage === 1) this.items.set([]);
    const id = this.detailId();
    if (id) this.auction.set(null);
    const filters =
      requestedPage === 1
        ? { query: this.query.trim(), categoryId: this.categoryId }
        : this.appliedFilters;
    const request: Observable<{
      auction: PublicAuction | null;
      page: PageResult<PublicAuction> | null;
    }> = id
      ? this.api.getPublicAuction(id).pipe(map((auction) => ({ auction, page: null })))
      : this.api
          .listPublicAuctions({
            ...filters,
            page: requestedPage,
          })
          .pipe(map((page) => ({ auction: null, page })));
    this.pending = request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.auction.set(result.auction);
        if (result.page) {
          if (requestedPage === 1) this.appliedFilters = filters;
          this.items.set(
            requestedPage === 1 ? result.page.items : [...this.items(), ...result.page.items],
          );
          this.total.set(result.page.meta.total);
          this.page.set(requestedPage);
        }
        this.loading.set(false);
      },
      error: (error: unknown) => {
        if (!id && requestedPage > 1) {
          this.loadMoreError.set('Belum bisa memuat kebutuhan lainnya. Coba lagi.');
        } else {
          this.error.set(
            id && error instanceof HttpErrorResponse && error.status === 404
              ? 'Kebutuhan tidak tersedia atau penawaran sudah ditutup.'
              : id
                ? 'Detail kebutuhan belum bisa dimuat. Coba lagi.'
                : 'Kebutuhan belum dapat dimuat. Coba lagi.',
          );
        }
        this.loading.set(false);
      },
    });
  }

  offerLink(id: string): string[] {
    return this.session.isActiveSession() ? ['/seller/requests', id, 'bid'] : ['/auth'];
  }
  offerQuery(id: string): Record<string, string> {
    return this.session.isActiveSession() ? {} : { returnUrl: `/seller/requests/${id}/bid` };
  }
}
