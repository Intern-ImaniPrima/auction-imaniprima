import { afterEach, describe, expect, it } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';

import { newPasswordComposition, newPasswordLength } from '../../core/password-validation';
import { PasswordRequirements } from './password-requirements';

async function setup(password = '') {
  await TestBed.configureTestingModule({ imports: [PasswordRequirements] }).compileComponents();
  const fixture = TestBed.createComponent(PasswordRequirements);
  fixture.componentRef.setInput('password', password);
  fixture.detectChanges();
  return fixture;
}

describe('PasswordRequirements', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows all three unmet requirements before typing without displaying technical limits', async () => {
    const fixture = await setup();
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Password Anda harus mengandung:');
    expect(element.textContent).toContain('Minimal 8 karakter');
    expect(element.textContent).toContain('1 angka');
    expect(element.textContent).toContain('1 simbol (contoh: # ? ! &)');
    expect(element.querySelectorAll('[data-met="false"]')).toHaveLength(3);
    expect(element.querySelectorAll('li strong')).toHaveLength(3);
    expect(element.querySelector('ul')?.getAttribute('aria-live')).toBe('polite');
    expect(element.textContent).not.toMatch(/72|maksimal|byte|1 huruf/);
  });

  it('updates each requirement independently and resets when the field is cleared', async () => {
    const fixture = await setup();
    const element = fixture.nativeElement as HTMLElement;
    for (const [password, states] of [
      ['abcdefgh', [true, false, false]],
      ['abcdef12', [true, true, false]],
      ['Abcd12!?', [true, true, true]],
      ['', [false, false, false]],
    ] as const) {
      fixture.componentRef.setInput('password', password);
      fixture.detectChanges();
      expect(fixture.componentInstance.requirements().map((item) => item.met)).toEqual(states);
      expect(
        Array.from(element.querySelectorAll('li strong')).map((item) => item.textContent),
      ).toEqual(states.map((met) => (met ? 'Terpenuhi' : 'Belum terpenuhi')));
    }
  });

  for (const password of [
    'Abcd1!?',
    'abcdef1 ',
    'Abcd12!?',
    '1234567!',
    '\u{1f600}'.repeat(3) + '1!',
    '\u{1f600}'.repeat(6) + '1!',
  ]) {
    it(`matches the existing length and composition validators for ${JSON.stringify(password)}`, async () => {
      const fixture = await setup(password);
      const control = new FormControl(password);
      expect(fixture.componentInstance.requirements().every((item) => item.met)).toBe(
        newPasswordLength(control) === null && newPasswordComposition(control) === null,
      );
    });
  }

  it('never renders the password value into checklist text or attributes', async () => {
    const password = 'Public-test-password123!';
    const fixture = await setup(password);
    expect((fixture.nativeElement as HTMLElement).outerHTML).not.toContain(password);
  });
});
