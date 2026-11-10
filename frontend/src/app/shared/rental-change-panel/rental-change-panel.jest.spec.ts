import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { Observable, Subject, of, throwError } from 'rxjs';

import { RentalChangeRequest, RentalOrder } from '../../core/models';
import { RentalApiService, RentalChangeList } from '../../core/rental-api.service';
import { RentalChangePanel } from './rental-change-panel';

const DAY = 86_400_000;
const start = new Date(Date.now() + 5 * DAY);

const RENTAL: RentalOrder = {
  id: 'rental-1',
  buyerId: 'buyer-1',
  vendorId: 'seller-1',
  assetId: 'asset-1',
  availabilityId: 'slot-1',
  bookingStartAt: start.toISOString(),
  bookingEndAt: new Date(start.getTime() + 2 * DAY).toISOString(),
  unitPriceAmount: 500000,
  durationUnit: 'day',
  billableUnits: 2,
  quantity: 1,
  priceAmount: 1000000,
  currency: 'IDR',
  status: 'CONFIRMED',
  createdAt: '2026-10-30T00:00:00.000Z',
};

function request(overrides: Partial<RentalChangeRequest> = {}): RentalChangeRequest {
  return {
    id: 'change-1',
    rentalOrderId: RENTAL.id,
    proposedById: 'buyer-1',
    status: 'PENDING',
    previousStartAt: RENTAL.bookingStartAt!,
    previousEndAt: RENTAL.bookingEndAt!,
    previousPriceAmount: 1000000,
    proposedStartAt: new Date(start.getTime() + DAY).toISOString(),
    proposedEndAt: new Date(start.getTime() + 4 * DAY).toISOString(),
    proposedPriceAmount: 1500000,
    priceDifference: 500000,
    billableUnits: 3,
    note: 'Acara mundur sehari.',
    createdAt: '2026-10-31T00:00:00.000Z',
    ...overrides,
  };
}

