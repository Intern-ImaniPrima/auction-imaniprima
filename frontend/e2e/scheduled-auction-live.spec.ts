import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { Asset, Auction, Bid, ServiceRequest } from '../src/app/core/models';
import { UAT_API as API, buyerLogin, data, headers, login } from './support/uat-marketplace';

test('scheduled reverse opens by its real worker and the visible page catches up without reload', async ({
  page,
}, info) => {
  test.setTimeout(130000);
  const seller = await login(page.request, 'vendor1');
  const buyer = await buyerLogin(page);
  const listing = await data<Asset>(
    await page.request.get(`${API}/assets/20000000-0000-4000-8000-000000000001`, {
      headers: headers(seller),
    }),
  );
  const title = `UAT scheduled ${randomUUID().slice(0, 8)}`;
  const request = await data<ServiceRequest>(
    await page.request.post(`${API}/service-requests`, {
      headers: headers(buyer),
      data: {
        categoryId: listing.categoryId,
        requestType: 'OTHER',
        title,
        status: 'OPEN',
        startAt: new Date(Date.now() + 86400000).toISOString(),
        endAt: new Date(Date.now() + 90000000).toISOString(),
        maxBudget: 500000,
        requestedAttributeValues: listing.attributeValues!.map((item) => ({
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
        title,
        serviceRequestId: request.id,
        auctionType: 'REVERSE',
        startAt: new Date(Date.now() + 15000).toISOString(),
        endAt: new Date(Date.now() + 300000).toISOString(),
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
  ).toBe('SCHEDULED');
  await page.goto(`/auctions/${auction.id}`);
  await expect(page.locator('.auction-status')).toContainText('Terjadwal');
  await page.screenshot({ path: info.outputPath('01-scheduled.png'), fullPage: true });
  await expect(page.locator('.auction-status')).toContainText('Menerima penawaran', {
    timeout: 100000,
  });
  const bid = await data<Bid>(
    await page.request.post(`${API}/bids`, {
      headers: headers(seller),
      data: { auctionId: auction.id, assetId: listing.id, amount: 450000 },
    }),
  );
  expect(bid.status).toBe('ACTIVE');
  await page.screenshot({ path: info.outputPath('02-worker-open.png'), fullPage: true });
  await info.attach('scheduled-auction', {
    body: JSON.stringify({ requestId: request.id, auctionId: auction.id, bidId: bid.id }),
    contentType: 'application/json',
  });
});
