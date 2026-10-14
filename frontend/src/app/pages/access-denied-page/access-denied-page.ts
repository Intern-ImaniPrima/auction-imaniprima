import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideShieldAlert, LucideUserRound } from '@lucide/angular';

import { RoleName } from '../../core/models';
import { reportNavigationFailure } from '../../core/navigation-result';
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
  readonly error = signal<string | null>(null);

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
    this.error.set(null);
    this.session.logout().subscribe({
      next: () => {
        reportNavigationFailure(this.router.navigate(['/auth']), () => {
          this.error.set('Halaman masuk belum dapat dibuka. Muat ulang halaman untuk melanjutkan.');
        });
      },
      error: () => this.error.set('Logout belum berhasil. Periksa koneksi dan coba lagi.'),
    });
  }

  private parseRoles(value: string | null): RoleName[] {
    if (!value) {
      return [];
    }

    return value.split(',').filter(Boolean) as RoleName[];
  }
}
