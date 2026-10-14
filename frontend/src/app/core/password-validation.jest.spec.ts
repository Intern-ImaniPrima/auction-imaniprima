import { describe, expect, it } from '@jest/globals';
import { FormControl } from '@angular/forms';
import {
  newPasswordComposition,
  newPasswordLength,
  passwordByteLimit,
} from './password-validation';

describe('Password policy', () => {
  it('counts Unicode characters, not UTF-16 code units', () => {
    expect(newPasswordLength(new FormControl('Abcd1!?'))).toEqual({ minlength: true });
    expect(newPasswordLength(new FormControl('\u{1f600}'.repeat(3) + '1!'))).toEqual({
      minlength: true,
    });
    expect(newPasswordLength(new FormControl('Abcd12!?'))).toBeNull();
    expect(newPasswordLength(new FormControl('\u{1f600}'.repeat(6) + '1!'))).toBeNull();
  });
  for (const value of ['abcdefgh', 'abcdef12', 'abcdef!?', 'abcdef1 ']) {
    it(`requires both a digit and a symbol for ${JSON.stringify(value)}`, () => {
      expect(newPasswordComposition(new FormControl(value))).toEqual({
        passwordComposition: true,
      });
    });
  }
  it('accepts digits with punctuation or Unicode symbols without requiring uppercase letters', () => {
    for (const value of ['abcdef1!', 'Abcd12!?', '1234567!', '\u{1f600}'.repeat(6) + '1!']) {
      expect(newPasswordComposition(new FormControl(value))).toBeNull();
    }
    expect(newPasswordComposition(new FormControl(''))).toBeNull();
  });
  it('matches the backend bcrypt UTF-8 byte boundary', () => {
    expect(passwordByteLimit(new FormControl('a'.repeat(72)))).toBeNull();
    expect(passwordByteLimit(new FormControl('a'.repeat(73)))).toEqual({ passwordBytes: true });
    expect(passwordByteLimit(new FormControl('\u00e9'.repeat(37)))).toEqual({
      passwordBytes: true,
    });
  });
});
