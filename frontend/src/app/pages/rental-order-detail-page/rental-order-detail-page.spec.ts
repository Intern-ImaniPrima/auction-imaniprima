import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';

import { Notification, RentalOrder, User } from '../../core/models';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { OperationsApiService } from '../../core/operations-api.service';
import { RentalApiService } from '../../core/rental-api.service';
import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';
import { RentalOrderDetailPage } from './rental-order-detail-page';

const BUYER: User = {
  id: 'buyer-1',
  name: 'Buyer Satu',
  email: 'buyer@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['BUYER'],
};

const SELLER: User = {
  id: 'seller-1',
  name: 'Seller Satu',
  email: 'seller@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['VENDOR'],
};

const ADMIN: User = {
  id: 'admin-1',
  name: 'Admin Operasional',
  email: 'admin@example.test',
  verificationStatus: 'VERIFIED',
  status: 'ACTIVE',
  roles: ['ADMIN'],
};

const CONFIRMED_RENTAL: RentalOrder = {
  id: 'rental-1',
  buyerId: BUYER.id,
  vendorId: SELLER.id,
  assetId: 'asset-1',
  availabilityId: 'availability-1',
  bookingStartAt: '2026-07-26T02:00:00.000Z',
  bookingEndAt: '2026-07-26T10:00:00.000Z',
  priceAmount: 650000,
  currency: 'IDR',
  status: 'CONFIRMED',
  notes: 'Siapkan ruangan 30 menit sebelum acara.',
  confirmedAt: '2026-07-21T09:00:00.000Z',
  createdAt: '2026-07-21T08:30:00.000Z',
  buyer: BUYER,
  vendor: SELLER,
  asset: {
    id: 'asset-1',
    ownerId: SELLER.id,
    name: 'Ruang Rapat Nusantara',
    assetType: 'OTHER',
    status: 'ACTIVE',
    baseLocation: 'Jakarta Selatan',
  },
  availability: {
    id: 'availability-1',
    assetId: 'asset-1',
    status: 'RESERVED',
    startAt: '2026-07-26T02:00:00.000Z',
    endAt: '2026-07-26T10:00:00.000Z',
    priceAmount: 650000,
    currency: 'IDR',
  },
};

async function render(user: User, rental: RentalOrder) {
  const rentalApi = jasmine.createSpyObj<RentalApiService>('RentalApiService', ['getRental']);
  const operationsApi = jasmine.createSpyObj<OperationsApiService>('OperationsApiService', [
    'cancelRental',
    'completeRental',
  ]);
  rentalApi.getRental.and.returnValue(of(rental));
  operationsApi.completeRental.and.returnValue(
    of({
      ...rental,
      status: 'COMPLETED',
      completedAt: '2026-07-26T10:15:00.000Z',
    }),
  );
  operationsApi.cancelRental.and.returnValue(
    of({
      ...rental,
      status: 'CANCELLED',
      cancelledAt: '2026-07-21T08:45:00.000Z',
    }),
  );

  const session = {
    user: signal(user),
    mode: signal<'api'>('api'),
  };
  const realtime = {
    connected: signal(true),
    latestNotification: signal<Notification | null>(null),
  };

  await TestBed.configureTestingModule({
    imports: [RentalOrderDetailPage],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { paramMap: { get: () => rental.id } } },
      },
      { provide: RentalApiService, useValue: rentalApi },
      { provide: NotificationRealtimeService, useValue: realtime },
      { provide: OperationsApiService, useValue: operationsApi },
      { provide: SessionService, useValue: session },
      { provide: WorkspaceStoreService, useValue: {} },
    ],
  }).compileComponents();

  const fixture = TestBed.createComponent(RentalOrderDetailPage);
  fixture.detectChanges();
  return { fixture, operationsApi, realtime, rentalApi };
}

