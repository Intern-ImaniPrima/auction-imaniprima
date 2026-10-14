import { ValidatorFn } from '@angular/forms';

export const passwordByteLimit: ValidatorFn = (control) => {
  const value = String(control.value || '');
  return new TextEncoder().encode(value).length > 72 ? { passwordBytes: true } : null;
};

export const newPasswordLength: ValidatorFn = (control) => {
  const value = String(control.value || '');
  return value && [...value].length < 8 ? { minlength: true } : null;
};

export const newPasswordComposition: ValidatorFn = (control) => {
  const value = String(control.value || '');
  return value && (!/[0-9]/.test(value) || !/[\p{P}\p{S}]/u.test(value))
    ? { passwordComposition: true }
    : null;
};
