import { Component, computed, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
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
  private readonly router = inject(Router);
  readonly session = inject(SessionService);

  readonly requiredRoles = computed(() =>
    this.parseRoles(this.route.snapshot.queryParamMap.get('required')),
  );
  readonly suggestedRoute = computed(() => {
    if (!this.session.isActiveSession()) return '/auth';
    if (this.session.hasRole('ADMIN')) return '/admin';
    if (this.session.hasRole('VENDOR')) return '/dashboard';
    if (this.session.hasRole('BUYER')) return '/rentals';
    return '/auth';
  });

  readonly suggestedLabel = computed(() => {
    if (!this.session.isActiveSession()) return 'halaman masuk';
    if (this.session.hasRole('ADMIN')) return 'Operasional Admin';
    if (this.session.hasRole('VENDOR')) return 'Ringkasan Seller';
    if (this.session.hasRole('BUYER')) return 'Sewa Langsung';
    return 'halaman masuk';
  });

  readonly activeRolesLabel = computed(() =>
    this.session
      .user()
      .roles.map((role) => this.roleLabel(role))
      .join(', '),
  );
  readonly requiredRolesLabel = computed(() =>
    this.requiredRoles()
      .map((role) => this.roleLabel(role))
      .join(', '),
  );

  roleLabel(role: RoleName): string {
    return {
      BUYER: 'Buyer',
      VENDOR: 'Seller',
      ADMIN: 'Administrator',
    }[role];
  }

  changeSession(): void {
    this.session.logout().subscribe(() => this.router.navigate(['/auth']));
  }

  private parseRoles(value: string | null): RoleName[] {
    if (!value) {
      return [];
    }

    return value.split(',').filter(Boolean) as RoleName[];
  }
}
