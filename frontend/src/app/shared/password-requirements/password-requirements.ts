import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { AppIcon } from '../icon/icon';

@Component({
  selector: 'app-password-requirements',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppIcon],
  templateUrl: './password-requirements.html',
  styleUrl: './password-requirements.scss',
})
export class PasswordRequirements {
  readonly password = input.required<string>();
  readonly requirements = computed(() => {
    const value = this.password();
    return [
      { key: 'length', label: 'Minimal 8 karakter', met: [...value].length >= 8 },
      { key: 'number', label: '1 angka', met: /[0-9]/.test(value) },
      { key: 'symbol', label: '1 simbol (contoh: # ? ! &)', met: /[\p{P}\p{S}]/u.test(value) },
    ];
  });
}
