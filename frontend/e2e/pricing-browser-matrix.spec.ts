import { expect, test } from '@playwright/test';
import scenarios from '../../quality-fixtures/rental-pricing-cases.json';
import { fillDateTime } from './helpers/date-time';
import { emptyCatalog } from './helpers/catalog-fixture';
import { wibDateTime } from '../src/app/core/wib-date-time';

const chosen = scenarios.filter((item) =>
  ['H03', 'H04', 'H05', 'D03', 'D04', 'D06', 'M03', 'M04', 'C04'].includes(item.id),
);
for (const scenario of chosen) {
  test(`${scenario.id}: estimate, checkout, order and receipt retain the exact amount and WIB interval`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const startAt = new Date(scenario.startAt || '2099-10-20T02:00:00.000Z').toISOString();
    const endAt = scenario.endAt
      ? new Date(scenario.endAt).toISOString()
      : new Date(Date.parse(startAt) + scenario.minutes! * 60000).toISOString();
    const category = {
      id: 'category',
      name: 'Generic Rental',
      slug: 'generic',
      status: 'ACTIVE',
      durationUnit: scenario.unit.trim().toLowerCase(),
    };
    const asset = {
      id: 'asset',
      ownerId: 'seller',
      name: 'Pricing Matrix Resource',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta',
      categoryId: category.id,
      category,
      metadata: { imageUrl: '/images/marketplace/venue-meeting-room.jpg' },
      owner: { id: 'seller', name: 'Seller QA', verificationStatus: 'VERIFIED' },
    };
    const slot = {
      id: 'slot',
      assetId: asset.id,
      startAt: '2099-10-01T02:00:00Z',
      endAt: '2099-12-31T10:00:00Z',
      status: 'AVAILABLE',
      priceAmount: scenario.rate,
      currency: 'IDR',
    };
    const user = {
      id: 'buyer',
      name: 'Buyer QA',
      email: 'buyer@example.test',
      roles: ['BUYER'],
      verificationStatus: 'VERIFIED',
      status: 'ACTIVE',
    };
    let paid = false;
    let posted: Record<string, unknown> | null = null;
    const snapshot = {
      version: 1,
      capturedAt: '2026-10-19T02:00:00Z',
      request: null,
      listing: { ...asset, attributes: [] },
      availability: { ...slot, startAt, endAt, status: 'RESERVED' },
    };
    const order = () => ({
      id: 'order-price',
      buyerId: user.id,
      vendorId: 'seller',
      trackingMode: 'NONE',
      assetId: asset.id,
      availabilityId: slot.id,
      asset,
      vendor: asset.owner,
      buyer: user,
      bookingStartAt: startAt,
      bookingEndAt: endAt,
      unitPriceAmount: scenario.rate,
      billableUnits: scenario.expectedUnits,
      durationUnit: category.durationUnit,
      priceAmount: scenario.expectedTotal,
      currency: 'IDR',
      status: paid ? 'CONFIRMED' : 'PENDING_PAYMENT',
      paymentExpiresAt: '2099-10-19T00:00:00Z',
      createdAt: '2026-10-19T02:00:00Z',
      timeline: [],
      fulfillmentEvidence: [],
      specificationSnapshot: snapshot,
    });
    const paged = (items: unknown[]) => ({
      items,
      meta: { page: 1, limit: 100, total: items.length, totalPages: items.length ? 1 : 0 },
    });
    await page.addInitScript(() => {
      document.cookie = 'auction_session_hint=1; path=/';
    });
    await page.route('**/api/v1/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.replace('/api/v1', '');
      let data: unknown;
      if (path === '/auth/session')
        data = { user, tokens: { accessToken: 'nonsecret-monetary-fixture', tokenType: 'Bearer' } };
      else if (path === '/users/me') data = user;
      else if (path === '/health') data = { status: 'ok' };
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
      else if (path === '/chat/unread-count') data = { unread: 0 };
      else if (path === '/assets/asset') data = asset;
      else if (path.endsWith('/availabilities')) data = paged([slot]);
      else if (path === '/categories' || path === '/public/categories') data = paged([category]);
      else if (path === '/rentals/catalog' || path === '/public/catalog') data = emptyCatalog();
      else if (path === '/wallet/me')
        data = {
          id: 'wallet',
          userId: user.id,
          balance: paid ? 100 : scenario.expectedTotal + 100,
          currency: 'IDR',
          createdAt: '2026-10-19T02:00:00Z',
          updatedAt: '2026-10-19T02:00:00Z',
        };
      else if (path === '/rentals' && request.method() === 'POST') {
        posted = request.postDataJSON();
        data = order();
      } else if (path === '/rentals/order-price') data = order();
      else if (path === '/rentals/order-price/change-requests')
        data = { rental: order(), items: [] };
      else if (path === '/payments' && request.method() === 'POST') {
        expect(request.postDataJSON()).toEqual({
          targetType: 'RENTAL_ORDER',
          targetId: 'order-price',
        });
        paid = true;
        data = {
          id: 'payment',
          targetType: 'RENTAL_ORDER',
          rentalOrderId: 'order-price',
          status: 'SUCCEEDED',
          amount: scenario.expectedTotal,
          currency: 'IDR',
          paidAt: '2026-10-19T02:00:00Z',
          createdAt: '2026-10-19T02:00:00Z',
        };
      } else if (path === '/payments/receipts/RENTAL_ORDER/order-price')
        data = {
          version: 1,
          receiptNumber: `QA-${scenario.id}`,
          issuedAt: '2026-10-19T02:00:00Z',
          issuer: { name: 'Imani Prima Marketplace', documentType: 'SIMULATED_PAYMENT_RECEIPT' },
          payment: {
            id: 'payment',
            status: 'SUCCEEDED',
            simulationMode: 'WALLET',
            amount: scenario.expectedTotal,
            currency: 'IDR',
            paidAt: '2026-10-19T02:00:00Z',
          },
          transaction: {
            targetType: 'RENTAL_ORDER',
            targetId: 'order-price',
            orderType: 'DIRECT_RENTAL',
            title: asset.name,
            status: 'CONFIRMED',
            createdAt: '2026-10-19T02:00:00Z',
            specificationSnapshot: snapshot,
            pricing: {
              basis: 'DURATION_RATE',
              totalAmount: scenario.expectedTotal,
              bookingStartAt: startAt,
              bookingEndAt: endAt,
              unitPriceAmount: scenario.rate,
              billableUnits: scenario.expectedUnits,
              durationUnit: category.durationUnit,
            },
          },
          parties: { buyer: user, seller: { ...asset.owner, email: 'seller@example.test' } },
          disclaimer: 'Data QA sintetis, bukan transaksi bank.',
        };
      else if (['/notifications/me', '/orders/me', '/rentals/me', '/payments/me'].includes(path))
        data = paged([]);
      else if (path === '/meta/upload-policy')
        data = {
          verification: { maxSizeBytes: 5 * 1024 * 1024 },
          evidence: { maxSizeBytes: 10 * 1024 * 1024, maxFiles: 5 },
          listing: { maxSizeBytes: 5 * 1024 * 1024, maxFiles: 8 },
        };
      else throw new Error(`Unexpected monetary fixture request: ${path}`);
      await route.fulfill({ json: { success: true, data } });
    });
    await page.routeWebSocket(/\/socket\.io\//, (socket) => {
      socket.onMessage((message) => {
        if (typeof message === 'string' && message.startsWith('40'))
          socket.send('40{"sid":"pricing-fixture"}');
      });
      socket.send(
        '0{"sid":"pricing-engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
      );
    });
    await page.goto('/rentals/asset');
    const form = page.locator('.booking-configurator form');
    await fillDateTime(form, 'Mulai sewa', wibDateTime(startAt));
    await fillDateTime(form, 'Selesai sewa', wibDateTime(endAt));
    for (const [label, instant] of [
      ['Mulai sewa', startAt],
      ['Selesai sewa', endAt],
    ]) {
      const wallClock = wibDateTime(instant);
      await expect(form.getByLabel(`Jam ${label}`, { exact: true })).toHaveValue(
        wallClock.slice(11, 13),
      );
      await expect(form.getByLabel(`Menit ${label}`, { exact: true })).toHaveValue(
        wallClock.slice(14, 16),
      );
      await expect(form.getByLabel(label, { exact: true })).toHaveValue(
        wallClock.slice(0, 10).split('-').reverse().join('/'),
      );
    }
    const money = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
    await expect(page.locator('.order-total')).toContainText(money.format(scenario.expectedTotal));
    await expect(page.locator('.selected-summary')).toContainText(
      `${scenario.expectedUnits} ${category.durationUnit === 'day' ? 'hari' : 'jam'}`,
    );
    await page.locator('form button.submit-button').click();
    await expect(page).toHaveURL(/\/checkout\/rentals\/order-price$/);
    expect(posted).toMatchObject({ availabilityId: 'slot', startAt, endAt });
    await expect(page.locator('.summary-total')).toContainText(
      money.format(scenario.expectedTotal),
    );
    await expect(page.locator('.payment-summary')).toContainText(
      wibDateTime(startAt).slice(11).replace(':', '.'),
    );
    if (['H05', 'D06', 'M04'].includes(scenario.id))
      await page.screenshot({
        path: info.outputPath(`${scenario.id}-01-checkout.png`),
        fullPage: true,
      });
    await page.getByRole('button', { name: 'Bayar sekarang', exact: true }).click();
    await page.getByRole('button', { name: 'Konfirmasi dan bayar', exact: true }).click();
    await expect(
      page.getByRole('heading', {
        name: 'Pesanan sewa berhasil, jadwal sudah dikunci.',
        exact: true,
      }),
    ).toBeVisible();
    await page.goto('/orders/rentals/order-price');
    await expect(page.locator('.order-amount')).toContainText(money.format(scenario.expectedTotal));
    await page.goto('/orders/rentals/order-price/receipt');
    await expect(page.locator('.payment-summary')).toContainText(
      money.format(scenario.expectedTotal),
    );
    await expect(page.getByRole('region', { name: 'Rincian layanan' })).toContainText(
      `${scenario.expectedUnits} ${category.durationUnit === 'day' ? 'hari' : 'jam'}`,
    );
    await expect(page.getByRole('region', { name: 'Rincian layanan' })).toContainText(
      wibDateTime(startAt).slice(11).replace(':', '.'),
    );
    if (['H05', 'D06', 'M04'].includes(scenario.id))
      await page.screenshot({
        path: info.outputPath(`${scenario.id}-02-receipt.png`),
        fullPage: true,
      });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(errors).toEqual([]);
  });
}
