import { describe, expect, it, jest } from '@jest/globals';
import { OperatingHoursEditor } from './operating-hours-editor';

describe('OperatingHoursEditor', () => {
  it('opts into weekdays and clears the rule when disabled', () => {
    const field = new OperatingHoursEditor();
    const change = jest.fn();
    field.registerOnChange(change);
    field.toggle(true);
    expect(change).toHaveBeenLastCalledWith({
      timeZone: 'Asia/Jakarta',
      daysOfWeek: [1, 2, 3, 4, 5],
      opensAt: '09:00',
      closesAt: '17:00',
    });
    field.setTime('closesAt', '08:00');
    expect(field.validate()).toEqual({ operatingHours: true });
    field.toggle(false);
    expect(change).toHaveBeenLastCalledWith(null);
    expect(field.validate()).toBeNull();
  });
  it('restores saved schedules and honors disabled state', () => {
    const field = new OperatingHoursEditor();
    field.writeValue({
      timeZone: 'Asia/Jakarta',
      daysOfWeek: [6, 7],
      opensAt: '10:00',
      closesAt: '18:00',
    });
    expect(field.selectedDays()).toEqual([6, 7]);
    field.setDisabledState(true);
    field.toggleDay(1);
    expect(field.selectedDays()).toEqual([6, 7]);
  });
});
