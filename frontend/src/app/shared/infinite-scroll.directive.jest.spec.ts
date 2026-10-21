import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

type ObserverCallback = (entries: Pick<IntersectionObserverEntry, 'isIntersecting'>[]) => void;

const observers: { callback: ObserverCallback; observed: number; disconnected: boolean }[] = [];

class FakeIntersectionObserver {
  private readonly record: (typeof observers)[number];

  constructor(callback: ObserverCallback) {
    this.record = { callback, observed: 0, disconnected: false };
    observers.push(this.record);
  }

  observe(): void {
    this.record.observed += 1;
  }

  disconnect(): void {
    this.record.disconnected = true;
  }
}

describe('InfiniteScrollDirective', () => {
  let InfiniteScrollDirective: typeof import('./infinite-scroll.directive').InfiniteScrollDirective;

  beforeAll(async () => {
    // The directive checks support when its module loads, so install the fake first.
    (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver =
      FakeIntersectionObserver;
    ({ InfiniteScrollDirective } = await import('./infinite-scroll.directive'));
  });

  afterEach(() => {
    observers.length = 0;
    TestBed.resetTestingModule();
  });

  async function render() {
    @Component({
      imports: [InfiniteScrollDirective],
      template: `<div appInfiniteScroll [paused]="paused()" (reached)="reached()"></div>`,
    })
    class HostComponent {
      readonly paused = signal(false);
      readonly reached = jest.fn();
    }

    await TestBed.configureTestingModule({ imports: [HostComponent] }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    return fixture;
  }

  it('emits when the sentinel intersects and stays quiet while paused', async () => {
    const fixture = await render();
    const host = fixture.componentInstance;

    expect(InfiniteScrollDirective.supported).toBe(true);
    expect(observers).toHaveLength(1);
    observers[0].callback([{ isIntersecting: false }]);
    expect(host.reached).not.toHaveBeenCalled();
    observers[0].callback([{ isIntersecting: true }]);
    expect(host.reached).toHaveBeenCalledTimes(1);

    host.paused.set(true);
    fixture.detectChanges();
    expect(observers[0].disconnected).toBe(true);
    expect(observers).toHaveLength(1);

    // Resuming observes again, so a sentinel still on screen triggers the next batch.
    host.paused.set(false);
    fixture.detectChanges();
    expect(observers).toHaveLength(2);
    expect(observers[1].observed).toBe(1);
  });

  it('disconnects when destroyed', async () => {
    const fixture = await render();
    fixture.destroy();
    expect(observers[0].disconnected).toBe(true);
  });
});
