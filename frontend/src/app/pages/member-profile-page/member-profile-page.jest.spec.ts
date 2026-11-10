import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { MemberApiService, MemberProfile } from '../../core/member-api.service';
import { SessionService } from '../../core/session.service';
import { MemberProfilePage } from './member-profile-page';

const BUYER_PROFILE: MemberProfile = {
  member: {
    id: 'buyer-1',
    name: 'Buyer Demo Satu',
    role: 'BUYER',
    verified: true,
    joinedAt: '2026-07-07T00:00:00.000Z',
  },
  listings: { items: [], meta: { page: 1, total: 0, totalPages: 0 } },
};

async function render(viewerId: string, profile: MemberProfile = BUYER_PROFILE) {
  const api = { get: jest.fn<MemberApiService['get']>().mockReturnValue(of(profile)) };
  await TestBed.configureTestingModule({
    imports: [MemberProfilePage],
    providers: [
      provideRouter([]),
      { provide: MemberApiService, useValue: api },
      {
        provide: ActivatedRoute,
        useValue: { paramMap: of(convertToParamMap({ id: profile.member.id })) },
      },
      {
        provide: SessionService,
        useValue: {
          user: signal({ id: viewerId, name: 'Viewer', roles: ['VENDOR'] }),
          hasRole: () => false,
        },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(MemberProfilePage);
  fixture.detectChanges();
  return fixture;
}

describe('MemberProfilePage', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('shows the account menu on the member own profile', async () => {
    const fixture = await render('buyer-1');
    const text = fixture.nativeElement.textContent;

    expect(fixture.nativeElement.querySelector('.avatar').textContent.trim()).toBe('BD');
    expect(text).toContain('Akun saya');
    expect(text).toContain('Kebutuhan saya');
    expect(text).not.toContain('Tentang buyer');
  });

  it('describes another buyer instead of showing their account menu', async () => {
    const fixture = await render('seller-9');
    const text = fixture.nativeElement.textContent;

    expect(text).toContain('Tentang buyer');
    expect(text).not.toContain('Akun saya');
  });

  it('builds role menus and readable membership length', async () => {
    const fixture = await render('buyer-1');
    const page = fixture.componentInstance;
    const now = new Date('2026-10-20T00:00:00.000Z');

    expect(page.accountMenu('VENDOR').map((item) => item.route)).toContain('/assets');
    expect(page.accountMenu('BUYER').map((item) => item.route)).toContain('/finance');
    expect(page.memberSince('2026-10-10T00:00:00.000Z', now)).toBe('Kurang dari sebulan');
    expect(page.memberSince('2026-07-07T00:00:00.000Z', now)).toBe('3 bulan');
    expect(page.memberSince('2025-04-01T00:00:00.000Z', now)).toBe('1 tahun 6 bulan');
  });
});
