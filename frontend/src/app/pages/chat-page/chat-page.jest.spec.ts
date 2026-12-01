import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import {
  ChatApiService,
  ChatConversation,
  ChatMessage,
  MessagePage,
} from '../../core/chat-api.service';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SessionService } from '../../core/session.service';
import { RentalApiService } from '../../core/rental-api.service';
import { SellerApiService } from '../../core/seller-api.service';
import { ChatPage } from './chat-page';

const conversation: ChatConversation = {
  id: 'room',
  member: {
    id: 'seller',
    name: 'Seller Melati',
    role: 'VENDOR',
    verified: true,
    joinedAt: '2026-01-01',
  },
  available: true,
  blocked: false,
  blockedByMe: false,
  unread: 0,
  lastMessage: null,
  lastMessageAt: '2026-10-19T03:00:00Z',
};
const message: ChatMessage = {
  id: 'message',
  conversationId: 'room',
  sequence: 1,
  senderId: 'buyer',
  clientMessageId: 'client',
  body: 'Halo',
  listingId: null,
  listingName: null,
  createdAt: '2026-10-19T03:00:00Z',
  readAt: null,
};

async function setup(query: Record<string, string> = {}) {
  const params = new BehaviorSubject(convertToParamMap({ id: 'room' }));
  const api = {
    list: jest
      .fn<ChatApiService['list']>()
      .mockReturnValue(
        of({ items: [conversation], unread: 0, meta: { page: 1, total: 1, totalPages: 1 } }),
      ),
    messages: jest
      .fn<ChatApiService['messages']>()
      .mockReturnValue(of({ conversation, items: [], nextBefore: null })),
    send: jest.fn<ChatApiService['send']>(),
    read: jest.fn<ChatApiService['read']>().mockReturnValue(of({})),
    block: jest.fn<ChatApiService['block']>(),
    start: jest.fn<ChatApiService['start']>(),
  };
  await TestBed.configureTestingModule({
    imports: [ChatPage],
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: { paramMap: params, queryParamMap: of(convertToParamMap(query)) },
      },
      { provide: ChatApiService, useValue: api },
      {
        provide: SessionService,
        useValue: { user: signal({ id: 'buyer' }), hasRole: (role: string) => role === 'BUYER' },
      },
      { provide: NotificationRealtimeService, useValue: { chatChange: signal(null) } },
      {
        provide: RentalApiService,
        useValue: { getAsset: () => throwError(() => new Error('not needed')) },
      },
      {
        provide: SellerApiService,
        useValue: { getListing: () => throwError(() => new Error('not needed')) },
      },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(ChatPage);
  fixture.detectChanges();
  return { fixture, page: fixture.componentInstance, api, params };
}

describe('Private chat UI', () => {
  it('requests unread filtering on the server and clears a recovered list error', async () => {
    const { page, api } = await setup();
    api.list.mockReturnValueOnce(throwError(() => new Error('offline')));
    page.setInboxFilter('UNREAD');
    expect(api.list).toHaveBeenLastCalledWith(1, '', true);
    expect(page.error()).toBeTruthy();
    page.loadList();
    expect(page.error()).toBe('');
  });

  it('does not erase a newer draft when the previous send is acknowledged', async () => {
    const { page, api } = await setup();
    const response = new Subject<ChatMessage>();
    api.send.mockReturnValue(response);
    page.draft.set('Pesan pertama');
    page.send(new Event('submit'));
    page.useQuickReply('Balasan singkat');
    expect(page.draft()).toBe('Pesan pertama');
    page.draft.set('Pesan berikutnya');
    response.next({ ...message, body: 'Pesan pertama' });
    response.complete();
    expect(page.draft()).toBe('Pesan berikutnya');
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });
  it('preserves the draft and retry identity after an uncertain send failure', async () => {
    const { page, api } = await setup();
    api.send
      .mockReturnValueOnce(throwError(() => ({ status: 0 })))
      .mockReturnValueOnce(of(message));
    page.draft.set('Halo');
    page.send(new Event('submit'));
    expect(page.draft()).toBe('Halo');
    expect(page.error()).toContain('belum terkirim');
    page.send(new Event('submit'));
    expect(api.send.mock.calls[0][1].clientMessageId).toBe(
      api.send.mock.calls[1][1].clientMessageId,
    );
    expect(page.draft()).toBe('');
    expect(page.messages()).toHaveLength(1);
  });
  it('sends a message about an order opened from the order page and links back to it', async () => {
    const orderId = '7f3c1a2e-0b4d-4c55-9e21-3a6f0c9d8b11';
    const { page, api, fixture } = await setup({
      order: `RENTAL_ORDER:${orderId}`,
      listing: 'ignored-listing',
    });
    expect(page.orderRef()).toEqual({ type: 'RENTAL_ORDER', id: orderId });
    expect(page.listingId()).toBeNull();
    api.send.mockReturnValue(
      of({ ...message, orderType: 'RENTAL_ORDER', orderId, orderLabel: 'Truk CDD Box' }),
    );
    page.draft.set('Soal pesanan ini');
    page.send(new Event('submit'));
    const payload = api.send.mock.calls[0][1];
    expect(payload.order).toEqual({ type: 'RENTAL_ORDER', id: orderId });
    expect(payload.listingId).toBeUndefined();
    expect(page.orderRef()).toBeNull();
    fixture.detectChanges();
    const card = fixture.nativeElement.querySelector('a.order-card') as HTMLAnchorElement;
    expect(card.textContent).toContain('Truk CDD Box');
    expect(card.getAttribute('href')).toBe(`/orders/rentals/${orderId}`);
  });
  it('ignores a malformed order reference', async () => {
    const { page } = await setup({ order: 'WALLET:abc' });
    expect(page.orderRef()).toBeNull();
  });
  it('ignores a 36-character string that is not a UUID', async () => {
    const { page } = await setup({ order: `RENTAL_ORDER:${'-'.repeat(36)}` });
    expect(page.orderRef()).toBeNull();
  });
  it('creates a new send identity when the order type changes after a failed send', async () => {
    const id = '7f3c1a2e-0b4d-4c55-9e21-3a6f0c9d8b11';
    const { page, api } = await setup({ order: `RENTAL_ORDER:${id}` });
    api.send.mockReturnValue(throwError(() => ({ status: 0 })));
    page.draft.set('Soal pesanan ini');
    page.send(new Event('submit'));
    page.orderRef.set({ type: 'AUCTION_ORDER', id });
    page.send(new Event('submit'));
    expect(api.send.mock.calls[1][1].clientMessageId).not.toBe(
      api.send.mock.calls[0][1].clientMessageId,
    );
    expect(api.send.mock.calls[1][1].order?.type).toBe('AUCTION_ORDER');
  });
  it('renders message markup as text and never executes HTML', async () => {
    const { fixture, page } = await setup();
    page.messages.set([{ ...message, body: '<img src=x onerror=alert(1)>' }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.bubble p').textContent).toContain('<img');
    expect(fixture.nativeElement.querySelector('.bubble p img')).toBeNull();
  });
  it('does not send into blocked or unavailable conversations', async () => {
    const { page, api } = await setup();
    page.conversation.set({ ...conversation, blocked: true });
    page.draft.set('Halo');
    page.send(new Event('submit'));
    page.conversation.set({ ...conversation, available: false });
    page.send(new Event('submit'));
    expect(api.send).not.toHaveBeenCalled();
  });
  it('does not mix a delayed send into a different conversation', async () => {
    const { page, api, params } = await setup();
    const response = new Subject<ChatMessage>();
    api.send.mockReturnValue(response);
    page.draft.set('Halo');
    page.send(new Event('submit'));
    params.next(convertToParamMap({ id: 'other-room' }));
    response.next(message);
    response.complete();
    expect(page.messages()).toEqual([]);
    expect(page.draft()).toBe('');
  });
  it('does not mix a delayed message fetch into a different conversation', async () => {
    const { page, api, params } = await setup();
    const response = new Subject<MessagePage>();
    api.messages.mockReturnValueOnce(response);
    page.loadMessages();
    params.next(convertToParamMap({ id: 'other-room' }));
    response.next({ conversation, items: [message], nextBefore: null });
    response.complete();
    expect(page.messages()).toEqual([]);
  });
  it('marks only a known received message read', async () => {
    const { page, api } = await setup();
    api.messages.mockReturnValue(
      of({
        conversation,
        items: [{ ...message, senderId: 'seller', sequence: 12 }],
        nextBefore: null,
      }),
    );
    page.loadMessages();
    page.loadMessages();
    expect(api.read).toHaveBeenCalledTimes(1);
    expect(api.read).toHaveBeenCalledWith('room', 12);
  });
  it('separates days, groups consecutive bubbles and marks the first unread message', async () => {
    const { page, fixture } = await setup();
    const at = (iso: string, id: string, senderId: string, sequence: number): ChatMessage => ({
      ...message,
      id,
      senderId,
      sequence,
      createdAt: iso,
    });
    page.firstUnreadId.set('c');
    page.messages.set([
      at('2026-10-19T03:00:00Z', 'a', 'buyer', 1),
      at('2026-10-19T03:01:00Z', 'b', 'buyer', 2),
      at('2026-10-20T03:00:00Z', 'c', 'seller', 3),
    ]);
    fixture.detectChanges();
    const kinds = page.timeline().map((item) => item.kind);
    expect(kinds).toEqual(['date', 'message', 'message', 'date', 'unread', 'message']);
    const bubbles = page.timeline().filter((item) => item.kind === 'message');
    expect(bubbles.map((item) => [item.groupStart, item.groupEnd])).toEqual([
      [true, false],
      [false, true],
      [true, true],
    ]);
    expect(fixture.nativeElement.querySelectorAll('.day-divider')).toHaveLength(2);
    expect(fixture.nativeElement.querySelector('.unread-divider')).not.toBeNull();
  });

  it('sends on Enter, keeps Shift+Enter for a new line and fills quick replies', async () => {
    const { page, api } = await setup();
    api.send.mockReturnValue(of(message));
    page.useQuickReply(page.quickReplies()[0]);
    expect(page.draft()).toBe('Halo, apakah jadwal ini masih tersedia?');
    page.composerKey(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true }));
    expect(api.send).not.toHaveBeenCalled();
    page.composerKey(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(api.send).toHaveBeenCalledTimes(1);
  });

  it('labels inbox times like a messaging app', async () => {
    const { page } = await setup();
    const now = Date.now();
    expect(page.listTime(new Date(now).toISOString())).toMatch(/^\d{2}[.:]\d{2}$/);
    expect(page.listTime(new Date(now - 86_400_000).toISOString())).toBe('Kemarin');
    expect(page.listTime('2020-01-05T03:00:00Z')).toBe('05/01/20');
  });
});
