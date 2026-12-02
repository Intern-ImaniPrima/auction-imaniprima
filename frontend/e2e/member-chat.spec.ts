import { expect, Page, test } from '@playwright/test';
import { emptyCatalog } from './helpers/catalog-fixture';

const sellerId = '11111111-1111-4111-8111-111111111111';
const buyerId = '22222222-2222-4222-8222-222222222222';
const roomId = '33333333-3333-4333-8333-333333333333';
const listingId = '44444444-4444-4444-8444-444444444444';
const paged = (items: unknown[]) => ({
  items,
  meta: { page: 1, total: items.length, totalPages: items.length ? 1 : 0, limit: 50 },
});

async function fixtures(page: Page, role: 'BUYER' | 'VENDOR', failFirstSend = false) {
  const user = {
    id: role === 'BUYER' ? buyerId : sellerId,
    name: role === 'BUYER' ? 'Buyer Melati' : 'Sewa Melati',
    email: 'private@example.test',
    roles: [role],
    emailVerifiedAt: new Date().toISOString(),
    status: 'ACTIVE',
    verificationStatus: 'VERIFIED',
  };
  const member = (seller: boolean) => ({
    id: seller ? sellerId : buyerId,
    name: seller ? 'Sewa Melati' : 'Buyer Melati',
    role: seller ? 'VENDOR' : 'BUYER',
    verified: true,
    joinedAt: '2026-01-01T00:00:00Z',
  });
  const conversation = {
    id: roomId,
    member: member(role === 'BUYER'),
    available: true,
    blocked: false,
    blockedByMe: false,
    unread: role === 'VENDOR' ? 1 : 0,
    lastMessageAt: '2026-10-19T03:00:00Z',
    lastMessage: null as Record<string, unknown> | null,
  };
  const messages: Record<string, unknown>[] =
    role === 'VENDOR'
      ? [
          {
            id: 'initial-message',
            sequence: 1,
            conversationId: roomId,
            senderId: buyerId,
            clientMessageId: 'initial-client',
            body: 'Apakah ruang tersedia untuk rapat?',
            listingId,
            listingName: 'Ruang Pertemuan Melati',
            createdAt: '2026-10-19T03:00:00Z',
            readAt: null,
          },
        ]
      : [];
  const sendIds: string[] = [];
  const sendBodies: Record<string, unknown>[] = [];
  let failed = false;
  const category = {
    id: 'venue',
    name: 'Venue Rental',
    slug: 'venue',
    status: 'ACTIVE',
    durationUnit: 'hour',
    attributes: [
      {
        id: 'capacity',
        label: 'Room capacity',
        isRequired: true,
        isFilterable: true,
        sortOrder: 0,
        attributeType: { id: 'number', code: 'NUMERIC_SPEC', name: 'Number', valueType: 'NUMBER' },
      },
      {
        id: 'location',
        label: 'Location',
        isRequired: true,
        isFilterable: true,
        sortOrder: 1,
        attributeType: {
          id: 'location-type',
          code: 'LOCATION',
          name: 'Location',
          valueType: 'LOCATION',
        },
      },
    ],
  };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace('/api/v1', '');
    const method = route.request().method();
    let data: unknown;
    if (path === '/auth/session')
      data = { user, tokens: { accessToken: 'nonsecret-ui-fixture', tokenType: 'Bearer' } };
    else if (path === '/users/me') data = user;
    else if (path === '/health') data = { status: 'ok' };
    else if (path === '/meta/maps/config') data = { provider: 'NONE', addressSearchEnabled: false };
    else if (path === '/meta/booking-policy')
      data = {
        userId: user.id,
        verificationStatus: 'VERIFIED',
        sellerKybRequired: false,
        buyerKycRequired: false,
        buyerKycThresholdAmount: null,
        listingApprovalRequired: false,
        defaultCurrency: 'IDR',
      };
    else if (path === '/wallet/me')
      data = { id: 'wallet', userId: user.id, balance: 1000000, currency: 'IDR' };
    else if (path.startsWith('/members/')) {
      const seller = path.endsWith(sellerId);
      data = {
        member: member(seller),
        listings: paged(
          seller
            ? [
                {
                  id: listingId,
                  name: 'Ruang Pertemuan Melati',
                  category: 'Venue Rental',
                  durationUnit: 'hour',
                  price: 150000,
                  currency: 'IDR',
                  image: '/images/marketplace/venue-meeting-room.jpg',
                  hasAvailability: true,
                },
              ]
            : [],
        ),
      };
    } else if (path === '/chat/unread-count') data = { unread: conversation.unread };
    else if (path === '/chat' && method === 'POST') data = conversation;
    else if (path === '/chat') {
      conversation.lastMessage = messages.at(-1) || null;
      data = { ...paged([conversation]), unread: conversation.unread };
    } else if (path === `/chat/${roomId}/messages` && method === 'GET')
      data = { conversation, items: messages, nextBefore: null };
    else if (path === `/chat/${roomId}/messages` && method === 'POST') {
      const body = route.request().postDataJSON();
      sendIds.push(body.clientMessageId);
      sendBodies.push(body);
      if (failFirstSend && !failed) {
        failed = true;
        await route.fulfill({
          status: 503,
          json: { success: false, message: 'Pesan belum terkirim. Coba kembali.' },
        });
        return;
      }
      data = {
        ...body,
        id: `message-${messages.length + 1}`,
        sequence: messages.length + 1,
        conversationId: roomId,
        senderId: user.id,
        listingName: body.listingId ? 'Ruang Pertemuan Melati' : null,
        listingId: body.listingId || null,
        orderType: body.order?.type || null,
        orderId: body.order?.id || null,
        orderLabel: body.order ? 'Ruang Pertemuan Melati' : null,
        createdAt: new Date().toISOString(),
        readAt: null,
      };
      messages.push(data as Record<string, unknown>);
    } else if (path.endsWith('/read')) {
      conversation.unread = 0;
      data = {};
    } else if (path.endsWith('/block')) {
      conversation.blocked = route.request().postDataJSON().blocked;
      conversation.blockedByMe = conversation.blocked;
      data = conversation;
    } else if (path === '/categories' || path === '/public/categories') data = paged([category]);
    else if (path === '/rentals/catalog' || path === '/public/catalog') data = emptyCatalog();
    else if (path === `/assets/${listingId}`)
      data = {
        id: listingId,
        name: 'Ruang Pertemuan Melati',
        defaultPriceAmount: 150000,
        category,
      };
    else if (path === '/service-requests/me/workspace')
      data = {
        ...paged([]),
        facets: { all: 0, active: 0, drafts: 0, bidding: 0, selected: 0, completed: 0 },
      };
    else if (path === '/auctions/me') data = paged([]);
    else if (path.startsWith('/meta/regions/')) data = [{ code: '31', name: 'DKI Jakarta' }];
    else if (['/notifications/me', '/orders/me', '/rentals/me', '/payments/me'].includes(path))
      data = paged([]);
    else if (path === '/meta/upload-policy')
      data = {
        verification: { maxSizeBytes: 5 * 1024 * 1024 },
        evidence: { maxSizeBytes: 10 * 1024 * 1024, maxFiles: 5 },
        listing: { maxSizeBytes: 5 * 1024 * 1024, maxFiles: 8 },
      };
    else throw new Error(`Unexpected member-chat fixture request: ${method} ${path}`);
    await route.fulfill({ json: { success: true, message: 'Fixture', data } });
  });
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    socket.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40'))
        socket.send('40{"sid":"chat-fixture"}');
    });
    socket.send(
      '0{"sid":"chat-engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
    );
  });
  return { sendIds, sendBodies };
}

