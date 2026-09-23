interface Sanitizer {
  bypassSecurityTrustHtml(value: string): unknown;
}

function trustedMarkup(sanitizer: Sanitizer, value: string): unknown {
  // ruleid: no-angular-sanitizer-bypass
  return sanitizer.bypassSecurityTrustHtml(value);
}

function plainText(value: string): string {
  // ok: no-angular-sanitizer-bypass
  return value;
}
