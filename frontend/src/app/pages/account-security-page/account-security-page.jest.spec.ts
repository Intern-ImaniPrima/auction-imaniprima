import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { AccountSecurityPage } from './account-security-page';
import { MfaApiService, MfaChange, MfaSetup } from '../../core/mfa-api.service';
import { SessionService, SessionMode } from '../../core/session.service';
import { AuthData, User } from '../../core/models';
const user: User = {
  id: 'user',
  name: 'Admin',
  email: 'admin@example.test',
  roles: ['ADMIN'],
  status: 'ACTIVE',
  verificationStatus: 'VERIFIED',
};
describe('AccountSecurityPage', () => {
  let fixture: ComponentFixture<AccountSecurityPage>;
  let component: AccountSecurityPage;
  let mode: ReturnType<typeof signal<SessionMode>>;
  let sessionUser: ReturnType<typeof signal<User>>;
  let mfa: { [K in 'status' | 'setup' | 'confirm' | 'change']: jest.Mock<MfaApiService[K]> };
  let session: {
    [K in 'homeRoute' | 'updateSecurityUser' | 'changePassword']: jest.Mock<SessionService[K]>;
  } & Pick<SessionService, 'user' | 'mode'>;
  beforeEach(async () => {
    mode = signal<SessionMode>('api');
    sessionUser = signal(user);
    mfa = {
      status: jest.fn<MfaApiService['status']>(),
      setup: jest.fn<MfaApiService['setup']>(),
      confirm: jest.fn<MfaApiService['confirm']>(),
      change: jest.fn<MfaApiService['change']>(),
    };
    mfa.status.mockReturnValue(of({ enabled: false, required: false, recoveryCodesRemaining: 0 }));
    session = {
      homeRoute: jest.fn<SessionService['homeRoute']>(),
      updateSecurityUser: jest.fn<SessionService['updateSecurityUser']>(),
      changePassword: jest.fn<SessionService['changePassword']>(),
      ...{
        user: sessionUser,
        mode,
      },
    };
    session.homeRoute.mockReturnValue('/admin');
    await TestBed.configureTestingModule({
      imports: [AccountSecurityPage],
      providers: [
        provideRouter([]),
        { provide: MfaApiService, useValue: mfa },
        { provide: SessionService, useValue: session },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(AccountSecurityPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });
  it('validates the password change form before calling the API', () => {
    component.changePassword();
    expect(session.changePassword).not.toHaveBeenCalled();
    component.newPasswordForm.setValue({
      currentPassword: 'Old-password#1',
      newPassword: 'New-password#2',
      confirmPassword: 'Different#3',
    });
    component.changePassword();
    expect(session.changePassword).not.toHaveBeenCalled();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('belum sama');
  });
  it('changes the password, clears the form and confirms other sessions were signed out', () => {
    session.changePassword.mockReturnValue(of({ user, tokens: {} } as unknown as AuthData));
    component.newPasswordForm.setValue({
      currentPassword: 'Old-password#1',
      newPassword: 'New-password#2',
      confirmPassword: 'New-password#2',
    });
    component.changePassword();
    expect(session.changePassword).toHaveBeenCalledWith('Old-password#1', 'New-password#2');
    expect(component.newPasswordForm.getRawValue().newPassword).toBe('');
    expect(component.message()).toContain('perangkat lain');
  });
  it('shows a rejected current password and clears only that field', () => {
    session.changePassword.mockReturnValue(
      throwError(() => ({ status: 400, error: { message: 'Password saat ini tidak sesuai.' } })),
    );
    component.newPasswordForm.setValue({
      currentPassword: 'Wrong#1aaa',
      newPassword: 'New-password#2',
      confirmPassword: 'New-password#2',
    });
    component.changePassword();
    expect(component.error()).toBe('Password saat ini tidak sesuai.');
    expect(component.newPasswordForm.getRawValue()).toEqual({
      currentPassword: '',
      newPassword: 'New-password#2',
      confirmPassword: 'New-password#2',
    });
  });
  it('shows status without enrolling automatically', () => {
    expect(mfa.setup).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Belum aktif');
  });
  it('validates the password and clears it after starting enrollment', () => {
    component.startSetup();
    expect(mfa.setup).not.toHaveBeenCalled();
    mfa.setup.mockReturnValue(
      of({
        secret: 'public-unit-fixture',
        qrCodeDataUrl: 'data:image/png;base64,',
        expiresAt: '2026-10-07T12:00:00Z',
      }),
    );
    component.passwordForm.setValue({ password: 'unit passphrase' });
    component.startSetup();
    expect(component.passwordForm.controls.password.value).toBe('');
    expect(component.setup()?.secret).toBe('public-unit-fixture');
  });
  it('clears the enrollment secret after activation and keeps recovery codes only in page memory', () => {
    component.setup.set({ secret: 'public-unit-fixture', qrCodeDataUrl: '', expiresAt: '' });
    const enabled = { ...user, mfaEnabled: true };
    mfa.confirm.mockReturnValue(
      of({ enabled: true, user: enabled, recoveryCodes: ['public-recovery-fixture'] }),
    );
    component.confirmForm.setValue({ code: '123456' });
    component.confirm();
    expect(component.setup()).toBeNull();
    expect(session.updateSecurityUser).toHaveBeenCalledWith(enabled);
    expect(component.recoveryCodes()).toEqual(['public-recovery-fixture']);
    component.acknowledgeCodes();
    expect(component.recoveryCodes()).toEqual([]);
  });
  it('does not accept invalid factor shape or expose success when the API fails', () => {
    component.setup.set({ secret: 'public-unit-fixture', qrCodeDataUrl: '', expiresAt: '' });
    component.confirmForm.setValue({ code: '1' });
    component.confirm();
    expect(mfa.confirm).not.toHaveBeenCalled();
    mfa.confirm.mockReturnValue(throwError(() => new Error('failure')));
    component.confirmForm.setValue({ code: '123456' });
    component.confirm();
    expect(component.error()).toBeTruthy();
    expect(component.message()).toBeNull();
    expect(component.busy()).toBe(false);
  });
  it('hides disabling when Admin MFA is required', () => {
    component.status.set({ enabled: true, required: true, recoveryCodesRemaining: 10 });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Nonaktifkan autentikator');
  });
  it('requires password and factor to disable or regenerate', () => {
    component.action.set('recovery');
    component.change();
    expect(mfa.change).not.toHaveBeenCalled();
    mfa.change.mockReturnValue(of({ enabled: true, recoveryCodes: ['public-recovery-fixture'] }));
    component.changeForm.setValue({ password: 'unit passphrase', code: '123456' });
    component.change();
    expect(mfa.change).toHaveBeenCalledTimes(1);
    expect(mfa.change).toHaveBeenCalledWith('unit passphrase', '123456', false);
    expect(component.changeForm.controls.password.value).toBe('');
  });
  it('warns before losing unsaved recovery codes and does not warn after acknowledgment', () => {
    component.recoveryCodes.set(['public-recovery-fixture']);
    jest.spyOn(window, 'confirm').mockReset().mockReturnValue(false);
    expect(component.canLeave()).toBe(false);
    const event = new Event('beforeunload', { cancelable: true }) as BeforeUnloadEvent;
    component.beforeUnload(event);
    expect(event.defaultPrevented).toBe(true);
    component.acknowledgeCodes();
    expect(component.canLeave()).toBe(true);
  });

  for (const sessionMode of ['guest'] as const) {
    it(`does not request MFA state for a ${sessionMode} session`, () => {
      fixture.destroy();
      mode.set(sessionMode);
      mfa.status.mockClear();
      fixture = TestBed.createComponent(AccountSecurityPage);
      fixture.detectChanges();
      expect(mfa.status).not.toHaveBeenCalled();
      expect(fixture.componentInstance.status()).toBeNull();
      expect(fixture.componentInstance.busy()).toBe(false);
      expect(fixture.nativeElement.textContent).toContain('Masuk dengan akun Anda');
    });
  }

  it('stops loading and does not expose backend details when MFA status fails', () => {
    fixture.destroy();
    mfa.status.mockReturnValue(
      throwError(() => ({ status: 503, error: { message: 'private-status-detail' } })),
    );
    fixture = TestBed.createComponent(AccountSecurityPage);
    fixture.detectChanges();
    expect(fixture.componentInstance.busy()).toBe(false);
    expect(fixture.componentInstance.status()).toBeNull();
    expect(fixture.componentInstance.error()).toContain('Status keamanan belum dapat dimuat');
    expect(fixture.nativeElement.textContent).not.toContain('private-status-detail');
    expect(mfa.setup).not.toHaveBeenCalled();
  });

  it('requires loaded status before starting enrollment', () => {
    component.status.set(null);
    component.passwordForm.setValue({ password: 'public-unit-passphrase' });
    component.startSetup();
    expect(mfa.setup).not.toHaveBeenCalled();
    expect(component.passwordForm.touched).toBe(true);
  });

  it('sends enrollment only once while pending and clears old feedback', () => {
    const pending = new Subject<MfaSetup>();
    mfa.setup.mockReturnValue(pending);
    component.passwordForm.setValue({ password: 'public-unit-passphrase' });
    component.error.set('Previous failure');
    component.message.set('Previous success');
    component.startSetup();
    component.startSetup();
    expect(mfa.setup).toHaveBeenCalledTimes(1);
    expect(mfa.setup).toHaveBeenCalledWith('public-unit-passphrase');
    expect(component.busy()).toBe(true);
    expect(component.error()).toBeNull();
    expect(component.message()).toBeNull();
    pending.next({
      secret: 'public-pending-fixture',
      qrCodeDataUrl: '',
      expiresAt: '2030-01-01T00:00:00Z',
    });
    pending.complete();
    expect(component.busy()).toBe(false);
    expect(component.passwordForm.controls.password.value).toBe('');
  });

  it('does not accept an enrollment secret when password confirmation fails', () => {
    mfa.setup.mockReturnValue(
      throwError(() => ({ status: 401, error: { message: 'private-password-detail' } })),
    );
    component.passwordForm.setValue({ password: 'public-unit-passphrase' });
    component.startSetup();
    expect(component.setup()).toBeNull();
    expect(component.busy()).toBe(false);
    expect(component.error()).toBe('Konfirmasi password gagal atau layanan belum tersedia.');
    expect(component.error()).not.toContain('private-password-detail');
    expect(session.updateSecurityUser).not.toHaveBeenCalled();
  });

  it('blocks duplicate confirmation and permits retry with a new factor after rejection', () => {
    const pending = new Subject<MfaChange>();
    component.setup.set({ secret: 'public-unit-fixture', qrCodeDataUrl: '', expiresAt: '' });
    mfa.confirm.mockReturnValue(pending);
    component.confirmForm.setValue({ code: '123456' });
    component.confirm();
    component.confirm();
    expect(mfa.confirm).toHaveBeenCalledTimes(1);
    pending.error({ status: 401, error: { message: 'private-factor-detail' } });
    expect(component.confirmForm.controls.code.value).toBe('');
    expect(component.setup()?.secret).toBe('public-unit-fixture');
    expect(component.busy()).toBe(false);
    expect(component.error()).not.toContain('private-factor-detail');
    expect(session.updateSecurityUser).not.toHaveBeenCalled();
    mfa.confirm.mockReturnValue(of({ enabled: true, recoveryCodes: ['public-recovery-fixture'] }));
    component.confirmForm.setValue({ code: '654321' });
    component.confirm();
    expect(mfa.confirm).toHaveBeenCalledTimes(2);
    expect(mfa.confirm).toHaveBeenLastCalledWith('654321');
    expect(component.setup()).toBeNull();
    expect(component.error()).toBeNull();
  });

  it('requires an explicit action even if the password and factor are valid', () => {
    component.changeForm.setValue({ password: 'public-unit-passphrase', code: '123456' });
    component.change();
    expect(mfa.change).not.toHaveBeenCalled();
    expect(component.changeForm.touched).toBe(true);
  });

  it('keeps MFA enabled after failed disabling and permits an explicit retry', () => {
    const pending = new Subject<MfaChange>();
    component.status.set({ enabled: true, required: false, recoveryCodesRemaining: 3 });
    component.action.set('disable');
    component.changeForm.setValue({ password: 'public-unit-passphrase', code: '123456' });
    mfa.change.mockReturnValue(pending);
    component.change();
    component.change();
    expect(mfa.change).toHaveBeenCalledTimes(1);
    expect(mfa.change).toHaveBeenCalledWith('public-unit-passphrase', '123456', true);
    pending.error({ status: 401, error: { message: 'private-disable-detail' } });
    expect(component.status()?.enabled).toBe(true);
    expect(component.action()).toBe('disable');
    expect(component.changeForm.controls.code.value).toBe('');
    expect(component.message()).toBeNull();
    expect(component.busy()).toBe(false);
    expect(component.error()).not.toContain('private-disable-detail');
    mfa.change.mockReturnValue(of({ enabled: false, user: { ...user, mfaEnabled: false } }));
    component.changeForm.controls.code.setValue('654321');
    component.change();
    expect(mfa.change).toHaveBeenCalledTimes(2);
    expect(component.status()?.enabled).toBe(false);
    expect(component.action()).toBeNull();
    expect(component.changeForm.getRawValue()).toEqual({ password: '', code: '' });
    expect(component.recoveryCodes()).toEqual([]);
    expect(component.message()).toContain('dinonaktifkan');
  });

  it('preserves required MFA and asks to save newly generated recovery codes again', () => {
    component.status.set({ enabled: true, required: true, recoveryCodesRemaining: 3 });
    component.codesSaved.set(true);
    component.action.set('recovery');
    component.changeForm.setValue({
      password: 'public-unit-passphrase',
      code: 'aaaaaaaa-bbbbbbbb-cccccccc-dddddddd',
    });
    mfa.change.mockReturnValue(
      of({ enabled: true, recoveryCodes: ['public-new-recovery-fixture'] }),
    );
    component.change();
    expect(mfa.change).toHaveBeenCalledWith(
      'public-unit-passphrase',
      'aaaaaaaa-bbbbbbbb-cccccccc-dddddddd',
      false,
    );
    expect(component.status()).toEqual({
      enabled: true,
      required: true,
      recoveryCodesRemaining: 1,
    });
    expect(component.codesSaved()).toBe(false);
    expect(component.recoveryCodes()).toEqual(['public-new-recovery-fixture']);
    expect(session.updateSecurityUser).not.toHaveBeenCalled();
  });

  it('keeps password inputs collapsed initially and reveals drawers with independent toggles', () => {
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('#current-password')).toBeNull();
    expect(element.querySelector('#mfa-password')).toBeNull();

    const changePwdBtn = Array.from(element.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Ganti password'),
    );
    changePwdBtn?.click();
    fixture.detectChanges();

    const currentInput = element.querySelector<HTMLInputElement>('#current-password');
    const newInput = element.querySelector<HTMLInputElement>('#new-password');
    const confirmInput = element.querySelector<HTMLInputElement>('#confirm-password');

    expect(currentInput?.type).toBe('password');
    expect(newInput?.type).toBe('password');
    expect(confirmInput?.type).toBe('password');

    element.querySelector<HTMLButtonElement>('[aria-label="Tampilkan password baru"]')?.click();
    fixture.detectChanges();

    expect(component.newPasswordVisible()).toBe(true);
    expect(newInput?.type).toBe('text');
    expect(currentInput?.type).toBe('password');
    expect(confirmInput?.type).toBe('password');

    newInput!.value = 'Aman123!';
    newInput!.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(element.querySelectorAll('app-password-requirements [data-met="true"]')).toHaveLength(3);

    const activateMfaBtn = Array.from(element.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Aktifkan',
    );
    activateMfaBtn?.click();
    fixture.detectChanges();

    const mfaInput = element.querySelector<HTMLInputElement>('#mfa-password');
    expect(mfaInput?.type).toBe('password');
    expect(element.querySelector('#current-password')).toBeNull();
  });

  it('shows role-appropriate Account Settings navigation, hero progress, and settings rows', () => {
    const element = fixture.nativeElement as HTMLElement;
    const adminNavLinks = Array.from(element.querySelectorAll('.account-settings-nav a'));
    expect(adminNavLinks).toHaveLength(2);
    expect(element.textContent).not.toContain('Verifikasi identitas (KYC)');
    expect(element.querySelector('.hero-score')?.textContent).toContain('0 dari 2 langkah');

    sessionUser.set({
      ...user,
      roles: ['BUYER'],
      emailVerifiedAt: null,
      verificationStatus: 'REJECTED',
    });
    fixture.detectChanges();

    const buyerNavLinks = Array.from(element.querySelectorAll('.account-settings-nav a'));
    expect(buyerNavLinks).toHaveLength(3);
    expect(element.querySelector('.account-settings-nav')?.textContent).toContain('Verifikasi KYC');
    expect(element.querySelector('.hero-score')?.textContent).toContain('0 dari 3 langkah');
    expect(element.querySelector('.settings-list')?.textContent).toContain('Perlu perbaikan');
  });
});
