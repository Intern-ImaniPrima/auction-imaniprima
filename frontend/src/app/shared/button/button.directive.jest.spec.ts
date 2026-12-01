import { describe, expect, it } from '@jest/globals';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { ButtonDirective } from './button.directive';

@Component({
  imports: [ButtonDirective],
  template: `
    <button appButton id="default">Simpan</button>
    <a appButton="secondary" size="sm" id="secondary" href="/orders">Pesanan</a>
    <button appButton="danger" class="wide" id="danger">Hapus</button>
  `,
})
class Host {}

describe('ButtonDirective', () => {
  it('applies the shared .btn classes and keeps the element own classes', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('#default')?.className).toBe('btn primary');
    expect(element.querySelector('#secondary')?.className).toBe('btn secondary sm');
    expect(element.querySelector('#danger')?.classList.contains('wide')).toBe(true);
    expect(element.querySelector('#danger')?.classList.contains('danger')).toBe(true);
  });
});
