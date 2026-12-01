import { Injectable, inject } from '@angular/core';
import { ApiClientService } from './api-client.service';
import { MarketplaceMember } from './member-api.service';

export type ChatOrderType = 'RENTAL_ORDER' | 'AUCTION_ORDER';
export interface ChatOrderReference {
  type: ChatOrderType;
  id: string;
}

// "RENTAL_ORDER:<uuid>" as used in the ?order= link from an order page.
export function parseChatOrderReference(
  value: string | null | undefined,
): ChatOrderReference | null {
  const match =
    /^(RENTAL_ORDER|AUCTION_ORDER):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(
      value || '',
    );
  return match
    ? { type: match[1].toUpperCase() as ChatOrderType, id: match[2].toLowerCase() }
    : null;
}

export function chatOrderLink(type: ChatOrderType, id: string): string[] {
  return type === 'RENTAL_ORDER' ? ['/orders/rentals', id] : ['/orders', id];
}

export interface ChatMessage {
  id: string;
  sequence: number;
  conversationId: string;
  senderId: string;
  clientMessageId: string;
  body: string;
  listingId: string | null;
  listingName: string | null;
  orderType?: ChatOrderType | null;
  orderId?: string | null;
  orderLabel?: string | null;
  createdAt: string;
  readAt: string | null;
}
export interface ChatConversation {
  id: string;
  member: MarketplaceMember;
  lastMessageAt: string;
  unread: number;
  blocked: boolean;
  blockedByMe: boolean;
  available: boolean;
  lastMessage: ChatMessage | null;
}
export interface ConversationPage {
  items: ChatConversation[];
  unread: number;
  meta: { page: number; total: number; totalPages: number };
}
export interface MessagePage {
  conversation: ChatConversation;
  items: ChatMessage[];
  nextBefore: number | null;
}

@Injectable({ providedIn: 'root' })
export class ChatApiService {
  private readonly api = inject(ApiClientService);
  unreadCount() {
    return this.api.get<{ unread: number }>('/chat/unread-count');
  }
  list(page = 1, query = '', unreadOnly = false) {
    return this.api.get<ConversationPage>(
      `/chat?${new URLSearchParams({ page: String(page), q: query, ...(unreadOnly ? { unread: 'true' } : {}) })}`,
    );
  }
  start(memberId: string) {
    return this.api.post<ChatConversation>('/chat', { memberId });
  }
  messages(id: string, before?: number) {
    return this.api.get<MessagePage>(`/chat/${id}/messages${before ? `?before=${before}` : ''}`);
  }
  send(
    id: string,
    payload: {
      clientMessageId: string;
      body: string;
      listingId?: string;
      order?: ChatOrderReference;
    },
  ) {
    return this.api.post<ChatMessage>(`/chat/${id}/messages`, payload);
  }
  read(id: string, through: number) {
    return this.api.patch(`/chat/${id}/read`, { through });
  }
  block(id: string, blocked: boolean) {
    return this.api.patch<ChatConversation>(`/chat/${id}/block`, { blocked });
  }
}
