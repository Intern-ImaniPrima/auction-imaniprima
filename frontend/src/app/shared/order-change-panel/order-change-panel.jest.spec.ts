import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { Order, OrderChangeRequest } from '../../core/models';
import { OperationsApiService } from '../../core/operations-api.service';
import { OrderChangePanel } from './order-change-panel';

const order = {
  id: 'order',
  orderType: 'REVERSE_AUCTION',
  auctionId: 'auction',
  winningBidId: 'bid',
  buyerId: 'buyer',
  vendorId: 'seller',
  bookingStartAt: '2099-10-20T02:00:00.000Z',
  bookingEndAt: '2099-10-20T06:00:00.000Z',
  amount: 1000000,
  depositAmount: 50000,
  currency: 'IDR',
  status: 'CONFIRMED',
} as unknown as Order;
const pending: OrderChangeRequest = {
  id: 'change',
  orderId: 'order',
  proposedById: 'seller',
  status: 'PENDING',
  previousStartAt: order.bookingStartAt!,
  previousEndAt: order.bookingEndAt!,
  previousAmount: 1000000,
  proposedStartAt: '2099-10-21T02:00:00.000Z',
  proposedEndAt: '2099-10-21T08:00:00.000Z',
  proposedAmount: 1200000,
  amountDifference: 200000,
  createdAt: '2099-10-01T00:00:00.000Z',
};

async function render(current: Order, viewerId: string, items: OrderChangeRequest[] = []) {
  const api = {
    listOrderChanges: jest
      .fn<OperationsApiService['listOrderChanges']>()
      .mockReturnValue(of({ order: current, items })),
    proposeOrderChange: jest.fn<OperationsApiService['proposeOrderChange']>(),
    answerOrderChange: jest.fn<OperationsApiService['answerOrderChange']>(),
  };
  await TestBed.configureTestingModule({
    imports: [OrderChangePanel],
    providers: [{ provide: OperationsApiService, useValue: api }],
  }).compileComponents();
  const fixture = TestBed.createComponent(OrderChangePanel);
  fixture.componentRef.setInput('order', current);
  fixture.componentRef.setInput('viewerId', viewerId);
  fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, api };
}

describe('OrderChangePanel', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('sends the agreed package price only when the proposer changes it', async () => {
    const { component, api } = await render(order, 'buyer');
    api.proposeOrderChange.mockReturnValue(of({ ...pending, proposedById: 'buyer' }));
    component.openForm();
    component.startAt.set('2099-10-21T09:00');
    component.endAt.set('2099-10-21T13:00');
    component.propose();
    expect(api.proposeOrderChange.mock.calls[0][1]).not.toHaveProperty('amount');

    component.openForm();
    component.startAt.set('2099-10-22T09:00');
    component.endAt.set('2099-10-22T15:00');
    component.amount.set(1200000);
    expect(component.difference()).toBe(200000);
    component.propose();
    expect(api.proposeOrderChange.mock.calls[1][1]).toMatchObject({ amount: 1200000 });
  });

  it('lets the other party accept and hands the moved order to the page', async () => {
    const { component, api, fixture } = await render(order, 'buyer', [pending]);
    const moved = { ...order, amount: 1200000, bookingStartAt: pending.proposedStartAt };
    api.answerOrderChange.mockReturnValue(of({ ...pending, status: 'ACCEPTED' }));
    api.listOrderChanges.mockReturnValue(
      of({ order: moved, items: [{ ...pending, status: 'ACCEPTED' }] }),
    );
    const emitted: Order[] = [];
    component.orderChanged.subscribe((value) => emitted.push(value));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Buyer membayar selisih');
    component.answer('accept');
    expect(api.answerOrderChange).toHaveBeenCalledWith('order', 'change', 'accept', undefined);
    expect(emitted).toEqual([moved]);
  });

  it('stays closed for one Seller share of a multi-Seller allocation', async () => {
    const { component, fixture } = await render({ ...order, orderGroupId: 'group' }, 'buyer');
    expect(component.changeable()).toBe(false);
    expect(fixture.nativeElement.textContent).not.toContain('Ajukan jadwal lain');
  });
});
