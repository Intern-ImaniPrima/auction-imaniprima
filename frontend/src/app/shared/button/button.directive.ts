import { Directive, input } from '@angular/core';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'warn';
export type ButtonSize = 'md' | 'sm';

// Shared button variants: <button appButton>, <a appButton="secondary" size="sm">.
// The look lives in the global .btn rules in styles.scss; pages add layout only.
@Directive({
  selector: '[appButton]',
  host: {
    class: 'btn',
    '[class.primary]': "variant() === 'primary'",
    '[class.secondary]': "variant() === 'secondary'",
    '[class.ghost]': "variant() === 'ghost'",
    '[class.danger]': "variant() === 'danger'",
    '[class.warn]': "variant() === 'warn'",
    '[class.sm]': "size() === 'sm'",
  },
})
export class ButtonDirective {
  // An empty attribute (<button appButton>) means primary.
  readonly variant = input<ButtonVariant, ButtonVariant | ''>('primary', {
    alias: 'appButton',
    transform: (value) => value || 'primary',
  });
  readonly size = input<ButtonSize>('md');
}
