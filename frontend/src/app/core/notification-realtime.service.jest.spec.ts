import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import type { io, Socket } from 'socket.io-client';
import { environment } from '../../environments/environment';
import { ApiClientService } from './api-client.service';
import { ChatApiService } from './chat-api.service';
import { FinanceApiService } from './finance-api.service';
import { Notification, PageResult, User } from './models';
import { NotificationApiService } from './notification-api.service';
import {
  NOTIFICATION_SOCKET_LOADER,
  NotificationRealtimeService,
} from './notification-realtime.service';
import { SessionMode, SessionService } from './session.service';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}

function user(id = 'buyer-one'): User {
  return {
    id,
    name: 'Buyer Fixture',
    email: `${id}@example.test`,
    roles: ['BUYER'],
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
  };
}

function result(total: number): PageResult<Notification> {
  return { items: [], meta: { page: 1, limit: 1, total, totalPages: total ? total : 0 } };
}

class SocketFixture {
  readonly handlers = new Map<string, (value?: unknown) => void>();
  readonly on = jest
    .fn<(event: string, handler: (value?: unknown) => void) => SocketFixture>()
    .mockName('on')
    .mockImplementation((event, handler) => {
      this.handlers.set(event, handler);
      return this;
    });
  readonly removeAllListeners = jest
    .fn()
    .mockName('removeAllListeners')
    .mockImplementation(() => {
      this.handlers.clear();
      return this;
    });
  readonly disconnect = jest.fn().mockName('disconnect');

  emit(event: string, value?: unknown) {
    this.handlers.get(event)?.(value);
  }
}

