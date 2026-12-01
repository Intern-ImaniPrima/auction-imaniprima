import { Injectable, signal } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';

@Injectable({ providedIn: 'root' })
export class UnsavedChangesService {
  readonly requested = signal(false);
  private pending: Promise<boolean> | null = null;
  private resolve: ((leave: boolean) => void) | null = null;

  confirm(): Promise<boolean> {
    if (this.pending) return this.pending;
    this.pending = new Promise<boolean>((resolve) => {
      this.resolve = resolve;
    });
    this.requested.set(true);
    return this.pending;
  }

  answer(leave: boolean): void {
    const resolve = this.resolve;
    this.resolve = null;
    this.pending = null;
    this.requested.set(false);
    resolve?.(leave);
  }
}

export const unsavedChangesGuard: CanDeactivateFn<{ canLeave(): boolean | Promise<boolean> }> = (
  component,
) => component.canLeave();
