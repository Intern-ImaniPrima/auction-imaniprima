import { ComponentFixture, TestBed } from '@angular/core/testing';

import { AdminOrderActionDialog } from './admin-order-action-dialog';

describe('AdminOrderActionDialog', () => {
  let fixture: ComponentFixture<AdminOrderActionDialog>;
  let component: AdminOrderActionDialog;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AdminOrderActionDialog] }).compileComponents();

    fixture = TestBed.createComponent(AdminOrderActionDialog);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('action', 'COMPLETE');
    fixture.componentRef.setInput('subject', 'Pesanan ORD-001');
    fixture.detectChanges();
  });

  it('requires a completion note of at least ten characters', () => {
    const confirmed = jasmine.createSpy('confirmed');
    component.confirmed.subscribe(confirmed);

    component.confirm();
    fixture.detectChanges();

    expect(confirmed).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Catatan pemenuhan wajib diisi.');
  });

  it('emits a trimmed completion note', () => {
    const confirmed = jasmine.createSpy('confirmed');
    component.confirmed.subscribe(confirmed);
    component.note.set('  Layanan telah dipenuhi sesuai jadwal.  ');

    component.confirm();

    expect(confirmed).toHaveBeenCalledWith({
      action: 'COMPLETE',
      completionNote: 'Layanan telah dipenuhi sesuai jadwal.',
    });
  });

  it('requires a reason when an admin cancels an order', () => {
    const confirmed = jasmine.createSpy('confirmed');
    component.confirmed.subscribe(confirmed);
    fixture.componentRef.setInput('action', 'CANCEL');

    component.confirm();
    fixture.detectChanges();

    expect(confirmed).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Alasan pembatalan wajib diisi.');
  });
});
