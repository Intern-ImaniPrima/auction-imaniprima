import { beforeEach, describe, expect, it } from '@jest/globals';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { TopUpForm, TopUpSubmission } from './top-up-form';

describe('TopUpForm', () => {
  let fixture: ComponentFixture<TopUpForm>;
  let component: TopUpForm;
  let submitted: TopUpSubmission[];

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TopUpForm] });
    fixture = TestBed.createComponent(TopUpForm);
    component = fixture.componentInstance;
    submitted = [];
    component.submitted.subscribe((value) => submitted.push(value));
  });

  function render(inputs: Record<string, unknown>): HTMLElement {
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('starts at the shortfall rounded up to ten thousand and offers no preset below it', () => {
    const element = render({ balance: 120_000, amountDue: 653_500 });
    expect(component.minimum()).toBe(540_000);
    expect(component.amountControl.value).toBe(540_000);
    expect(component.presets()).toEqual([540_000, 1_000_000]);
    expect(element.querySelector('.preview-total')?.textContent).toContain(
      'Sisa setelah pembayaran',
    );
    expect(component.remainingAfterPayment()).toBe(6_500);
  });

  it('refuses an amount that still leaves the order unpaid', () => {
    const element = render({ balance: 0, amountDue: 300_000 });
    component.choose(100_000);
    component.submit();
    fixture.detectChanges();
    expect(submitted).toEqual([]);
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('belum cukup');
    expect(element.querySelector('.preview-total')?.textContent).toContain('Masih kurang');
  });

  it('emits the chosen amount and the default description', () => {
    render({ balance: 0, amountDue: 300_000 });
    component.submit();
    expect(submitted).toEqual([{ amount: 300_000, description: 'Isi saldo wallet' }]);
  });

  it('acts as a plain wallet top-up without an amount due', () => {
    const element = render({ balance: 50_000, showDescription: true });
    expect(component.presets()).toEqual([500_000, 1_000_000, 2_000_000]);
    expect(component.amountControl.value).toBe(1_000_000);
    expect(element.querySelector('.preview-total')?.textContent).toContain('Saldo setelah isi');
    expect(element.querySelector('.description-field')).not.toBeNull();
  });

  it('takes an amount proposed by the page', () => {
    render({ balance: 0, suggestedAmount: 275_000 });
    expect(component.amountControl.value).toBe(275_000);
  });

  it('submits through the form button', () => {
    const element = render({ balance: 300_000, amountDue: 420_000 });
    (element.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    expect(submitted).toEqual([{ amount: 120_000, description: 'Isi saldo wallet' }]);
  });

  it('does not submit while busy', () => {
    render({ balance: 0, amountDue: 100_000, busy: true });
    component.submit();
    expect(submitted).toEqual([]);
  });
});
