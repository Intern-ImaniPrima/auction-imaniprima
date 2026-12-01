// A point is selected only by a stationary primary-pointer gesture, not by a pan/pinch.
export class MapClickGuard {
  private start: [number, number] | null = null;
  private moved = false;
  private pointers = new Set<number>();
  down(id: number, x: number, y: number): void {
    this.pointers.add(id);
    if (this.pointers.size === 1) {
      this.start = [x, y];
      this.moved = false;
    } else this.moved = true;
  }
  move(x: number, y: number): void {
    if (this.start && Math.hypot(x - this.start[0], y - this.start[1]) > 6) this.moved = true;
  }
  up(id: number): void {
    this.pointers.delete(id);
    if (!this.pointers.size) this.start = null;
  }
  cancel(): void {
    this.moved = true;
    this.start = null;
    this.pointers.clear();
  }
  allows(): boolean {
    return !this.moved;
  }
}

export function guardMapClicks(element: HTMLElement): {
  allows: () => boolean;
  dispose: () => void;
} {
  const guard = new MapClickGuard();
  const down = (event: PointerEvent) => guard.down(event.pointerId, event.clientX, event.clientY);
  const move = (event: PointerEvent) => guard.move(event.clientX, event.clientY);
  const up = (event: PointerEvent) => {
    guard.move(event.clientX, event.clientY);
    guard.up(event.pointerId);
  };
  const cancel = () => guard.cancel();
  element.addEventListener('pointerdown', down, true);
  element.addEventListener('pointermove', move, true);
  element.addEventListener('pointerup', up, true);
  element.addEventListener('pointercancel', cancel, true);
  return {
    allows: () => guard.allows(),
    dispose: () => {
      element.removeEventListener('pointerdown', down, true);
      element.removeEventListener('pointermove', move, true);
      element.removeEventListener('pointerup', up, true);
      element.removeEventListener('pointercancel', cancel, true);
    },
  };
}
