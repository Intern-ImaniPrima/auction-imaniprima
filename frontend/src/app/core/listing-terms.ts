import { AbstractControl } from '@angular/forms';

export function parseListingTerms(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((term) => term.trim())
    .filter(Boolean);
}

export function listingTermsValidator(control: AbstractControl<string>) {
  const terms = parseListingTerms(control.value || '');
  if (terms.length > 10) return { listingTermsLimit: true };
  if (terms.some((term) => term.length < 2 || term.length > 300))
    return { listingTermLength: true };
  return null;
}