describe('NotificationRealtimeService lazy connection lifecycle', () => {
  let service: NotificationRealtimeService;
  let mode: ReturnType<typeof signal<SessionMode>>;
  let actor: ReturnType<typeof signal<User>>;
  let token: ReturnType<typeof signal<string | null>>;
  let socket: SocketFixture;
  let createSocket: jest.Mock<typeof io>;
  let loads: ReturnType<typeof deferred<typeof io>>[];
  let counts: Subject<PageResult<Notification>>[];
  let loader: jest.Mock;
  let list: jest.Mock;
  let chatCounts: Subject<{ unread: number }>[];

  beforeEach(() => {
    mode = signal<SessionMode>('guest');
    actor = signal(user());
    token = signal<string | null>(null);
    socket = new SocketFixture();
    createSocket = jest
      .fn<typeof io>()
      .mockName('io')
      .mockReturnValue(socket as unknown as Socket);
    loads = [];
    counts = [];
    chatCounts = [];
    loader = jest
      .fn()
      .mockName('loader')
      .mockImplementation(() => {
        const pending = deferred<typeof io>();
        loads.push(pending);
        return pending.promise;
      });
    list = jest
      .fn()
      .mockName('list')
      .mockImplementation(() => {
        const pending = new Subject<PageResult<Notification>>();
        counts.push(pending);
        return pending.asObservable();
      });
    TestBed.configureTestingModule({
      providers: [
        { provide: SessionService, useValue: { mode, user: actor } },
        { provide: ApiClientService, useValue: { getAccessToken: token } },
        { provide: NotificationApiService, useValue: { listMyNotifications: list } },
        {
          provide: ChatApiService,
          useValue: {
            unreadCount: () => {
              const count = new Subject<{ unread: number }>();
              chatCounts.push(count);
              return count.asObservable();
            },
          },
        },
        { provide: NOTIFICATION_SOCKET_LOADER, useValue: loader },
      ],
    });
    service = TestBed.inject(NotificationRealtimeService);
    TestBed.tick();
  });

  function activate(id = 'buyer-one', accessToken = 'fixture-token-one') {
    mode.set('api');
    actor.set(user(id));
    token.set(accessToken);
    TestBed.tick();
  }

  async function loaded(index = 0) {
    loads[index].resolve(createSocket as unknown as typeof io);
    await loads[index].promise;
    await Promise.resolve();
  }

  function notification(): Notification {
    return {
      id: 'notification-fixture',
      userId: actor().id,
      type: 'PAYMENT_SUCCEEDED',
      title: 'Pesanan masuk',
      message: 'Ada pesanan baru.',
      readAt: null,
      createdAt: '2026-10-12T00:00:00Z',
    };
  }

  it('does not load realtime or request unread counts for guest sessions', () => {
    service.refreshUnreadCount();
    token.set('not-an-api-session');
    TestBed.tick();
    service.refreshUnreadCount();
    expect(loader).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    expect(chatCounts).toHaveLength(0);
  });

  it('ignores an unread chat response from a previous account', () => {
    activate();
    const previous = chatCounts[0];
    activate('buyer-two', 'fixture-two');
    previous.next({ unread: 99 });
    expect(service.unreadChatCount()).toBe(0);
    chatCounts.at(-1)!.next({ unread: 2 });
    expect(service.unreadChatCount()).toBe(2);
    mode.set('guest');
    token.set(null);
    TestBed.tick();
    expect(service.unreadChatCount()).toBe(0);
  });

  it('refreshes chat counts after realtime invalidation without exposing text in the event', async () => {
    activate();
    await loaded();
    socket.emit('chat:changed', { conversationId: 'room' });
    chatCounts.at(-1)!.next({ unread: 3 });
    expect(service.unreadChatCount()).toBe(3);
    expect(service.chatChange()?.conversationId).toBe('room');
  });

  it('does not load realtime for an API session without an access token', () => {
    mode.set('api');
    TestBed.tick();
    expect(loader).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it('does not load realtime while MFA enrollment is required', () => {
    mode.set('api');
    token.set('fixture-token');
    actor.set({ ...user(), mfaEnrollmentRequired: true });
    TestBed.tick();
    service.refreshUnreadCount();
    expect(loader).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it('loads on authentication and connects with the current token only after the chunk resolves', async () => {
    activate();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(createSocket).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledWith({ read: 'UNREAD', limit: 1 });
    await loaded();
    expect(createSocket).toHaveBeenCalledTimes(1);
    expect(createSocket).toHaveBeenCalledWith(
      new URL(environment.apiBaseUrl, window.location.origin).origin,
      { auth: { token: 'fixture-token-one' }, transports: ['websocket'] },
    );
    socket.emit('connect');
    expect(service.connected()).toBe(true);
    socket.emit('disconnect');
    expect(service.connected()).toBe(false);
  });

  it('does not duplicate a pending or reconnecting socket for the same session', async () => {
    activate();
    actor.set({ ...actor(), name: 'Updated profile' });
    TestBed.tick();
    expect(loader).toHaveBeenCalledTimes(1);
    await loaded();
    socket.emit('disconnect');
    actor.set({ ...actor(), name: 'Another update' });
    TestBed.tick();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(createSocket).toHaveBeenCalledTimes(1);
  });

  it('ignores a chunk that resolves after logout', async () => {
    activate();
    mode.set('guest');
    token.set(null);
    TestBed.tick();
    await loaded();
    expect(createSocket).not.toHaveBeenCalled();
    expect(service.unreadCount()).toBe(0);
  });

  it('rejects a stale chunk even before the session effect has flushed', async () => {
    activate();
    token.set('rotated-before-effect');
    await loaded();
    expect(createSocket).not.toHaveBeenCalled();
    TestBed.tick();
    await loaded(1);
    expect(createSocket.mock.calls.at(-1)![1]?.auth).toEqual({
      token: 'rotated-before-effect',
    });
  });

  it('connects only the newest session when pending imports resolve out of order', async () => {
    activate();
    activate('buyer-two', 'fixture-token-two');
    await loaded(1);
    await loaded(0);
    expect(createSocket).toHaveBeenCalledTimes(1);
    expect(createSocket.mock.calls.at(-1)![1]?.auth).toEqual({ token: 'fixture-token-two' });
  });

  it('replaces a session even if another account is given the same token', async () => {
    activate();
    await loaded();
    activate('buyer-two');
    expect(socket.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    await loaded(1);
    expect(createSocket).toHaveBeenCalledTimes(2);
  });

  it('handles load failure without breaking HTTP notification counts and retries on a new session', async () => {
    activate();
    loads[0].reject(new Error('private chunk error'));
    await Promise.resolve();
    await Promise.resolve();
    counts[0].next(result(4));
    expect(service.connected()).toBe(false);
    expect(service.unreadCount()).toBe(4);
    activate('buyer-one', 'refreshed-fixture-token');
    await loaded(1);
    expect(createSocket).toHaveBeenCalledTimes(1);
  });

  it('handles a socket factory failure without an unhandled rejection', async () => {
    activate();
    createSocket.mockImplementation(() => {
      throw new Error('private socket error');
    });
    await loaded();
    expect(service.connected()).toBe(false);
    expect(service.latestNotification()).toBeNull();
  });

  it('maintains notification, read, and read-all state on the active socket', async () => {
    activate();
    await loaded();
    counts[0].next(result(2));
    const item = notification();
    socket.emit('notifications:new', item);
    expect(service.latestNotification()).toEqual(item);
    counts.at(-1)!.next(result(3));
    expect(service.unreadCount()).toBe(3);
    socket.emit('notifications:read', item);
    expect(service.latestReadNotification()).toEqual(item);
    counts.at(-1)!.next(result(2));
    expect(service.unreadCount()).toBe(2);
    const all = { readAt: '2026-10-12T00:01:00Z', updatedCount: 2 };
    socket.emit('notifications:read-all', all);
    expect(service.latestReadAll()).toEqual(all);
    counts.at(-1)!.next(result(0));
    expect(service.unreadCount()).toBe(0);
    socket.emit('notifications:read', item);
    counts.at(-1)!.next(result(0));
    expect(service.unreadCount()).toBe(0);
  });

  it('clears account state and rejects late socket events after logout', async () => {
    activate();
    await loaded();
    const oldConnect = socket.handlers.get('connect')!;
    const oldNew = socket.handlers.get('notifications:new')!;
    socket.emit('notifications:new', notification());
    mode.set('guest');
    token.set(null);
    TestBed.tick();
    oldConnect();
    oldNew(notification());
    expect(socket.removeAllListeners).toHaveBeenCalled();
    expect(socket.disconnect).toHaveBeenCalled();
    expect(service.connected()).toBe(false);
    expect(service.latestNotification()).toBeNull();
    expect(service.unreadCount()).toBe(0);
  });

  it('invalidates wallet on a live amendment answer but ignores events from a logged-out session', async () => {
    const finance = TestBed.inject(FinanceApiService);
    activate();
    await loaded();
    const oldNew = socket.handlers.get('notifications:new')!;
    socket.emit('notifications:new', { ...notification(), type: 'RENTAL_CHANGE_ANSWERED' });
    expect(finance.walletRevision()).toBe(1);
    mode.set('guest');
    token.set(null);
    TestBed.tick();
    oldNew({ ...notification(), type: 'RENTAL_CHANGE_ANSWERED' });
    expect(finance.walletRevision()).toBe(1);
  });

  it('rereads the balance when a Reverse order completes and may have returned a deposit', async () => {
    const finance = TestBed.inject(FinanceApiService);
    activate();
    await loaded();
    socket.emit('notifications:new', { ...notification(), type: 'ORDER_COMPLETED' });
    expect(finance.walletRevision()).toBe(1);
    socket.emit('notifications:new', { ...notification(), type: 'ORDER_ACKNOWLEDGED' });
    expect(finance.walletRevision()).toBe(1);
  });

  it('ignores unread responses and errors from another session', () => {
    activate();
    activate('buyer-two', 'fixture-token-two');
    counts[1].next(result(7));
    counts[0].next(result(99));
    counts[0].error(new Error('old-account request failed'));
    expect(service.unreadCount()).toBe(7);
  });

  it('ignores an older count request when two refreshes finish out of order', () => {
    activate();
    service.refreshUnreadCount();
    counts[1].next(result(6));
    counts[0].next(result(20));
    expect(service.unreadCount()).toBe(6);
    counts[1].error(new Error('current request failed'));
    expect(service.unreadCount()).toBe(6);
  });

  it('does not create a socket after the injector is destroyed during loading', async () => {
    activate();
    TestBed.resetTestingModule();
    await loaded();
    expect(createSocket).not.toHaveBeenCalled();
    expect(counts[0].observed).toBe(false);
  });

  it('disconnects the active socket and removes listeners when the injector is destroyed', async () => {
    activate();
    await loaded();
    socket.emit('connect');
    TestBed.resetTestingModule();
    expect(socket.removeAllListeners).toHaveBeenCalledTimes(1);
    expect(socket.disconnect).toHaveBeenCalledTimes(1);
    expect(service.connected()).toBe(false);
    expect(counts[0].observed).toBe(false);
  });
});
