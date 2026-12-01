export function focusFormError(root: HTMLElement): void {
  requestAnimationFrame(() => {
    if (!root.isConnected) return;
    const scope = Array.from(root.querySelectorAll<HTMLElement>('dialog[open]')).at(-1) || root;
    const invalid = scope.querySelector<HTMLElement>(
      'input.ng-invalid:not(:disabled), select.ng-invalid:not(:disabled), textarea.ng-invalid:not(:disabled), [aria-invalid="true"]',
    );
    const message = scope.querySelector<HTMLElement>('.field-error');
    const dynamic = message
      ?.closest('.form-field, .creator-field, label')
      ?.querySelector<HTMLElement>('input, select, textarea');
    const target =
      invalid || dynamic || scope.querySelector<HTMLElement>('[role="alert"], .feedback.error');
    if (!target) return;
    if (!target.matches('input, select, textarea, button, a')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  });
}
