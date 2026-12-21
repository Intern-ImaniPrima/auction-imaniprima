import { Component, computed, inject, input } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { SessionService } from '../../core/session.service';
import { AppIcon } from '../icon/icon';

@Component({
  selector: 'app-account-settings-nav',
  imports: [RouterLink, RouterLinkActive, AppIcon],
  template: `
    @if (!locked() && session.mode() === 'api') {
      <nav class="account-settings-nav" aria-label="Pengaturan akun dan verifikasi">
        <a
          routerLink="/account/security"
          routerLinkActive="active"
          [routerLinkActiveOptions]="{ exact: true }"
        >
          <svg iconShieldCheck size="18"></svg>
          <span>Keamanan akun</span>
        </a>
        <a
          routerLink="/account/email-verification"
          routerLinkActive="active"
          [routerLinkActiveOptions]="{ exact: true }"
        >
          <svg iconMailOpen size="18"></svg>
          <span>Verifikasi email</span>
          <span
            class="nav-dot"
            [class.verified]="emailVerified()"
            [attr.aria-label]="emailVerified() ? 'Terverifikasi' : 'Belum terverifikasi'"
          ></span>
        </a>
        @if (!isAdmin()) {
          <a
            routerLink="/verifications"
            routerLinkActive="active"
            [routerLinkActiveOptions]="{ exact: true }"
          >
            <svg iconIdCard size="18"></svg>
            <span>Verifikasi {{ isSeller() ? 'KYB' : 'KYC' }}</span>
            <span
              class="nav-dot"
              [class.verified]="verificationStatus() === 'VERIFIED'"
              [class.rejected]="verificationStatus() === 'REJECTED'"
              [attr.aria-label]="verificationStatusLabel()"
            ></span>
          </a>
        }
      </nav>
    }
  `,
  styles: `
    :host {
      display: block;
      min-width: 0;
    }

    :host-context(.app-shell) .account-settings-nav {
      display: none;
    }

    .account-settings-nav {
      display: flex;
      flex-wrap: nowrap;
      align-items: center;
      gap: 8px;
      margin: 0 0 var(--space-5);
      padding: 6px;
      border: 1px solid var(--color-border);
      border-radius: var(--radius-md);
      background: var(--color-surface);
      overflow-x: auto;
      scrollbar-width: thin;
    }

    a {
      flex: 0 0 auto;
      min-height: 44px;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 14px;
      border-radius: var(--radius-sm);
      color: var(--color-text-secondary);
      font-size: var(--text-md);
      font-weight: var(--weight-semibold);
      text-decoration: none;
      white-space: nowrap;
      transition:
        background-color 150ms ease,
        color 150ms ease;
    }

    a:hover {
      background: var(--color-surface-muted);
      color: var(--color-text);
    }

    a.active {
      background: var(--color-brand-soft);
      color: var(--color-brand-text);
    }

    .nav-dot {
      width: 8px;
      height: 8px;
      flex: 0 0 8px;
      border-radius: var(--radius-pill);
      background: var(--color-warning-text);
    }

    .nav-dot.verified {
      background: var(--color-success);
    }

    .nav-dot.rejected {
      background: var(--color-danger);
    }
  `,
})
export class AccountSettingsNav {
  readonly session = inject(SessionService);
  readonly locked = input(false);

  readonly isAdmin = computed(() => this.session.user().roles.includes('ADMIN'));
  readonly isSeller = computed(() => this.session.user().roles.includes('VENDOR'));
  readonly emailVerified = computed(() => Boolean(this.session.user().emailVerifiedAt));
  readonly verificationStatus = computed(() => this.session.user().verificationStatus);
  readonly verificationStatusLabel = computed(() => {
    switch (this.verificationStatus()) {
      case 'VERIFIED':
        return 'Terverifikasi';
      case 'PENDING':
        return 'Sedang ditinjau';
      case 'REJECTED':
        return 'Perlu perbaikan';
      default:
        return 'Belum diajukan';
    }
  });
}
