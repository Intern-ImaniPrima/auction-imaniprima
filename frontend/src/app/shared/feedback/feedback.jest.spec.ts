import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from '@jest/globals';
import { AppFeedback } from './feedback';

describe('AppFeedback', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });
  it('announces errors inside the visible message and renders text safely', () => {
    const fixture = TestBed.createComponent(AppFeedback);
    fixture.componentRef.setInput('message', '<script>not markup</script>');
    fixture.componentRef.setInput('tone', 'error');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=alert]').textContent).toContain(
      '<script>not markup</script>',
    );
    expect(fixture.nativeElement.querySelector('script')).toBeNull();
    expect(fixture.nativeElement.querySelector('svg').getAttribute('aria-hidden')).toBe('true');
  });
  it('uses a persistent polite status for non-error messages without an automatic timer', () => {
    const fixture = TestBed.createComponent(AppFeedback);
    fixture.componentRef.setInput('message', 'Penawaran terkirim.');
    fixture.componentRef.setInput('tone', 'success');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role=status]').dataset.tone).toBe('success');
    fixture.componentRef.setInput('message', 'Perubahan disimpan.');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Perubahan disimpan.');
  });
});
