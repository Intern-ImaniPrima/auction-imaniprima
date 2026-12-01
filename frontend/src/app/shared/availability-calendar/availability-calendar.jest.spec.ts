import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { AvailabilityCalendar } from './availability-calendar';
import { wibDateTime as toDatetimeLocalValue } from '../../core/wib-date-time';

describe('AvailabilityCalendar', () => {
  let fixture: ComponentFixture<AvailabilityCalendar>;
  const start = new Date(2099, 7, 10);
  const end = new Date(2099, 7, 14);
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AvailabilityCalendar] }).compileComponents();
    fixture = TestBed.createComponent(AvailabilityCalendar);
    fixture.componentRef.setInput('slots', [
      {
        id: 'open',
        assetId: 'asset',
        status: 'AVAILABLE',
        startAt: start.toISOString(),
        endAt: end.toISOString(),
        priceAmount: 100,
        currency: 'IDR',
      },
    ]);
    fixture.componentRef.setInput('durationUnit', 'day');
    fixture.detectChanges();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });
  it('follows externally selected start and end months, including a year boundary', () => {
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('startAt', '2099-12-31T09:00');
    fixture.componentRef.setInput('endAt', '2100-01-02T17:00');
    fixture.detectChanges();
    expect(component.month()).toEqual(new Date(Date.UTC(2099, 11, 1)));
    component.mode.set('end');
    fixture.detectChanges();
    expect(component.month()).toEqual(new Date(Date.UTC(2100, 0, 1)));
  });
  it('preserves manual month navigation until the selected date changes', () => {
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('startAt', toDatetimeLocalValue(start));
    fixture.detectChanges();
    component.moveMonth(1);
    fixture.detectChanges();
    expect(component.month()).toEqual(new Date(Date.UTC(2099, 8, 1)));
    fixture.componentRef.setInput('startAt', '2099-10-10T09:00');
    fixture.detectChanges();
    expect(component.month()).toEqual(new Date(Date.UTC(2099, 9, 1)));
  });
  it('starts with one pricing unit, not the entire seller availability', () => {
    const emit = jest.spyOn(fixture.componentInstance.rangeSelected, 'emit');
    fixture.componentInstance.choose(start);
    expect(emit).toHaveBeenCalledWith({
      slotId: 'open',
      startAt: toDatetimeLocalValue(start),
      endAt: toDatetimeLocalValue(new Date(2099, 7, 11)),
    });
  });

  it('allows a five-minute window without rounding to a hidden thirty-minute step', () => {
    fixture.componentRef.setInput('slots', [
      {
        id: 'short',
        status: 'AVAILABLE',
        startAt: '2099-08-10T02:10:00Z',
        endAt: '2099-08-10T02:15:00Z',
      },
    ]);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const emit = jest.spyOn(component.rangeSelected, 'emit');
    component.choose(new Date('2099-08-10T00:00:00Z'));
    expect(emit).toHaveBeenCalledWith({
      slotId: 'short',
      startAt: toDatetimeLocalValue('2099-08-10T02:10:00Z'),
      endAt: toDatetimeLocalValue('2099-08-10T02:15:00Z'),
    });
  });

  it('retains the selected period when another period has a different price on the same date', () => {
    fixture.componentRef.setInput('slots', [
      {
        id: 'earlier-rate',
        status: 'AVAILABLE',
        startAt: '2099-08-10T02:00:00Z',
        endAt: '2099-08-10T03:00:00Z',
        priceAmount: 500000,
      },
      {
        id: 'selected-rate',
        status: 'AVAILABLE',
        startAt: '2099-08-10T03:00:00Z',
        endAt: '2099-08-10T04:00:00Z',
        priceAmount: 600000,
      },
    ]);
    fixture.componentRef.setInput('startAt', toDatetimeLocalValue('2099-08-10T03:00:00Z'));
    fixture.componentRef.setInput('endAt', toDatetimeLocalValue('2099-08-10T04:00:00Z'));
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const emit = jest.spyOn(component.rangeSelected, 'emit');
    component.choose(new Date('2099-08-10T00:00:00Z'));
    expect(emit).toHaveBeenCalledWith({
      slotId: 'selected-rate',
      startAt: toDatetimeLocalValue('2099-08-10T03:00:00Z'),
      endAt: toDatetimeLocalValue('2099-08-10T04:00:00Z'),
    });
  });

  it('preserves the start when selecting an end on the same date', () => {
    const component = fixture.componentInstance;
    const from = '2099-08-10T03:17:00Z';
    const to = '2099-08-10T04:17:00Z';
    fixture.componentRef.setInput('startAt', toDatetimeLocalValue(from));
    fixture.componentRef.setInput('endAt', toDatetimeLocalValue(to));
    component.mode.set('end');
    fixture.detectChanges();
    const emit = jest.spyOn(component.rangeSelected, 'emit');
    component.choose(new Date(from));
    expect(emit).toHaveBeenCalledWith({
      slotId: 'open',
      startAt: toDatetimeLocalValue(from),
      endAt: toDatetimeLocalValue(to),
    });
  });

  it('allows an end date whose available final hour is earlier than the start clock', () => {
    fixture.componentRef.setInput('slots', [
      {
        id: 'overnight',
        status: 'AVAILABLE',
        startAt: '2099-08-10T02:00:00Z',
        endAt: '2099-08-11T01:00:00Z',
      },
    ]);
    fixture.componentRef.setInput('startAt', toDatetimeLocalValue('2099-08-10T03:00:00Z'));
    fixture.componentRef.setInput('endAt', toDatetimeLocalValue('2099-08-10T04:00:00Z'));
    const component = fixture.componentInstance;
    component.mode.set('end');
    fixture.detectChanges();
    expect(
      component.days().find((day) => day.date.getDate() === 11 && day.current)?.available,
    ).toBe(true);
    const emit = jest.spyOn(component.rangeSelected, 'emit');
    component.choose(new Date('2099-08-11T00:00:00Z'));
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({ endAt: toDatetimeLocalValue('2099-08-11T01:00:00Z') }),
    );
  });
  // Business decision 2026-11-11 (mentor ratification pending): a final day that is only partly
  // inside the availability window stays selectable, and its hours stop where the window ends.
  it('keeps a partly available final day selectable with hours bounded to the window', () => {
    fixture.componentRef.setInput('slots', [
      {
        id: 'partial',
        status: 'AVAILABLE',
        startAt: '2099-08-10T01:00:00Z', // 08:00 WIB
        endAt: '2099-08-12T10:00:00Z', // 17:00 WIB on the final day
      },
    ]);
    fixture.componentRef.setInput('durationUnit', 'hour');
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const finalDay = () =>
      component.days().find((day) => day.current && day.date.getUTCDate() === 12);
    expect(finalDay()?.available).toBe(true);
    expect(
      component.days().find((day) => day.current && day.date.getUTCDate() === 13)?.available,
    ).toBe(false);

    const emit = jest.spyOn(component.rangeSelected, 'emit');
    fixture.componentRef.setInput('startAt', '2099-08-12T16:00');
    fixture.detectChanges();
    component.choose(new Date('2099-08-12T00:00:00Z'));
    expect(emit).toHaveBeenLastCalledWith({
      slotId: 'partial',
      startAt: '2099-08-12T16:00',
      endAt: '2099-08-12T17:00',
    });
    const chips = component.timeChips();
    expect(chips.at(-1)?.end.toISOString()).toBe('2099-08-12T10:00:00.000Z');
    expect(chips.every((chip) => chip.state === 'available')).toBe(true);

    // A multi-day range may end on that final day, but never after the window closes.
    fixture.componentRef.setInput('startAt', '2099-08-10T09:00');
    fixture.componentRef.setInput('endAt', '2099-08-10T20:00');
    component.mode.set('end');
    fixture.detectChanges();
    expect(finalDay()?.available).toBe(true);
    component.choose(new Date('2099-08-12T00:00:00Z'));
    expect(emit).toHaveBeenLastCalledWith({
      slotId: 'partial',
      startAt: '2099-08-10T09:00',
      endAt: '2099-08-12T17:00',
    });
  });
  it('allows checkout at the exclusive end boundary and rejects a range beyond it', () => {
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('startAt', toDatetimeLocalValue(start));
    component.mode.set('end');
    fixture.detectChanges();
    expect(
      component
        .days()
        .find(
          (day) => day.date.toISOString().slice(0, 10) === toDatetimeLocalValue(end).slice(0, 10),
        )?.available,
    ).toBe(true);
    const emit = jest.spyOn(component.rangeSelected, 'emit');
    component.choose(new Date(Date.UTC(2099, 7, 15)));
    expect(emit).not.toHaveBeenCalled();
    expect(component.message()).toContain('tidak tersedia');
    component.choose(new Date(Date.UTC(2099, 7, 14)));
    expect(emit).toHaveBeenCalledWith({
      slotId: 'open',
      startAt: toDatetimeLocalValue(start),
      endAt: toDatetimeLocalValue(end),
    });
  });
  it('does not allow a range to bridge an occupied gap', () => {
    fixture.componentRef.setInput('slots', [
      { id: 'first', startAt: start.toISOString(), endAt: new Date(2099, 7, 11).toISOString() },
      { id: 'second', startAt: new Date(2099, 7, 12).toISOString(), endAt: end.toISOString() },
    ]);
    fixture.componentRef.setInput('startAt', toDatetimeLocalValue(start));
    fixture.componentInstance.mode.set('end');
    fixture.detectChanges();
    const emit = jest.spyOn(fixture.componentInstance.rangeSelected, 'emit');
    fixture.componentInstance.choose(new Date(2099, 7, 13));
    expect(emit).not.toHaveBeenCalled();
  });

  it('distinguishes booked days without exposing another buyer', () => {
    fixture.componentRef.setInput('slots', [
      {
        id: 'reserved',
        status: 'RESERVED',
        startAt: start.toISOString(),
        endAt: end.toISOString(),
      },
    ]);
    fixture.detectChanges();
    const booked = fixture.nativeElement.querySelector('button.reserved') as HTMLButtonElement;
    expect(booked.disabled).toBe(true);
    expect(booked.getAttribute('aria-label')).toContain('dipesan');
    expect(fixture.nativeElement.textContent).toContain('Dipesan');
  });
  describe('hourly schedule', () => {
    const hourly = (hour: number) => `2099-08-10T${String(hour).padStart(2, '0')}:00:00+07:00`;
    beforeEach(() => {
      fixture.componentRef.setInput('durationUnit', 'hour');
      fixture.componentRef.setInput('slots', [
        { id: 'morning', status: 'AVAILABLE', startAt: hourly(9), endAt: hourly(12) },
        { id: 'booked', status: 'RESERVED', startAt: hourly(12), endAt: hourly(14) },
        { id: 'afternoon', status: 'AVAILABLE', startAt: hourly(14), endAt: hourly(18) },
      ]);
      fixture.componentRef.setInput('startAt', '2099-08-10T09:00');
      fixture.componentRef.setInput('endAt', '2099-08-10T10:00');
      fixture.detectChanges();
    });

    it('keeps a partly booked date open instead of showing it as locked', () => {
      const day = fixture.nativeElement.querySelector(
        'button[data-date="2099-08-10"]',
      ) as HTMLButtonElement;
      expect(day.disabled).toBe(false);
      expect(day.classList).toContain('partial');
      expect(day.querySelector('.day-symbol')).toBeNull();
      expect(day.getAttribute('aria-label')).toContain('sebagian jam sudah dipesan');
    });

    it('lists booked and free hours for the selected date', () => {
      const chips = fixture.componentInstance.timeChips();
      expect(chips.map((chip) => chip.state)).toEqual([
        'available',
        'available',
        'available',
        'booked',
        'booked',
        'available',
        'available',
        'available',
        'available',
      ]);
      expect(fixture.nativeElement.textContent).toContain('7 jam tersedia');
      expect(fixture.nativeElement.textContent).toContain('2 jam sudah dipesan');
    });

    it('starts at the clicked hour instead of stretching the automatic date selection', () => {
      const emit = jest.spyOn(fixture.componentInstance.rangeSelected, 'emit');
      fixture.componentInstance.chooseTime(fixture.componentInstance.timeChips()[2]);
      expect(emit).toHaveBeenCalledWith({
        slotId: 'morning',
        startAt: '2099-08-10T11:00',
        endAt: '2099-08-10T12:00',
      });
    });

    it('extends the selection to a later free hour in the same period', () => {
      const emit = jest.spyOn(fixture.componentInstance.rangeSelected, 'emit');
      fixture.componentInstance.chooseTime(fixture.componentInstance.timeChips()[0]);
      fixture.componentRef.setInput('startAt', '2099-08-10T09:00');
      fixture.componentRef.setInput('endAt', '2099-08-10T10:00');
      fixture.detectChanges();
      fixture.componentInstance.chooseTime(fixture.componentInstance.timeChips()[2]);
      expect(emit).toHaveBeenCalledWith({
        slotId: 'morning',
        startAt: '2099-08-10T09:00',
        endAt: '2099-08-10T12:00',
      });
    });

    it('restarts the selection instead of bridging a booked hour', () => {
      const emit = jest.spyOn(fixture.componentInstance.rangeSelected, 'emit');
      fixture.componentInstance.chooseTime(fixture.componentInstance.timeChips()[0]);
      fixture.detectChanges();
      fixture.componentInstance.chooseTime(fixture.componentInstance.timeChips()[6]);
      expect(emit).toHaveBeenCalledWith({
        slotId: 'afternoon',
        startAt: '2099-08-10T15:00',
        endAt: '2099-08-10T16:00',
      });
      expect(fixture.componentInstance.message()).toContain('dimulai ulang');
    });

    it('ignores booked hours', () => {
      const emit = jest.spyOn(fixture.componentInstance.rangeSelected, 'emit');
      fixture.componentInstance.chooseTime(fixture.componentInstance.timeChips()[3]);
      expect(emit).not.toHaveBeenCalled();
    });
  });
  describe('multi-unit produk', () => {
    const at = (hour: number) => `2099-08-10T${String(hour).padStart(2, '0')}:00:00+07:00`;
    beforeEach(() => {
      fixture.componentRef.setInput('durationUnit', 'hour');
      fixture.componentRef.setInput('slots', [
        {
          id: 'pool',
          status: 'AVAILABLE',
          startAt: at(9),
          endAt: at(13),
          totalQuantity: 7,
          capacitySegments: [
            { startAt: at(9), endAt: at(10), reservedQuantity: 0, availableQuantity: 7 },
            { startAt: at(10), endAt: at(11), reservedQuantity: 7, availableQuantity: 0 },
            { startAt: at(11), endAt: at(13), reservedQuantity: 4, availableQuantity: 3 },
          ],
        },
        // A pooled commitment must not close the date or the hours for the remaining units,
        // even in the public calendar shape that omits the pooledReservation flag.
        {
          id: 'held',
          status: 'RESERVED',
          quantity: 4,
          startAt: at(11),
          endAt: at(13),
        },
      ]);
      fixture.componentRef.setInput('startAt', '2099-08-10T09:00');
      fixture.componentRef.setInput('endAt', '2099-08-10T10:00');
      fixture.detectChanges();
    });

    it('shows remaining units per hour and closes only hours without enough units', () => {
      fixture.componentRef.setInput('quantity', 2);
      fixture.detectChanges();
      const chips = fixture.componentInstance.timeChips();
      expect(chips.map((chip) => [chip.state, chip.units])).toEqual([
        ['available', 7],
        ['booked', 0],
        ['available', 3],
        ['available', 3],
      ]);
      const day = fixture.nativeElement.querySelector(
        'button[data-date="2099-08-10"]',
      ) as HTMLButtonElement;
      expect(day.disabled).toBe(false);
      expect(day.classList).toContain('partial');
    });

    it('marks hours with fewer free units than the wanted quantity as unavailable', () => {
      fixture.componentRef.setInput('quantity', 4);
      fixture.detectChanges();
      const states = fixture.componentInstance.timeChips().map((chip) => chip.state);
      expect(states).toEqual(['available', 'booked', 'booked', 'booked']);
      expect(fixture.nativeElement.textContent).toContain('Sisa 3 unit');
    });

    it('refuses selecting an end date whose span exceeds remaining pooled capacity', () => {
      fixture.componentRef.setInput('quantity', 4);
      fixture.componentRef.setInput('startAt', '2099-08-10T09:00');
      fixture.componentRef.setInput('endAt', '2099-08-10T12:00');
      fixture.detectChanges();
      fixture.componentInstance.mode.set('end');
      const emit = jest.spyOn(fixture.componentInstance.rangeSelected, 'emit');

      fixture.componentInstance.choose(new Date('2099-08-10T00:00:00Z'));
      expect(emit).not.toHaveBeenCalled();
    });
  });
});
