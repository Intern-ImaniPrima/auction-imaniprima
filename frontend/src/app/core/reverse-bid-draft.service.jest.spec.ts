import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SessionService } from './session.service';
import { ReverseBidDraftService } from './reverse-bid-draft.service';

describe('Reverse bid navigation draft', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    jest.restoreAllMocks();
  });
  it('preserves terms but requires fresh confirmation after registration, never sharing accounts', () => {
    const user = signal({ id: 'seller-1' });
    TestBed.configureTestingModule({
      providers: [{ provide: SessionService, useValue: { user } }],
    });
    const drafts = TestBed.inject(ReverseBidDraftService);
    drafts.save('auction', 'category', {
      assetId: '',
      amount: 400000,
      notes: 'Termasuk operator',
      alternativeTime: true,
      offeredStartAt: '2099-10-20T09:17',
      offeredEndAt: '2099-10-20T17:30',
      confirmed: true,
    });
    TestBed.tick();
    drafts.selectAsset('auction', 'new-asset');
    expect(drafts.read('auction')?.value).toMatchObject({
      assetId: 'new-asset',
      amount: 400000,
      notes: 'Termasuk operator',
      confirmed: false,
    });
    expect(drafts.read('other-auction')).toBeNull();
    user.set({ id: 'seller-2' });
    expect(drafts.read('auction')).toBeNull();
  });
  it('expires abandoned drafts', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: SessionService, useValue: { user: signal({ id: 'seller' }) } }],
    });
    const drafts = TestBed.inject(ReverseBidDraftService);
    const now = jest.spyOn(Date, 'now').mockReturnValue(1);
    drafts.save('auction', 'category', {
      assetId: '',
      amount: 1,
      notes: '',
      alternativeTime: false,
      offeredStartAt: '',
      offeredEndAt: '',
      confirmed: false,
    });
    now.mockReturnValue(3 * 3600000);
    expect(drafts.read('auction')).toBeNull();
  });
});
