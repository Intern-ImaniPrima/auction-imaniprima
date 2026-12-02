import { DOCUMENT, DatePipe } from '@angular/common';
import {
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AppIcon } from '../../shared/icon/icon';
import {
  Subscription,
  catchError,
  combineLatest,
  filter,
  fromEvent,
  interval,
  of,
  switchMap,
} from 'rxjs';
import {
  ChatApiService,
  ChatConversation,
  ChatMessage,
  ChatOrderReference,
  chatOrderLink,
  parseChatOrderReference,
} from '../../core/chat-api.service';
import { NotificationRealtimeService } from '../../core/notification-realtime.service';
import { SessionService } from '../../core/session.service';
import { RentalApiService } from '../../core/rental-api.service';
import { SellerApiService } from '../../core/seller-api.service';
import { listingThumbnailUrl } from '../../core/listing-media';
import { rentalDurationUnitLabel } from '../../core/rental-booking';
import { MoneyPipe } from '../../shared/money.pipe';
import { InfiniteScrollDirective } from '../../shared/infinite-scroll.directive';
import { Spinner } from '../../shared/spinner/spinner';

/** Listing shown as a product card in the thread and above the composer. */
export interface ChatListingCard {
  id: string;
  name: string;
  image: string | null;
  price: number | null;
  currency: string;
  unit: string;
}

export type ChatTimelineItem =
  | { kind: 'date'; key: string; label: string }
  | { kind: 'unread'; key: string }
  | {
      kind: 'message';
      key: string;
      message: ChatMessage;
      mine: boolean;
      groupStart: boolean;
      groupEnd: boolean;
    };

const WIB_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const WIB_TIME = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const WIB_WEEKDAY = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long' });
const WIB_LONG = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const WIB_SHORT = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
});
const GROUP_GAP_MS = 5 * 60_000;

function dayKey(value: string | number): string {
  return WIB_DAY.format(new Date(value));
}

