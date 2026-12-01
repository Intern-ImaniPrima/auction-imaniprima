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
    expect(fixture.nativeElement.textContent).toContain('Catatan pelaksanaan wajib diisi.');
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

  it('presents a blocked completion as information without a note or submit action', () => {
    const confirmed = jest.fn();
    const dismissed = jest.fn();
    component.confirmed.subscribe(confirmed);
    component.dismissed.subscribe(dismissed);
    fixture.componentRef.setInput('action', 'COMPLETE');
    fixture.componentRef.setInput('completionBlock', {
      message: 'Jadwal layanan belum dimulai.',
      allowedAt: new Date('2099-11-16T02:00:00Z'),
    });
    component.note.set('Catatan valid tidak boleh melewati batas jadwal.');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Pesanan belum dapat diselesaikan');
    expect(fixture.nativeElement.textContent).toContain('09.00 WIB');
    expect(fixture.nativeElement.querySelector('textarea')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Ya, selesai');
    component.confirm();
    expect(confirmed).not.toHaveBeenCalled();
    (fixture.nativeElement.querySelector('footer button') as HTMLButtonElement).click();
    expect(dismissed).toHaveBeenCalledTimes(1);
  });

  it('does not apply a completion block to cancellation', () => {
    fixture.componentRef.setInput('completionBlock', { message: 'Terhalang.', allowedAt: null });
    fixture.detectChanges();
    expect(component.blocked()).toBe(false);
    expect(fixture.nativeElement.querySelector('textarea')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Batalkan pesanan ini?');
  });

  it('uses the native dialog cancellation boundary and blocks it while busy', () => {
    const dismissed = jest.fn();
    component.dismissed.subscribe(dismissed);
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(dismissed).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('busy', true);
    fixture.detectChanges();
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(dismissed).toHaveBeenCalledTimes(1);
  });
});
