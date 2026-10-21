import { Directive, ElementRef, HostListener, forwardRef, inject } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

const grouping = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

// Whole-rupiah amount typed with thousand separators ("8.000.000") and stored as a number.
// A text input avoids the native number spinner and accidental changes on mouse wheel.
@Directive({
  selector: 'input[appMoneyInput]',
  host: { type: 'text', inputmode: 'numeric', autocomplete: 'off' },
  providers: [
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => MoneyInputDirective), multi: true },
  ],
})
export class MoneyInputDirective implements ControlValueAccessor {
  private readonly input = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  private onChange: (value: number | null) => void = () => undefined;
  private onTouched: () => void = () => undefined;

  writeValue(value: number | string | null | undefined): void {
    const amount = Number(value);
    this.input.value =
      value === null || value === undefined || !amount ? '' : grouping.format(amount);
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.input.disabled = disabled;
  }

  @HostListener('input')
  handleInput(): void {
    const digits = this.input.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    const amount = digits ? Number(digits) : null;
    // Keep the caret at the same distance from the end after regrouping.
    const fromEnd =
      this.input.value.length - (this.input.selectionStart ?? this.input.value.length);
    this.input.value = amount === null ? '' : grouping.format(amount);
    const caret = Math.max(0, this.input.value.length - fromEnd);
    this.input.setSelectionRange?.(caret, caret);
    this.onChange(amount);
  }

  @HostListener('blur')
  handleBlur(): void {
    this.onTouched();
  }
}
