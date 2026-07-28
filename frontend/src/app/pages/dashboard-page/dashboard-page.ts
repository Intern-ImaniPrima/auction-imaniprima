import { Component, computed, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  LucideActivity,
  LucideArrowRight,
  LucideBellRing,
  LucideBoxes,
  LucideCalendarDays,
  LucideClipboardList,
  LucideGavel,
  LucideHandshake,
  LucideShieldCheck,
  LucideWalletCards
} from '@lucide/angular';

import { SessionService } from '../../core/session.service';
import { WorkspaceStoreService } from '../../core/workspace-store.service';

@Component({
  selector: 'app-dashboard-page',
  imports: [
    DatePipe,
    RouterLink,
    LucideActivity,
    LucideArrowRight,
    LucideBellRing,
    LucideBoxes,
    LucideCalendarDays,
    LucideClipboardList,
    LucideGavel,
    LucideHandshake,
    LucideShieldCheck,
    LucideWalletCards
  ],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss'
})
export class DashboardPage {
  readonly session = inject(SessionService);
  readonly store = inject(WorkspaceStoreService);
  readonly recentAuctions = computed(() => this.store.auctions().slice(0, 5));
  readonly recentAssets = computed(() => this.store.assets().slice(0, 4));
}