async function noOverflow(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true);
  const brandLocator = page.locator('.marketplace-brand:visible, .mobile-workspace-brand:visible');
  const brand = (await brandLocator.count()) ? await brandLocator.boundingBox() : null;
  // Phones use the app bar, which has neither the desktop brand nor the action group.
  const actionsLocator = page.locator('.marketplace-actions:visible, .topbar-actions:visible');
  const actions = (await actionsLocator.count()) ? await actionsLocator.boundingBox() : null;
  if (brand && actions) expect(brand.x + brand.width).toBeLessThanOrEqual(actions.x + 1);
}

test('Buyer visits Seller storefront with photo, unit rate and a bookable produk link', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await fixtures(page, 'BUYER');
  await page.goto(`/members/${sellerId}`);
  await expect(page.getByRole('heading', { name: 'Sewa Melati' })).toBeVisible();
  await expect(page.locator('.listing a')).toHaveAttribute('href', `/rentals/${listingId}`);
  await expect(page.locator('.listing .price')).toContainText('150.000');
  await expect(page.locator('.listing img')).toBeVisible();
  expect(
    await page
      .locator('.listing img')
      .evaluate((image) => (image as HTMLImageElement).naturalWidth),
  ).toBeGreaterThan(0);
  await noOverflow(page);
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath('01-seller-profile.png'), fullPage: true });
  await page.locator('app-member-actions').getByRole('link', { name: 'Chat', exact: true }).click();
  await expect(page.getByLabel('Tulis pesan')).toBeVisible();
});

