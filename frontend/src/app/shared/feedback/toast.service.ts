import { Injectable, signal } from '@angular/core';

export type ToastTone = 'success' | 'info' | 'error';

export interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
}

interface Timer {
  remaining: number;
  startedAt: number;
  handle: ReturnType<typeof setTimeout> | null;
}

const MAX_TOASTS = 3;
const DURATION_MS = 5000;

/**
 * Short confirmation of an action that needs no decision ("Notifikasi ditandai sudah dibaca").
 * Errors that block the user stay inline next to the action (AppFeedback); this is for results.
 * Contract from the Figma Toast component: at most three, five seconds, paused on hover/focus.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly toasts = signal<Toast[]>([]);
  private nextId = 1;
  private readonly timers = new Map<number, Timer>();

  success(message: string): number {
    return this.show(message, 'success');
  }

  info(message: string): number {
    return this.show(message, 'info');
  }

  show(message: string, tone: ToastTone = 'success', duration = DURATION_MS): number {
    const id = this.nextId++;
    const queue = [...this.toasts(), { id, message, tone }];
    // A new result replaces the oldest instead of stacking a tower of messages.
    while (queue.length > MAX_TOASTS) this.clearTimer(queue.shift()!.id);
    this.toasts.set(queue);
    this.timers.set(id, { remaining: duration, startedAt: 0, handle: null });
    this.resume(id);
    return id;
  }

  dismiss(id: number): void {
    this.clearTimer(id);
    this.toasts.update((list) => list.filter((toast) => toast.id !== id));
  }

  pause(id: number): void {
    const timer = this.timers.get(id);
    if (!timer?.handle) return;
    clearTimeout(timer.handle);
    timer.handle = null;
    timer.remaining = Math.max(0, timer.remaining - (Date.now() - timer.startedAt));
  }

  resume(id: number): void {
    const timer = this.timers.get(id);
    if (!timer || timer.handle) return;
    timer.startedAt = Date.now();
    timer.handle = setTimeout(() => this.dismiss(id), timer.remaining);
  }

  private clearTimer(id: number): void {
    const timer = this.timers.get(id);
    if (timer?.handle) clearTimeout(timer.handle);
    this.timers.delete(id);
  }
}
