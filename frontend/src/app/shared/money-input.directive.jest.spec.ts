import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MoneyInputDirective } from './money-input.directive';

@Component({
  imports: [ReactiveFormsModule, MoneyInputDirective],
  template: '<input appMoneyInput [formControl]="amount" />',
})
class Host {
  readonly amount = new FormControl<number | null>(8000000);
}

describe('MoneyInputDirective', () => {
  let input: HTMLInputElement;
  let host: Host;
  beforeEach(() => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    host = fixture.componentInstance;
    input = fixture.nativeElement.querySelector('input');
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows the stored amount with thousand separators in a text field', () => {
    expect(input.type).toBe('text');
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.value).toBe('8.000.000');
  });

  it('accepts amounts typed with dots and stores a number', () => {
    input.value = '5.250.000';
    input.dispatchEvent(new Event('input'));
    expect(host.amount.value).toBe(5250000);
    expect(input.value).toBe('5.250.000');
  });

  it('stores null when the field is cleared so required validation applies', () => {
    input.value = '';
    input.dispatchEvent(new Event('input'));
    expect(host.amount.value).toBeNull();
  });
});
