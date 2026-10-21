import { Injectable, inject } from '@angular/core';
import { ApiClientService } from './api-client.service';

export interface MarketplaceMember {
  id: string;
  name: string;
  role: 'BUYER' | 'VENDOR';
  verified: boolean;
  joinedAt: string;
}
export interface MemberListing {
  id: string;
  name: string;
  category: string;
  durationUnit: string;
  price: number | null;
  currency: string;
  image: string | null;
  hasAvailability: boolean;
}
export interface MemberProfile {
  member: MarketplaceMember;
  listings: { items: MemberListing[]; meta: { page: number; total: number; totalPages: number } };
}

@Injectable({ providedIn: 'root' })
export class MemberApiService {
  private readonly api = inject(ApiClientService);
  get(id: string, page = 1, query = '') {
    const params = new URLSearchParams({ page: String(page), q: query });
    return this.api.get<MemberProfile>(`/members/${encodeURIComponent(id)}?${params}`);
  }
}
