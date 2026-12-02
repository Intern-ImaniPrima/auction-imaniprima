import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type {
  Auction,
  Bid,
  Category,
  Order,
  PageResult,
  ServiceRequest,
  Payment,
  Wallet,
} from '../src/app/core/models';
import { ensureWalletBalance } from './support/live-fixtures';
import {
  UAT_API as API,
  buyerLogin,
  createActiveListing,
  data,
  headers,
  login,
} from './support/uat-marketplace';

const verticals = [
  {
    slug: 'venue-rental',
    name: 'Venue',
    photo: 'venue-meeting-room.jpg',
    values: { 'Tipe Ruang': 'MEETING_ROOM', 'Kapasitas Ruangan': 20, Lokasi: 'Jakarta' },
  },
  {
    slug: 'equipment-rental',
    name: 'Equipment',
    photo: 'heavy-equipment-forklift.jpg',
    values: {
      'Jenis Alat': 'FORKLIFT',
      'Beban Maksimum (ton)': 3,
      Merek: 'Toyota',
      Lokasi: 'Jakarta',
    },
  },
];

for (const vertical of verticals) {
  test(`generic reverse ${vertical.name}: explicit award, payment, readiness and access boundaries`, async ({
    page,
  }, info) => {
    test.setTimeout(120000);
    const marker = `UAT Reverse ${vertical.name} ${randomUUID().slice(0, 8)}`;
    const admin = await login(page.request, 'admin1');
    const sellers = [await login(page.request, 'vendor1'), await login(page.request, 'vendor2')];
    const categories = await data<PageResult<Category>>(
      await page.request.get(`${API}/categories?includeAttributes=true&limit=100`, {
        headers: headers(admin),
      }),
    );
    const category = categories.items.find((item) => item.slug === vertical.slug)!;
    expect(category).toBeTruthy();
    const listings = [];
    for (const [index, seller] of sellers.entries())
      listings.push(
        await createActiveListing(
          page.request,
          seller,
          admin,
          category,
          `${marker} Seller ${index + 1}`,
          vertical.values,
          vertical.photo,
        ),
      );
    const buyer = await buyerLogin(page);
    const walletBefore = await ensureWalletBalance(page.request, API, headers(buyer), 450000);
    const startAt = new Date(
      Math.ceil((Date.now() + 72 * 3600000) / 3600000) * 3600000,
    ).toISOString();
    const endAt = new Date(Date.parse(startAt) + 4 * 3600000).toISOString();
    const request = await data<ServiceRequest>(
      await page.request.post(`${API}/service-requests`, {
        headers: headers(buyer),
        data: {
          categoryId: category.id,
          requestType: 'OTHER',
          title: marker,
          status: 'OPEN',
          startAt,
          endAt,
          maxBudget: 500000,
          currency: 'IDR',
          originLocation: 'Jakarta',
          requestedAttributeValues: listings[0].attributeValues!.map((item) => ({
            categoryAttributeId: item.categoryAttributeId,
            value: item.value,
          })),
        },
      }),
    );
    const auction = await data<Auction>(
      await page.request.post(`${API}/auctions`, {
        headers: headers(buyer),
        data: {
          serviceRequestId: request.id,
          auctionType: 'REVERSE',
          title: marker,
          startAt: new Date(Date.now() - 1000).toISOString(),
          endAt: new Date(Date.now() + 3600000).toISOString(),
          startingPrice: 500000,
        },
      }),
    );
    expect(
      (
        await data<Auction>(
          await page.request.patch(`${API}/auctions/${auction.id}/publish`, {
            headers: headers(buyer),
          }),
        )
      ).status,
    ).toBe('OPEN');
    for (const [index, seller] of sellers.entries()) {
      const bid = await data<Bid>(
        await page.request.post(`${API}/bids`, {
          headers: headers(seller),
          data: {
            auctionId: auction.id,
            assetId: listings[index].id,
            amount: index === 0 ? 400000 : 450000,
          },
        }),
      );
      expect(bid.status).toBe('ACTIVE');
    }
    await page.goto(`/buyer/requests/${request.id}`);
    const offers = page.locator('article.bid-row');
    await expect(offers).toHaveCount(2);
    await expect(offers.first()).toContainText('400.000');
    await page.screenshot({ path: info.outputPath('01-two-offers.png'), fullPage: true });
    await offers
      .filter({ hasText: 'Vendor Demo 2' })
      .getByRole('button', { name: 'Pilih seller', exact: true })
      .click();
    const awarded = page.waitForResponse(
      (item) =>
        item.url() === `${API}/auctions/${auction.id}/select-winner` &&
        item.request().method() === 'PATCH',
    );
    await page
      .getByRole('dialog', { name: 'Pilih Vendor Demo 2?' })
      .getByRole('button', { name: 'Ya, pilih seller' })
      .click();
    const orderId = (await data<Auction>(await awarded)).order!.id;
    await page.goto(`/orders/${orderId}`);
    await page.getByRole('button', { name: 'Bayar sekarang', exact: true }).click();
    const payment = page.waitForResponse(
      (item) => item.url() === `${API}/payments` && item.request().method() === 'POST',
    );
    await page
      .getByRole('dialog', { name: 'Konfirmasi pembayaran' })
      .getByRole('button', { name: 'Konfirmasi dan bayar', exact: true })
      .click();
    expect((await data<Payment>(await payment)).amount).toBe(450000);
    const ready = await data<Order>(
      await page.request.patch(`${API}/orders/${orderId}/acknowledge`, {
        headers: headers(sellers[1]),
        data: { note: `${vertical.name} siap sesuai penawaran terpilih.` },
      }),
    );
    await page.reload();
    await expect(page.locator('.readiness-status')).toContainText(
      `${vertical.name} siap sesuai penawaran terpilih.`,
    );
    expect(ready).toMatchObject({
      status: 'CONFIRMED',
      amount: 450000,
      vendorId: sellers[1].user.id,
      bookingStartAt: startAt,
      bookingEndAt: endAt,
    });
    const walletAfter = await data<Wallet>(
      await page.request.get(`${API}/wallet/me`, { headers: headers(buyer) }),
    );
    expect(walletAfter.balance).toBe(walletBefore.balance - 450000);
    expect(
      (
        await page.request.get(`${API}/orders/${orderId}`, { headers: headers(sellers[0]) })
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.patch(`${API}/orders/${orderId}/complete`, {
          headers: headers(sellers[1]),
          data: { completionNote: 'Sengaja mencoba sebelum jadwal berakhir.' },
        })
      ).status(),
    ).toBe(409);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath('02-paid-ready.png'), fullPage: true });
    await info.attach('transaction', {
      body: JSON.stringify({
        marker,
        requestId: request.id,
        auctionId: auction.id,
        orderId,
        sellerId: sellers[1].user.id,
        status: ready.status,
        amount: ready.amount,
      }),
      contentType: 'application/json',
    });
  });
}