test('Buyer profile does not publish purchases, email, street address or wallet', async ({
  page,
}, info) => {
  await fixtures(page, 'VENDOR');
  await page.goto(`/members/${buyerId}`);
  await expect(page.getByRole('heading', { name: 'Buyer Melati' })).toBeVisible();
  await expect(page.locator('.member-page')).not.toContainText('private@example.test');
  await expect(page.locator('.listing-grid')).toHaveCount(0);
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('02-buyer-profile.png'), fullPage: true });
});

test('Buyer sends a produk-context message and retries without changing the delivery key', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const state = await fixtures(page, 'BUYER', true);
  await page.goto(`/chat/${roomId}?listing=${listingId}`);
  await page.getByLabel('Tulis pesan').fill('Halo, saya ingin menyewa ruang selama 3 jam.');
  await page.getByRole('button', { name: 'Kirim pesan', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('belum terkirim');
  await expect(page.getByLabel('Tulis pesan')).toHaveValue(
    'Halo, saya ingin menyewa ruang selama 3 jam.',
  );
  await page.getByRole('button', { name: 'Kirim pesan', exact: true }).click();
  await expect(page.locator('.bubble p')).toContainText('3 jam');
  await expect(page.locator('.bubble .listing-card')).toContainText('Ruang Pertemuan Melati');
  expect(state.sendIds).toHaveLength(2);
  expect(state.sendIds[0]).toBe(state.sendIds[1]);
  await noOverflow(page);
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath('03-buyer-chat.png'), fullPage: true });
});

test('Buyer opens chat from an order and the message carries that order', async ({
  page,
}, info) => {
  const orderId = '7f3c1a2e-0b4d-4c55-9e21-3a6f0c9d8b11';
  const state = await fixtures(page, 'BUYER');
  await page.goto(`/chat/${roomId}?order=RENTAL_ORDER:${orderId}`);
  await expect(page.locator('.pending-context')).toContainText('menyertakan pesanan');
  await page.getByLabel('Tulis pesan').fill('Apakah unit sudah siap untuk jadwal ini?');
  await page.getByRole('button', { name: 'Kirim pesan', exact: true }).click();
  const card = page.locator('.bubble .order-card');
  await expect(card).toContainText('Ruang Pertemuan Melati');
  await expect(card).toHaveAttribute('href', `/orders/rentals/${orderId}`);
  await expect(page.locator('.pending-context')).toHaveCount(0);
  expect(state.sendBodies.at(-1)).toMatchObject({ order: { type: 'RENTAL_ORDER', id: orderId } });
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('03b-buyer-order-chat.png'), fullPage: true });
});

test('Seller reads, replies and can block/unblock the private conversation', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await fixtures(page, 'VENDOR');
  await page.goto(`/chat/${roomId}`);
  await expect(page.locator('.bubble p')).toContainText('ruang tersedia');
  await page.getByLabel('Tulis pesan').fill('Tersedia. Silakan pilih tanggal di halaman sewa.');
  await page.getByRole('button', { name: 'Kirim pesan', exact: true }).click();
  await expect(page.locator('.bubble p')).toHaveCount(2);
  await page.getByRole('button', { name: 'Blokir percakapan', exact: true }).click();
  // A blocked conversation replaces the composer with a status line.
  await expect(page.getByRole('status').filter({ hasText: 'Percakapan diblokir.' })).toBeVisible();
  await expect(page.getByLabel('Tulis pesan')).toHaveCount(0);
  await page.getByRole('button', { name: 'Buka blokir', exact: true }).click();
  await expect(page.getByLabel('Tulis pesan')).toBeEnabled();
  await noOverflow(page);
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath('04-seller-chat.png'), fullPage: true });
  if (info.project.name.startsWith('mobile')) {
    await page.getByRole('link', { name: 'Kembali ke daftar chat' }).click();
    await expect(page.locator('.conversation')).toBeVisible();
  }
});

test('Reverse request removes only duplicated primary Location input', async ({ page }, info) => {
  await fixtures(page, 'BUYER');
  await page.goto('/buyer/requests/new');
  await page.getByLabel('Jenis layanan').selectOption('venue');
  await expect(page.getByLabel('Room capacity')).toBeVisible();
  await expect(page.locator('#request-attribute-location')).toHaveCount(0);
  // The address is asked once, in step 2, instead of a duplicated Location field.
  await page.getByLabel('Room capacity').fill('12');
  await page.getByLabel('Judul kebutuhan').fill('Ruang rapat tim');
  await page.getByLabel('Ruang lingkup').fill('Rapat internal setengah hari.');
  await page.getByRole('button', { name: 'Lanjut ke lokasi & jadwal' }).click();
  await expect(page.getByRole('button', { name: 'Provinsi', exact: true })).toBeVisible();
  await expect(page.getByLabel('Alamat lengkap')).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('05-request-location.png'), fullPage: true });
});
