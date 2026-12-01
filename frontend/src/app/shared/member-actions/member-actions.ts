import { Component, Input, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppIcon } from '../icon/icon';
import { SessionService } from '../../core/session.service';

@Component({
  selector: 'app-member-actions',
  imports: [RouterLink, AppIcon],
  template: `
    @if (memberId) {
      <div class="member-actions" [class.compact]="compact">
        @if (compact) {
          <a class="profile-link" [routerLink]="['/members', memberId]">Lihat profil</a>
        } @else if (showProfile) {
          <a class="profile-link" [routerLink]="['/members', memberId]">
            <span class="avatar" aria-hidden="true">{{ initials() }}</span>
            <span class="identity">
              <strong>{{ name || 'Profil member' }}</strong>
              <small>
                Lihat profil
                @if (verified) {
                  <span class="verified"><svg iconVerifiedBadge size="13"></svg>Terverifikasi</span>
                }
              </small>
            </span>
          </a>
        }
        @if (canChat()) {
          <a
            class="chat-link"
            routerLink="/chat"
            [queryParams]="{
              member: memberId,
              listing: orderRef ? null : listingId,
              order: orderRef || null,
            }"
            ><svg iconChat3 size="16"></svg>Chat</a
          >
        }
      </div>
    }
  `,
  styles: `
    .member-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--space-2);
      align-items: center;
      margin: var(--space-3) 0;
    }
    a {
      min-height: 40px;
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      border: 1px solid var(--color-border-strong);
      border-radius: var(--radius-md);
      background: var(--color-surface);
      color: var(--color-brand-text);
      font-size: var(--text-sm);
      font-weight: var(--weight-semibold);
      text-decoration: none;
    }
    a:hover {
      border-color: var(--color-brand);
      background: var(--color-brand-soft);
    }
    .profile-link {
      min-width: 0;
      padding: var(--space-2) var(--space-4) var(--space-2) var(--space-2);
      color: var(--color-text);
    }
    .chat-link {
      padding: 0 var(--space-3);
    }
    .avatar {
      width: 36px;
      height: 36px;
      flex: 0 0 auto;
      display: grid;
      place-items: center;
      border-radius: 50%;
      background: var(--color-brand);
      color: var(--color-text-inverse);
      font-size: var(--text-sm);
      font-weight: var(--weight-bold);
    }
    .identity {
      min-width: 0;
      display: grid;
      gap: 1px;
    }
    .identity strong {
      overflow: hidden;
      font-size: var(--text-md);
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .identity small {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--space-2);
      color: var(--color-text-secondary);
      font-size: var(--text-xs);
      font-weight: var(--weight-medium);
    }
    .compact a {
      min-height: 32px;
      padding: 0 var(--space-3);
      color: var(--color-brand-text);
    }
    .verified {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      color: var(--color-success-text);
      font-weight: var(--weight-semibold);
    }
  `,
})
export class MemberActions {
  readonly session = inject(SessionService);
  @Input() memberId: string | null | undefined;
  @Input() name: string | null | undefined;
  @Input() listingId: string | null | undefined;
  // "RENTAL_ORDER:<id>" or "AUCTION_ORDER:<id>": the chat opens with this order attached.
  @Input() orderRef: string | null | undefined;
  @Input() role: 'BUYER' | 'VENDOR' | undefined;
  @Input() showProfile = true;
  @Input() verified = false;
  // Plain profile and chat links, for places that already show the member's name.
  @Input() compact = false;

  initials(): string {
    const words = (this.name || '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return '?';
    return (words.length > 1 ? `${words[0][0]}${words[1][0]}` : words[0].slice(0, 2)).toUpperCase();
  }

  canChat(): boolean {
    const user = this.session.user();
    const roles = user.roles || [];
    return (
      user.id !== this.memberId &&
      roles.some((role) => role === 'BUYER' || role === 'VENDOR') &&
      !roles.includes('ADMIN') &&
      (!this.role || !roles.includes(this.role))
    );
  }
}
