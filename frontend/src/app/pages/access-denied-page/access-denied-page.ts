import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideShieldAlert, LucideUserRound } from '@lucide/angular';

import { RoleName } from '../../core/models';
import { SessionService } from '../../core/session.service';

@Component({
  selector: 'app-access-denied-page',
  imports: [RouterLink, LucideArrowLeft, LucideShieldAlert, LucideUserRound],
  templateUrl: './access-denied-page.html',
  styleUrl: './access-denied-page.scss',
})
export class AccessDeniedPage {
  private readonly route = inject(ActivatedRoute);
  readonly session = inject(SessionService);

  readonly requiredRoles = computed(() =>
    this.parseRoles(this.route.snapshot.queryParamMap.get('required')),
  );
  readonly suggestedRoute = computed(() => {
    if (!this.session.isActiveSession()) return '/auth';
    if (this.session.hasRole('ADMIN')) return '/admin';
    if (this.session.hasRole('VENDOR')) return '/assets';
    if (this.session.hasRole('BUYER')) return '/rentals';
    return '/auth';
  });

  readonly suggestedLabel = computed(() => {
    if (!this.session.isActiveSession()) return 'Auth';
    if (this.session.hasRole('ADMIN')) return 'Admin Ops';
    if (this.session.hasRole('VENDOR')) return 'Assets';
    if (this.session.hasRole('BUYER')) return 'Sewa';
    return 'Auth';
  });

  readonly modeLabel = computed(() => {
    if (this.session.mode() === 'api') return 'API';
    if (this.session.mode() === 'demo') return 'Demo';
    return 'Guest';
  });

  private parseRoles(value: string | null): RoleName[] {
    if (!value) {
      return [];
    }

    return value.split(',').filter(Boolean) as RoleName[];
  }
}
