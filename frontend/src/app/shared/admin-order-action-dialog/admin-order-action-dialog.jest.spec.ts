import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { AdminOrderActionDialog } from './admin-order-action-dialog';

describe('AdminOrderActionDialog', () => {
  let fixture: ComponentFixture<AdminOrderActionDialog>;
  let component: AdminOrderActionDialog;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AdminOrderActionDialog],
    }).compileComponents();

    fixture = TestBed.createComponent(AdminOrderActionDialog);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('action', 'CANCEL');
    fixture.componentRef.setInput('subject', 'Pesanan ORD-001');
    fixture.detectChanges();
  });

  it('requires a valid reason for an admin cancellation', () => {
    const confirmed = jest.fn().mockName('confirmed');
    component.confirmed.subscribe(confirmed);

    component.confirm();
    fixture.detectChanges();

    expect(confirmed).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Alasan pembatalan wajib diisi.');
  });

  it('emits a trimmed cancellation reason', () => {
    const confirmed = jest.fn().mockName('confirmed');
    component.confirmed.subscribe(confirmed);
    component.note.set('  Jadwal layanan tidak lagi tersedia.  ');

    component.confirm();

    expect(confirmed).toHaveBeenCalledWith({
      action: 'CANCEL',
      reason: 'Jadwal layanan tidak lagi tersedia.',
    });
  });

  it('allows cancellation without a reason when it is optional', () => {
    const confirmed = jest.fn().mockName('confirmed');
    component.confirmed.subscribe(confirmed);
    fixture.componentRef.setInput('reasonRequired', false);

    component.confirm();

    expect(confirmed).toHaveBeenCalledWith({ action: 'CANCEL' });
  });

  it('requires a completion note', () => {
    const confirmed = jest.fn().mockName('confirmed');
    component.confirmed.subscribe(confirmed);
    fixture.componentRef.setInput('action', 'COMPLETE');

    component.confirm();
    fixture.detectChanges();

    expect(confirmed).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Catatan pemenuhan wajib diisi.');
  });

  it('emits a trimmed completion note', () => {
    const confirmed = jest.fn().mockName('confirmed');
    component.confirmed.subscribe(confirmed);
    fixture.componentRef.setInput('action', 'COMPLETE');
    component.note.set('  Layanan telah dipenuhi sesuai jadwal.  ');

    component.confirm();

    expect(confirmed).toHaveBeenCalledWith({
      action: 'COMPLETE',
      completionNote: 'Layanan telah dipenuhi sesuai jadwal.',
    });
  });
});
