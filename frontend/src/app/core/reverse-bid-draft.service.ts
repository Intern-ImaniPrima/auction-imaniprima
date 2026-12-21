import { Injectable, effect, inject } from '@angular/core';
import { SessionService } from './session.service';

export interface ReverseBidDraft {
  assetId: string;
  amount: number | null;
  /** Older saved drafts predate unit quantities. */
  quantity?: number;
  notes: string;
  alternativeTime: boolean;
  offeredStartAt: string;
  offeredEndAt: string;
  confirmed: boolean;
}

@Injectable({ providedIn: 'root' })
export class ReverseBidDraftService {
  private readonly session = inject(SessionService);
  private owner = '';
  private readonly drafts = new Map<
    string,
    {
      owner: string;
      categoryId: string;
      updatedAt: number;
      value: ReverseBidDraft;
    }
  >();

  constructor() {
    effect(() => {
      const owner = this.session.user().id;
      if (owner !== this.owner) this.drafts.clear();
      this.owner = owner;
    });
  }

  save(auctionId: string, categoryId: string, value: ReverseBidDraft): void {
    // In-memory only: notes never enter URLs or browser persistent storage.
    const owner = this.session.user().id;
    if (this.owner !== owner) this.drafts.clear();
    this.owner = owner;
    this.drafts.set(auctionId, {
      owner,
      categoryId,
      updatedAt: Date.now(),
      value: { ...value, confirmed: false },
    });
  }

  read(auctionId: string) {
    const draft = this.drafts.get(auctionId);
    if (
      !draft ||
      draft.owner !== this.session.user().id ||
      Date.now() - draft.updatedAt > 2 * 3600000
    ) {
      this.drafts.delete(auctionId);
      return null;
    }
    return { ...draft, value: { ...draft.value } };
  }

  selectAsset(auctionId: string, assetId: string): void {
    const draft = this.read(auctionId);
    if (draft) this.save(auctionId, draft.categoryId, { ...draft.value, assetId });
  }

  clear(auctionId: string): void {
    this.drafts.delete(auctionId);
  }
}