function daysBetween(fromKey: string, toKey: string): number {
  return Math.round(
    (Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000,
  );
}

@Component({
  selector: 'app-chat-page',
  imports: [Spinner, InfiniteScrollDirective, DatePipe, MoneyPipe, RouterLink, AppIcon],
  templateUrl: './chat-page.html',
  styleUrl: './chat-page.scss',
})
export class ChatPage implements OnInit {
  readonly session = inject(SessionService);
  private readonly api = inject(ChatApiService);
  private readonly realtime = inject(NotificationRealtimeService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly rentalApi = inject(RentalApiService);
  private readonly sellerApi = inject(SellerApiService);
  private readonly feed = viewChild<ElementRef<HTMLElement>>('feed');
  private readonly composerInput = viewChild<ElementRef<HTMLTextAreaElement>>('composerInput');
  readonly conversations = signal<ChatConversation[]>([]);
  readonly conversation = signal<ChatConversation | null>(null);
  readonly messages = signal<ChatMessage[]>([]);
  readonly draft = signal('');
  readonly query = signal('');
  readonly error = signal('');
  readonly loading = signal(true);
  readonly sending = signal(false);
  readonly olderLoading = signal(false);
  readonly olderFailed = signal(false);
  readonly infiniteScrollSupported = InfiniteScrollDirective.supported;
  readonly blockBusy = signal(false);
  readonly nextBefore = signal<number | null>(null);
  readonly listingId = signal<string | null>(null);
  // An order attached from an order page (?order=RENTAL_ORDER:<id>); it wins over a listing.
  readonly orderRef = signal<ChatOrderReference | null>(null);
  readonly orderLink = chatOrderLink;

  shortOrderId(id: string): string {
    return id.slice(-8).toUpperCase();
  }

  private orderQuery(): string | null {
    const order = this.orderRef();
    return order ? order.type + ':' + order.id : null;
  }
  readonly listPage = signal(1);
  readonly listPages = signal(1);
  readonly unread = signal(0);
  readonly inboxFilter = signal<'ALL' | 'UNREAD'>('ALL');
  readonly listings = signal<Record<string, ChatListingCard | null>>({});
  /** First message from the other member that was unread when the thread opened. */
  readonly firstUnreadId = signal<string | null>(null);
  readonly newBelow = signal(false);
  /** True until the reader scrolls up; late-loading listing cards then keep the latest in view. */
  private stickToBottom = true;
  readonly visibleConversations = computed(() =>
    this.inboxFilter() === 'UNREAD'
      ? this.conversations().filter((item) => item.unread > 0)
      : this.conversations(),
  );
  readonly timeline = computed<ChatTimelineItem[]>(() => {
    const me = this.session.user().id;
    const items: ChatTimelineItem[] = [];
    const messages = this.messages();
    messages.forEach((message, index) => {
      const previous = messages[index - 1];
      const next = messages[index + 1];
      const day = dayKey(message.createdAt);
      if (!previous || dayKey(previous.createdAt) !== day) {
        items.push({ kind: 'date', key: `date-${day}`, label: this.dayLabel(message.createdAt) });
      }
      if (message.id === this.firstUnreadId()) items.push({ kind: 'unread', key: 'unread' });
      const sameGroup = (other: ChatMessage | undefined) =>
        Boolean(
          other &&
          other.senderId === message.senderId &&
          dayKey(other.createdAt) === day &&
          !other.listingId &&
          Math.abs(Date.parse(other.createdAt) - Date.parse(message.createdAt)) < GROUP_GAP_MS,
        );
      items.push({
        kind: 'message',
        key: message.id,
        message,
        mine: message.senderId === me,
        groupStart:
          !sameGroup(previous) || message.id === this.firstUnreadId() || Boolean(message.listingId),
        groupEnd: !sameGroup(next) || next?.id === this.firstUnreadId(),
      });
    });
    return items;
  });
  /** Short messages people send most: two before ordering, two after, for the viewer's role. */
  readonly quickReplies = computed(() =>
    this.session.hasRole('VENDOR')
      ? [
          'Halo, terima kasih sudah menghubungi kami.',
          'Mohon info tanggal, jam, dan jumlah unit yang dibutuhkan.',
          'Pesanan Anda sudah kami siapkan sesuai jadwal.',
          'Mohon kirim alamat dan jam pengantaran.',
        ]
      : [
          'Halo, apakah jadwal ini masih tersedia?',
          'Apa saja yang sudah termasuk dalam harga?',
          'Saya sudah membayar. Mohon konfirmasi kesiapan layanan.',
          'Lokasi dan jam pengantaran: ',
        ],
  );
  private activeId = '';
  private lastRead = 0;
  private messageRequest: Subscription | null = null;
  private listRequest: Subscription | null = null;
  private listError: string | null = null;
  private messageError: string | null = null;
  private pending: {
    clientMessageId: string;
    body: string;
    listingId?: string;
    order?: ChatOrderReference;
  } | null = null;
  private revision = 0;

  constructor() {
    effect(() => {
      const change = this.realtime.chatChange();
      if (change && !document.hidden) {
        this.loadList();
        if (!change.conversationId || change.conversationId === this.activeId) this.loadMessages();
      }
    });
    this.destroyRef.onDestroy(() => {
      this.revision++;
      this.messageRequest?.unsubscribe();
      this.listRequest?.unsubscribe();
    });
  }

  ngOnInit(): void {
    this.loadList();
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(
        switchMap(([params, query]) => {
          this.revision++;
          this.messageRequest?.unsubscribe();
          this.activeId = params.get('id') || '';
          this.conversation.set(null);
          this.messages.set([]);
          this.lastRead = 0;
          this.nextBefore.set(null);
          this.olderLoading.set(false);
          this.draft.set('');
          this.pending = null;
          this.error.set('');
          this.orderRef.set(parseChatOrderReference(query.get('order')));
          this.listingId.set(this.orderRef() ? null : query.get('listing'));
          this.stickToBottom = true;
          this.firstUnreadId.set(null);
          this.newBelow.set(false);
          if (query.get('listing')) this.ensureListing(query.get('listing')!);
          const member = query.get('member');
          this.loading.set(Boolean(this.activeId || member));
          return member
            ? this.api.start(member).pipe(
                catchError((error) => {
                  this.loading.set(false);
                  this.error.set(this.errorMessage(error, 'Chat belum dapat dimulai.'));
                  return of(null);
                }),
              )
            : of(null);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (conversation) => {
          if (conversation) {
            void this.router.navigate(['/chat', conversation.id], {
              replaceUrl: true,
              queryParams: { listing: this.listingId(), order: this.orderQuery() },
            });
            this.loadList();
          } else {
            this.loadMessages();
          }
        },
        error: (error) => {
          this.loading.set(false);
          this.error.set(this.errorMessage(error, 'Chat belum dapat dimulai.'));
        },
      });
    interval(8000)
      .pipe(
        filter(() => this.document.visibilityState !== 'hidden'),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.loadList();
        this.loadMessages();
      });
    fromEvent(this.document, 'visibilitychange')
      .pipe(
        filter(() => this.document.visibilityState !== 'hidden'),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        this.loadList();
        this.loadMessages();
      });
  }

  loadList(): void {
    this.listRequest?.unsubscribe();
    this.listRequest = this.api
      .list(this.listPage(), this.query(), this.inboxFilter() === 'UNREAD')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (this.error() === this.listError) this.error.set('');
          this.listError = null;
          this.conversations.set(result.items);
          this.listPages.set(result.meta.totalPages);
          this.unread.set(result.unread);
        },
        error: (error) => {
          this.listError = this.errorMessage(error, 'Daftar chat belum dapat dimuat.');
          this.error.set(this.listError);
        },
      });
  }

  loadMessages(): void {
    if (!this.activeId || (this.messageRequest && !this.messageRequest.closed)) return;
    const revision = this.revision;
    const id = this.activeId;
    const shouldScroll = !this.messages().length || this.nearBottom();
    this.messageRequest = this.api
      .messages(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          if (revision !== this.revision) return;
          if (this.error() === this.messageError) this.error.set('');
          this.messageError = null;
          this.conversation.set(result.conversation);
          let previous = this.messages();
          if (
            previous.length &&
            result.items.length === 50 &&
            !result.items.some((item) => previous.some((old) => old.id === item.id))
          ) {
            previous = []; // Recover a disconnected gap through the same backward pagination.
          }
          const latest = new Map(result.items.map((message) => [message.id, message]));
          this.messages.set(
            [...previous.filter((message) => !latest.has(message.id)), ...result.items].sort(
              (a, b) => a.sequence - b.sequence,
            ),
          );
          if (!previous.length) {
            this.nextBefore.set(result.nextBefore);
            const me = this.session.user().id;
            this.firstUnreadId.set(
              result.items.find((message) => message.senderId !== me && !message.readAt)?.id ||
                null,
            );
          } else if (
            !shouldScroll &&
            result.items.some((item) => !previous.some((old) => old.id === item.id))
          ) {
            this.newBelow.set(true);
          }
          for (const message of result.items)
            if (message.listingId) this.ensureListing(message.listingId);
          this.loading.set(false);
          if (!document.hidden) this.markRead();
          if (shouldScroll) this.scrollBottom();
        },
        error: (error) => {
          if (revision === this.revision) {
            this.loading.set(false);
            this.messageError = this.errorMessage(error, 'Pesan belum dapat dimuat.');
            this.error.set(this.messageError);
          }
        },
      });
  }

  older(): void {
    const before = this.nextBefore();
    if (!before || this.olderLoading()) return;
    this.olderLoading.set(true);
    this.olderFailed.set(false);
    const revision = this.revision;
    this.api
      .messages(this.activeId, before)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (result) => {
          this.olderLoading.set(false);
          if (revision !== this.revision) return;
          // Older messages go above the ones being read; keep those where they are on screen.
          const element = this.feed()?.nativeElement;
          const fromBottom = element ? element.scrollHeight - element.scrollTop : 0;
          const current = new Map(this.messages().map((message) => [message.id, message]));
          for (const message of result.items) current.set(message.id, message);
          this.messages.set([...current.values()].sort((a, b) => a.sequence - b.sequence));
          this.nextBefore.set(result.nextBefore);
          setTimeout(() => {
            if (element) element.scrollTop = element.scrollHeight - fromBottom;
          }, 0);
        },
        error: () => {
          this.olderLoading.set(false);
          this.olderFailed.set(true);
          this.error.set('Pesan sebelumnya belum dapat dimuat.');
        },
      });
  }

  send(event: Event): void {
    event.preventDefault();
    const conversation = this.conversation();
    const body = this.draft().trim();
    if (
      !conversation ||
      !body ||
      body.length > 2000 ||
      this.sending() ||
      conversation.blocked ||
      !conversation.available
    )
      return;
    const order = this.orderRef() || undefined;
    const listingId = order ? undefined : this.listingId() || undefined;
    if (
      !this.pending ||
      this.pending.body !== body ||
      this.pending.listingId !== listingId ||
      this.pending.order?.id !== order?.id ||
      this.pending.order?.type !== order?.type
    )
      this.pending = { clientMessageId: crypto.randomUUID(), body, listingId, order };
    this.sending.set(true);
    const sentBody = this.pending.body;
    this.error.set('');
    const revision = this.revision;
    this.api
      .send(conversation.id, this.pending)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (message) => {
          this.sending.set(false);
          if (revision !== this.revision) return;
          this.messages.update((messages) =>
            [...messages.filter((item) => item.id !== message.id), message].sort(
              (a, b) => a.sequence - b.sequence,
            ),
          );
          this.pending = null;
          if (this.draft().trim() === sentBody) this.draft.set('');
          this.resizeComposer();
          this.listingId.set(null);
          this.orderRef.set(null);
          this.firstUnreadId.set(null);
          this.loadList();
          this.scrollBottom();
        },
        error: (error) => {
          this.sending.set(false);
          if (revision === this.revision)
            this.error.set(this.errorMessage(error, 'Pesan belum terkirim. Coba kirim kembali.'));
        },
      });
  }

  toggleBlock(): void {
    const conversation = this.conversation();
    if (!conversation || this.blockBusy()) return;
    this.blockBusy.set(true);
    const revision = this.revision;
    this.api
      .block(conversation.id, !conversation.blockedByMe)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          this.blockBusy.set(false);
          if (revision === this.revision) this.conversation.set(updated);
        },
        error: () => {
          this.blockBusy.set(false);
          this.error.set('Status blokir belum dapat diubah.');
        },
      });
  }

  search(event: Event): void {
    event.preventDefault();
    this.listPage.set(1);
    this.loadList();
  }
  setInboxFilter(value: 'ALL' | 'UNREAD'): void {
    this.inboxFilter.set(value);
    this.listPage.set(1);
    this.loadList();
  }
  page(value: number): void {
    this.listPage.set(value);
    this.loadList();
  }
  setQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }
  setDraft(event: Event): void {
    this.draft.set((event.target as HTMLTextAreaElement).value);
    this.resizeComposer();
  }

  /** Enter sends, Shift+Enter starts a new line (IME composition is left alone). */
  composerKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) this.send(event);
  }

  useQuickReply(text: string): void {
    if (this.sending()) return;
    this.draft.set(text);
    this.resizeComposer();
    this.composerInput()?.nativeElement.focus();
  }

  feedScrolled(): void {
    this.stickToBottom = this.nearBottom();
    if (this.stickToBottom) this.newBelow.set(false);
  }

  /** Called when content above the latest message grows (listing cards, images). */
  keepLatestInView(): void {
    if (this.stickToBottom) this.scrollBottom();
  }

  jumpToLatest(): void {
    this.newBelow.set(false);
    this.scrollBottom();
  }

  isMine(message: ChatMessage | null | undefined): boolean {
    return Boolean(message && message.senderId === this.session.user().id);
  }

  initials(name: string): string {
    const words = name.trim().split(/\s+/).filter(Boolean);
    return (
      words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)
    ).toUpperCase();
  }

  /** Inbox time: clock today, "Kemarin", weekday within a week, otherwise a short date. */
  listTime(value: string): string {
    const days = daysBetween(dayKey(value), dayKey(Date.now()));
    if (days <= 0) return WIB_TIME.format(new Date(value));
    if (days === 1) return 'Kemarin';
    if (days < 7) return WIB_WEEKDAY.format(new Date(value));
    return WIB_SHORT.format(new Date(value));
  }

  messageTime(value: string): string {
    return WIB_TIME.format(new Date(value));
  }

  dayLabel(value: string): string {
    const days = daysBetween(dayKey(value), dayKey(Date.now()));
    if (days <= 0) return 'Hari ini';
    if (days === 1) return 'Kemarin';
    return WIB_LONG.format(new Date(value));
  }

  listingLink(id: string): string[] {
    return this.session.hasRole('BUYER') ? ['/rentals', id] : ['/assets', id];
  }

  private ensureListing(id: string): void {
    if (id in this.listings()) return;
    this.listings.update((map) => ({ ...map, [id]: null }));
    const request = this.session.hasRole('VENDOR')
      ? this.sellerApi.getListing(id)
      : this.rentalApi.getAsset(id);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (asset) => {
        this.listings.update((map) => ({
          ...map,
          [id]: {
            id,
            name: asset.name,
            image: listingThumbnailUrl(asset),
            price: asset.defaultPriceAmount ?? null,
            currency: 'IDR',
            unit: rentalDurationUnitLabel(asset.category?.durationUnit),
          },
        }));
        this.keepLatestInView();
      },
      // Another seller's listing or a removed one: the card falls back to the stored name.
      error: () => undefined,
    });
  }

  private resizeComposer(): void {
    setTimeout(() => {
      const input = this.composerInput()?.nativeElement;
      if (!input) return;
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
    }, 0);
  }
  private markRead(): void {
    const last = this.messages()
      .filter((message) => message.senderId !== this.session.user().id && !message.readAt)
      .at(-1);
    if (!last || last.sequence <= this.lastRead) return;
    const through = last.sequence;
    this.lastRead = through;
    const revision = this.revision;
    this.api
      .read(this.activeId, through)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          if (revision === this.revision) this.loadList();
        },
        error: () => {
          if (revision === this.revision && this.lastRead === through) this.lastRead = 0;
        },
      });
  }
  private nearBottom(): boolean {
    const element = this.feed()?.nativeElement;
    return !element || element.scrollHeight - element.scrollTop - element.clientHeight < 100;
  }
  private scrollBottom(): void {
    setTimeout(() => {
      const element = this.feed()?.nativeElement;
      if (element) element.scrollTop = element.scrollHeight;
    }, 0);
  }
  private errorMessage(error: unknown, fallback: string): string {
    return (error as { error?: { message?: string } })?.error?.message || fallback;
  }
}
