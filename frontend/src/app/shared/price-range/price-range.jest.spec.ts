import { afterEach, describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';

import { PriceRange, PriceRangeValue } from './price-range';

describe('PriceRange', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  function setup(value: PriceRangeValue = {}) {
    const fixture = TestBed.createComponent(PriceRange);
    fixture.componentRef.setInput('prices', [100_000, 400_000, 900_000, 1_600_000, 10_000_000]);
    fixture.componentRef.setInput('value', value);
    fixture.detectChanges();
    const emitted: PriceRangeValue[] = [];
    fixture.componentInstance.changed.subscribe((range) => emitted.push(range));
    return { fixture, range: fixture.componentInstance, emitted };
  }

  // Rates mix hours, days and units, so an average would be meaningless; the head names the unit.
  it('draws the distribution and explains that rates are per rental unit', () => {
    const { fixture, range } = setup();

    expect(range.bounds()).toEqual({ min: 100_000, max: 10_000_000 });
    expect(fixture.nativeElement.querySelectorAll('.range-chart span').length).toBe(range.steps);
    const head = fixture.nativeElement.querySelector('.range-head p').textContent;
    expect(head).toContain('per satuan sewa');
    expect(head).not.toContain('Rata-rata');
  });

  it('emits only the ends the buyer moved, rounded to a readable step', () => {
    const { range, emitted } = setup();
    const low = { target: { value: '7' } } as unknown as Event;

    range.moveLow(low);
    range.commit();

    expect(emitted).toHaveLength(1);
    expect(emitted[0].max).toBeUndefined();
    expect(emitted[0].min).toBeGreaterThan(100_000);
    expect((emitted[0].min ?? 0) % 10_000).toBe(0);
  });

  it('keeps the handles apart and moves the nearer one when the track is pressed', () => {
    const { range, emitted } = setup();
    range.moveHigh({ target: { value: '0' } } as unknown as Event);
    expect(range.high()).toBe(1);

    const track = document.createElement('div');
    track.getBoundingClientRect = () => ({ left: 0, width: 280 }) as DOMRect;
    range.pressTrack({ target: track, clientX: 260 } as unknown as PointerEvent, track);

    expect(range.high()).toBe(26);
    expect(emitted.at(-1)?.max).toBeDefined();
  });

  it('follows the applied filter and resets to the full range', () => {
    const { range, emitted } = setup({ min: 1_600_000 });

    expect(range.low()).toBeGreaterThan(0);
    range.reset();
    expect([range.low(), range.high()]).toEqual([0, range.steps]);
    expect(emitted.at(-1)).toEqual({});
  });

  it('shows a single available rate and emits manual min/max bounds', () => {
    const fixture = TestBed.createComponent(PriceRange);
    fixture.componentRef.setInput('prices', [1_800_000]);
    fixture.componentRef.setInput('value', {});
    fixture.detectChanges();

    const emitted: PriceRangeValue[] = [];
    fixture.componentInstance.changed.subscribe((range) => emitted.push(range));

    expect(fixture.nativeElement.textContent).toContain('1 tarif tersedia');
    const minInput = fixture.nativeElement.querySelector(
      'input[aria-label="Batas harga minimum"]',
    ) as HTMLInputElement;
    minInput.value = '1000000';
    minInput.dispatchEvent(new Event('change'));
    expect(emitted.at(-1)).toEqual({ min: 1_000_000 });
  });
});
