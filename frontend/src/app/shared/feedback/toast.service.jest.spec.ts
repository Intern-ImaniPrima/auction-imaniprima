import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';

import { ToastService } from './toast.service';

describe('ToastService', () => {
  let toasts: ToastService;

  beforeEach(() => {
    jest.useFakeTimers();
    TestBed.configureTestingModule({});
    toasts = TestBed.inject(ToastService);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps at most three messages, dropping the oldest', () => {
    ['satu', 'dua', 'tiga', 'empat'].forEach((message) => toasts.success(message));
    expect(toasts.toasts().map((toast) => toast.message)).toEqual(['dua', 'tiga', 'empat']);
  });

  it('dismisses after five seconds', () => {
    toasts.success('Tersimpan');
    jest.advanceTimersByTime(4999);
    expect(toasts.toasts()).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(toasts.toasts()).toHaveLength(0);
  });

  it('pauses while hovered or focused and resumes with the remaining time', () => {
    const id = toasts.success('Tersimpan');
    jest.advanceTimersByTime(3000);
    toasts.pause(id);
    jest.advanceTimersByTime(60_000);
    expect(toasts.toasts()).toHaveLength(1);
    toasts.resume(id);
    jest.advanceTimersByTime(1999);
    expect(toasts.toasts()).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(toasts.toasts()).toHaveLength(0);
  });

  it('closes on request', () => {
    const id = toasts.info('Info');
    toasts.dismiss(id);
    expect(toasts.toasts()).toHaveLength(0);
  });
});
