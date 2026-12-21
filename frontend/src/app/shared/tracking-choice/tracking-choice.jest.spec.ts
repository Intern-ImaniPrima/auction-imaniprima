import { describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TrackingChoice } from './tracking-choice';
describe('TrackingChoice', () => {
  it('hides tracking options when the category or mode does not allow tracking', () => {
    TestBed.configureTestingModule({ imports: [TrackingChoice], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(TrackingChoice);
    fixture.componentRef.setInput('mode', 'NONE');
    fixture.componentRef.setInput('allowed', false);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('input')).toHaveLength(0);
    expect(fixture.nativeElement.textContent.trim()).toBe('');

    fixture.componentRef.setInput('allowed', true);
    fixture.componentRef.setInput('mode', 'SIMULATED');
    fixture.detectChanges();
    const inputs = fixture.nativeElement.querySelectorAll('input') as NodeListOf<HTMLInputElement>;
    expect(inputs).toHaveLength(2);
    expect(inputs[0].disabled).toBe(false);
    expect(inputs[1].disabled).toBe(false);
    expect(inputs[1].checked).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Simulasi, bukan GPS');
  });

  it('shows no internal admin copy regardless of tracking availability', () => {
    TestBed.configureTestingModule({ imports: [TrackingChoice], providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(TrackingChoice);
    fixture.componentRef.setInput('mode', 'NONE');
    fixture.componentRef.setInput('allowed', false);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toMatch(/\badmin\b/i);
  });
});
