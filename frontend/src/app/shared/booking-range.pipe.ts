import { Pipe, PipeTransform } from '@angular/core';

const dateFormat = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

@Pipe({ name: 'bookingRange' })
export class BookingRangePipe implements PipeTransform {
  transform(start: string | null | undefined, end: string | null | undefined): string {
    const from = new Date(start || '');
    const until = new Date(end || '');
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(until.getTime()))
      return 'Jadwal belum tersedia';
    const firstDate = dateFormat.format(from);
    const lastDate = dateFormat.format(until);
    return `${firstDate}, ${timeFormat.format(from)} - ${firstDate === lastDate ? '' : lastDate + ', '}${timeFormat.format(until)} WIB`;
  }
}