describe('RentalChangePanel', () => {
  let listChanges: jest.Mock<(id: string) => Observable<RentalChangeList>>;
  let proposeChange: jest.Mock<(id: string, payload: unknown) => Observable<RentalChangeRequest>>;
  let answerChange: jest.Mock<
    (
      id: string,
      requestId: string,
      action: string,
      note?: string,
    ) => Observable<RentalChangeRequest>
  >;

  beforeEach(() => {
    listChanges = jest.fn<(id: string) => Observable<RentalChangeList>>();
    proposeChange = jest.fn<(id: string, payload: unknown) => Observable<RentalChangeRequest>>();
    answerChange =
      jest.fn<
        (
          id: string,
          requestId: string,
          action: string,
          note?: string,
        ) => Observable<RentalChangeRequest>
      >();
    TestBed.configureTestingModule({
      imports: [RentalChangePanel],
      providers: [
        { provide: RentalApiService, useValue: { listChanges, proposeChange, answerChange } },
      ],
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function render(viewerId: string, items: RentalChangeRequest[], rental = RENTAL) {
    listChanges.mockReturnValue(of({ rental, items }));
    const fixture = TestBed.createComponent(RentalChangePanel);
    fixture.componentRef.setInput('rental', rental);
    fixture.componentRef.setInput('viewerId', viewerId);
    fixture.detectChanges();
    return fixture;
  }

  const text = (fixture: { nativeElement: HTMLElement }) =>
    fixture.nativeElement.textContent?.replace(/\s+/g, ' ') ?? '';

  it('lets the Seller accept a Buyer proposal and reports the new order to the page', () => {
    const fixture = render('seller-1', [request()]);
    expect(text(fixture)).toContain('Buyer mengajukan jadwal baru');
    expect(text(fixture)).toContain('Buyer membayar selisih Rp500.000 dari wallet');
    expect(text(fixture)).toContain('Acara mundur sehari.');

    const moved = { ...RENTAL, priceAmount: 1500000 };
    answerChange.mockReturnValue(of(request({ status: 'ACCEPTED' })));
    listChanges.mockReturnValue(of({ rental: moved, items: [request({ status: 'ACCEPTED' })] }));
    const emitted: RentalOrder[] = [];
    fixture.componentInstance.rentalChanged.subscribe((value) => emitted.push(value));
    const accept = [...fixture.nativeElement.querySelectorAll('button')].find((button) =>
      (button as HTMLButtonElement).textContent?.includes('Terima jadwal baru'),
    ) as HTMLButtonElement;
    accept.click();
    fixture.detectChanges();

    expect(answerChange).toHaveBeenCalledWith('rental-1', 'change-1', 'accept', undefined);
    expect(emitted).toEqual([moved]);
    expect(text(fixture)).toContain('Jadwal baru berlaku');
    expect(text(fixture)).toContain('Diterima');
  });

  it('only offers withdrawal to the proposer of a pending change', () => {
    const fixture = render('buyer-1', [request()]);
    expect(text(fixture)).toContain('Anda mengajukan jadwal baru');
    expect(text(fixture)).toContain('Tarik pengajuan');
    expect(text(fixture)).not.toContain('Terima jadwal baru');
  });

  it('shows a refund when the proposal is cheaper', () => {
    const fixture = render('buyer-1', [
      request({ proposedById: 'seller-1', proposedPriceAmount: 500000, priceDifference: -500000 }),
    ]);
    expect(text(fixture)).toContain('selisih Rp500.000 dikembalikan ke wallet Buyer');
  });

  it('estimates the new total with the frozen rate and keeps the server message on refusal', () => {
    const fixture = render('buyer-1', []);
    const panel = fixture.componentInstance;
    panel.openForm();
    // Three days instead of two at the same daily rate.
    const end = new Date(Date.parse(RENTAL.bookingEndAt!) + DAY);
    panel.endAt.set(new Date(end.getTime() + 7 * 3_600_000).toISOString().slice(0, 16));
    fixture.detectChanges();
    expect(panel.estimate()).toEqual({ units: 3, total: 1500000, difference: 500000 });
    expect(text(fixture)).toContain('Selisih Rp500.000 dibayar Buyer dari wallet');

    proposeChange.mockReturnValue(
      throwError(() => ({ error: { message: 'Jadwal yang diajukan sudah dipesan orang lain.' } })),
    );
    panel.propose();
    fixture.detectChanges();
    expect(text(fixture)).toContain('Jadwal yang diajukan sudah dipesan orang lain.');
    expect(panel.formOpen()).toBe(true);
  });

  it('stays hidden for a rental that has started and has no change history', () => {
    const started = {
      ...RENTAL,
      bookingStartAt: new Date(Date.now() - DAY).toISOString(),
    };
    const fixture = render('buyer-1', [], started);
    expect(fixture.nativeElement.querySelector('section')).toBeNull();
  });

  it('reloads proposals after a realtime refresh of the same rental', () => {
    const fixture = render('seller-1', []);
    listChanges.mockReturnValue(of({ rental: RENTAL, items: [request()] }));
    fixture.componentRef.setInput('rental', { ...RENTAL });
    fixture.detectChanges();
    expect(listChanges).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.pending()?.id).toBe('change-1');
  });

  it('cancels stale reads when another order is displayed', () => {
    const fixture = render('seller-1', []);
    const stale = new Subject<RentalChangeList>();
    listChanges.mockReturnValueOnce(stale);
    fixture.componentInstance.retry();
    expect(stale.observed).toBe(true);
    const other = { ...RENTAL, id: 'rental-2' };
    listChanges.mockReturnValue(of({ rental: other, items: [] }));
    fixture.componentRef.setInput('rental', other);
    fixture.detectChanges();
    expect(stale.observed).toBe(false);
    stale.next({ rental: RENTAL, items: [request()] });
    expect(fixture.componentInstance.items()).toEqual([]);
    fixture.destroy();
  });

  it('clears the waiting notice after the other party answers live', () => {
    const fixture = render('buyer-1', [request()]);
    fixture.componentInstance.notice.set('Pengajuan terkirim. Pesanan tetap pada jadwal sekarang.');
    listChanges.mockReturnValue(of({ rental: RENTAL, items: [request({ status: 'ACCEPTED' })] }));
    fixture.componentRef.setInput('rental', { ...RENTAL });
    fixture.detectChanges();
    expect(fixture.componentInstance.notice()).toBeNull();
    expect(text(fixture)).toContain('Diterima');
  });

  it('ignores a mutation response that arrives after switching orders', () => {
    const fixture = render('seller-1', [request()]);
    const stale = new Subject<RentalChangeRequest>();
    answerChange.mockReturnValue(stale);
    fixture.componentInstance.answer('accept');
    const other = { ...RENTAL, id: 'rental-2' };
    listChanges.mockReturnValue(of({ rental: other, items: [] }));
    fixture.componentRef.setInput('rental', other);
    fixture.detectChanges();
    stale.next(request({ status: 'ACCEPTED' }));
    expect(fixture.componentInstance.notice()).toBeNull();
    expect(fixture.componentInstance.items()).toEqual([]);
  });
});