describe('RentalOrderDetailPage', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lets the seller review and complete a confirmed rental', async () => {
    const { fixture, operationsApi } = await render(SELLER, CONFIRMED_RENTAL);
    const component = fixture.componentInstance;

    expect(component.canComplete()).toBeTrue();
    expect(component.stepState('FULFILLMENT')).toBe('active');
    expect(fixture.nativeElement.textContent).toContain('Detail pemenuhan sewa');
    expect(fixture.nativeElement.textContent).toContain('Pesanan siap diselesaikan');
    expect(fixture.nativeElement.querySelector('.receipt-action').getAttribute('href')).toBe(
      '/orders/rentals/rental-1/receipt',
    );

    component.requestAction('COMPLETE');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Tandai pesanan selesai?');

    component.confirmAction({
      action: 'COMPLETE',
      completionNote: 'Ruangan telah dikembalikan dengan kondisi baik.',
    });
    fixture.detectChanges();

    expect(operationsApi.completeRental).toHaveBeenCalledOnceWith(
      CONFIRMED_RENTAL.id,
      'Ruangan telah dikembalikan dengan kondisi baik.',
    );
    expect(component.rental()?.status).toBe('COMPLETED');
    expect(component.notice()).toBe('Pemenuhan sewa berhasil ditandai selesai.');
  });

  it('shows payment continuation without seller completion controls for the buyer', async () => {
    const pendingRental: RentalOrder = {
      ...CONFIRMED_RENTAL,
      status: 'PENDING_PAYMENT',
      confirmedAt: null,
    };
    const { fixture } = await render(BUYER, pendingRental);
    const component = fixture.componentInstance;

    expect(component.canComplete()).toBeFalse();
    expect(component.stepState('PAID')).toBe('active');
    expect(fixture.nativeElement.textContent).toContain('Selesaikan pembayaran');
    expect(fixture.nativeElement.querySelector('.primary-action').getAttribute('href')).toBe(
      '/checkout/rentals/rental-1',
    );
  });

  it('renders the confirmed buyer journey with a clear status and transaction summary', async () => {
    const rentalWithImage: RentalOrder = {
      ...CONFIRMED_RENTAL,
      asset: {
        ...CONFIRMED_RENTAL.asset!,
        metadata: { imageUrl: 'https://example.test/meeting-room.jpg' },
      },
    };
    const { fixture } = await render(BUYER, rentalWithImage);
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('.order-header h1')?.textContent?.trim()).toBe('Status pesanan');
    expect(element.querySelector('.status-banner')?.getAttribute('data-status')).toBe('CONFIRMED');
    expect(element.querySelector('.status-banner')?.textContent).toContain(
      'Booking telah dikonfirmasi',
    );
    expect(element.querySelector('.listing-visual img')?.getAttribute('src')).toBe(
      'https://example.test/meeting-room.jpg',
    );
    expect(element.querySelector('.action-panel')?.textContent).toContain('Layanan terjadwal');
    expect(element.querySelector('.receipt-action')).toBeTruthy();
  });

  it('shows completed status and orders the newest timeline event first', async () => {
    const completedRental: RentalOrder = {
      ...CONFIRMED_RENTAL,
      status: 'COMPLETED',
      completedAt: '2026-07-26T10:15:00.000Z',
    };
    const { fixture } = await render(BUYER, completedRental);
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('.status-banner')?.getAttribute('data-status')).toBe('COMPLETED');
    expect(element.querySelector('.status-banner')?.textContent).toContain(
      'Pesanan sewa telah selesai',
    );
    expect(element.querySelector('.timeline-list li:first-child strong')?.textContent?.trim()).toBe(
      'Pemenuhan selesai',
    );
    expect(element.querySelectorAll('.order-flow li.complete').length).toBe(4);
  });

  it('shows both parties and completion controls for an admin', async () => {
    const futureRental: RentalOrder = {
      ...CONFIRMED_RENTAL,
      bookingEndAt: '2099-07-26T10:00:00.000Z',
    };
    const { fixture, operationsApi } = await render(ADMIN, futureRental);
    const component = fixture.componentInstance;

    expect(component.isAdmin()).toBeTrue();
    expect(component.canComplete()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Pengawasan pesanan sewa');
    expect(fixture.nativeElement.textContent).toContain(BUYER.name);
    expect(fixture.nativeElement.textContent).toContain(SELLER.name);
    expect(fixture.nativeElement.querySelector('.back-link').getAttribute('href')).toBe(
      '/admin?section=orders',
    );

    component.requestAction('COMPLETE');
    component.confirmAction({
      action: 'COMPLETE',
      completionNote: 'Pemenuhan telah diperiksa oleh Admin.',
    });
    fixture.detectChanges();

    expect(operationsApi.completeRental).toHaveBeenCalledOnceWith(
      CONFIRMED_RENTAL.id,
      'Pemenuhan telah diperiksa oleh Admin.',
    );
    expect(component.rental()?.status).toBe('COMPLETED');
  });

  it('keeps seller completion visible but locked until the booking ends', async () => {
    const futureRental: RentalOrder = {
      ...CONFIRMED_RENTAL,
      bookingEndAt: '2099-07-26T10:00:00.000Z',
    };
    const { fixture, operationsApi } = await render(SELLER, futureRental);
    const component = fixture.componentInstance;
    const completeButton = fixture.nativeElement.querySelector('.complete-action');

    expect(component.canComplete()).toBeFalse();
    expect(component.completionReadiness().blockReason).toBe('SCHEDULE');
    expect(completeButton).not.toBeNull();
    expect(completeButton.disabled).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Layanan masih terjadwal');
    expect(fixture.nativeElement.textContent).toContain('Dapat diselesaikan setelah');

    component.requestAction('COMPLETE');
    expect(component.confirmation()).toBeNull();
    expect(operationsApi.completeRental).not.toHaveBeenCalled();
  });

  it('requires and forwards a cancellation reason for an admin', async () => {
    const pendingRental: RentalOrder = {
      ...CONFIRMED_RENTAL,
      status: 'PENDING_PAYMENT',
      confirmedAt: null,
    };
    const { fixture, operationsApi } = await render(ADMIN, pendingRental);
    const component = fixture.componentInstance;

    component.requestAction('CANCEL');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Alasan pembatalan');
    component.confirmAction({
      action: 'CANCEL',
      reason: 'Jadwal penyedia perlu diverifikasi ulang.',
    });
    fixture.detectChanges();

    expect(operationsApi.cancelRental).toHaveBeenCalledOnceWith(
      pendingRental.id,
      'Jadwal penyedia perlu diverifikasi ulang.',
    );
    expect(component.rental()?.status).toBe('CANCELLED');
  });

  it('refreshes the rental and timeline after a matching realtime notification', async () => {
    const { fixture, realtime, rentalApi } = await render(BUYER, CONFIRMED_RENTAL);
    const completedRental: RentalOrder = {
      ...CONFIRMED_RENTAL,
      status: 'COMPLETED',
      completedAt: '2026-07-26T10:15:00.000Z',
    };
    rentalApi.getRental.and.returnValue(of(completedRental));

    realtime.latestNotification.set({
      id: 'notification-rental-completed',
      userId: BUYER.id,
      type: 'RENTAL_COMPLETED',
      title: 'Direct rental selesai',
      message: 'Seller menyelesaikan layanan.',
      referenceType: 'RENTAL_ORDER',
      referenceId: CONFIRMED_RENTAL.id,
      readAt: null,
      createdAt: '2026-07-26T10:15:00.000Z',
    });
    fixture.detectChanges();

    expect(rentalApi.getRental).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.rental()?.status).toBe('COMPLETED');
    expect(fixture.componentInstance.notice()).toBe(
      'Layanan sewa selesai. Timeline diperbarui secara realtime.',
    );
  });

  it('offers a retry when the order detail API is temporarily unavailable', async () => {
    const { fixture, rentalApi } = await render(BUYER, CONFIRMED_RENTAL);
    const component = fixture.componentInstance;
    rentalApi.getRental.and.returnValue(
      throwError(() => ({ error: { message: 'Detail pesanan sedang tidak tersedia.' } })),
    );

    component.retryLoad();
    fixture.detectChanges();

    expect(component.loadFailed()).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Detail pesanan belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('Pesanan sewa tidak ditemukan');

    rentalApi.getRental.and.returnValue(of(CONFIRMED_RENTAL));
    fixture.nativeElement.querySelector('.load-failure button').click();
    fixture.detectChanges();

    expect(component.loadFailed()).toBeFalse();
    expect(fixture.nativeElement.textContent).toContain('Status pesanan');
  });
});
