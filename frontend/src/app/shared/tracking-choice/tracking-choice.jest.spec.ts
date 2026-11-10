import { describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TrackingChoice } from './tracking-choice';
describe('TrackingChoice', () => {
  it('keeps no tracking selectable when the category does not allow tracking', () => {
    TestBed.configureTestingModule({ imports: [TrackingChoice], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(TrackingChoice);
    fixture.componentRef.setInput('mode', 'NONE');
    fixture.componentRef.setInput('allowed', false);
    fixture.detectChanges();
    const inputs = fixture.nativeElement.querySelectorAll('input') as NodeListOf<HTMLInputElement>;
    expect(inputs[0].checked).toBe(true);
    expect(inputs[0].disabled).toBe(false);
    expect(inputs[1].disabled).toBe(true);
    fixture.componentRef.setInput('allowed', true);
    fixture.componentRef.setInput('mode', 'SIMULATED');
    fixture.detectChanges();
    expect(inputs[1].disabled).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Simulasi, bukan GPS');
  });
});
