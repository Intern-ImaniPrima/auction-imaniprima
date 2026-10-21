import { expect, Page, test } from '@playwright/test';

const auctionId = '50000000-0000-4000-8000-000000000088';
const requestId = '40000000-0000-4000-8000-000000000088';
const openRequestId = '40000000-0000-4000-8000-000000000087';
const categoryId = 'c0000000-0000-4000-8000-000000000088';
const categoryAttributeId = 'd0000000-0000-4000-8000-000000000088';
const handlingAttributeId = 'd0000000-0000-4000-8000-000000000087';
const historicalAttributeId = 'd0000000-0000-4000-8000-000000000086';
const winningBidId = '60000000-0000-4000-8000-000000000088';
const orderId = '70000000-0000-4000-8000-000000000088';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function pageResult(items: unknown[]) {
  return apiData({
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
  });
}

function workspaceResult(items: unknown[]) {
  return apiData({
    items,
    meta: { page: 1, limit: 6, total: items.length, totalPages: items.length ? 1 : 0 },
    facets: {
      all: items.length,
      active: items.length,
      drafts: 0,
      bidding: Math.min(1, items.length),
      selected: 0,
      completed: 0,
    },
  });
}

async function loginAsBuyer(page: Page, email = 'buyer1@imaniprima.local'): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');

  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill('ImaniPrima@2026');
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/rentals$/);
}

async function mockBuyerWorkspace(page: Page): Promise<void> {
  const now = Date.now();
  const buyerId = await page.evaluate(() => {
    const storedUser = localStorage.getItem('auction_session_user');
    return storedUser ? JSON.parse(storedUser).id : null;
  });
  if (!buyerId) throw new Error('Authenticated buyer session was not found.');
  const serviceStart = new Date(now + 96 * 3_600_000).toISOString();
  const serviceEnd = new Date(now + 104 * 3_600_000).toISOString();
  const auctionStart = new Date(now - 3_600_000).toISOString();
  const auctionEnd = new Date(now - 10 * 60_000).toISOString();

  const capacityAttribute = {
    id: categoryAttributeId,
    categoryId,
    attributeTypeId: 'b0000000-0000-4000-8000-000000000088',
    label: 'Kapasitas Dokumen Harian',
    isRequired: true,
    isFilterable: true,
    isActive: true,
    sortOrder: 0,
    attributeType: {
      id: 'b0000000-0000-4000-8000-000000000088',
      code: 'NUMERIC_SPEC',
      name: 'Numeric Spec',
      valueType: 'NUMBER',
    },
  };
  const handlingAttribute = {
    id: handlingAttributeId,
    categoryId,
    attributeTypeId: 'b0000000-0000-4000-8000-000000000087',
    label: 'Tingkat Penanganan',
    isRequired: true,
    isFilterable: true,
    isActive: true,
    options: { values: ['STANDARD', 'SECURE', 'PRIORITY'] },
    sortOrder: 1,
    attributeType: {
      id: 'b0000000-0000-4000-8000-000000000087',
      code: 'SINGLE_SELECT_SPEC',
      name: 'Single Select Spec',
      valueType: 'SINGLE_SELECT',
    },
  };
  const historicalAttribute = {
    id: historicalAttributeId,
    categoryId,
    attributeTypeId: 'b0000000-0000-4000-8000-000000000086',
    label: 'Metode Verifikasi Lama',
    isRequired: false,
    isFilterable: false,
    isActive: false,
    sortOrder: 2,
    attributeType: {
      id: 'b0000000-0000-4000-8000-000000000086',
      code: 'TEXT_SPEC',
      name: 'Text Spec',
      valueType: 'TEXT',
    },
  };
  const category = {
    id: categoryId,
    name: 'Layanan Kurir',
    slug: 'courier-service',
    description: 'Layanan kurir dokumen',
    durationUnit: 'day',
    status: 'ACTIVE',
    attributes: [capacityAttribute, handlingAttribute, historicalAttribute],
  };
  const request = {
    id: requestId,
    buyerId,
    categoryId,
    requestType: 'OTHER',
    title: 'Distribusi dokumen kontrak regional',
    description: 'Pengambilan dokumen dari kantor pusat dan pengantaran pada hari yang sama.',
    originLocation: 'Jakarta Selatan',
    destinationLocation: 'Jakarta Pusat',
    startAt: serviceStart,
    endAt: serviceEnd,
    maxBudget: 500000,
    currency: 'IDR',
    status: 'ON_AUCTION',
    createdAt: new Date(now - 24 * 3_600_000).toISOString(),
    category: { ...category, attributes: undefined },
    requestedAttributeValues: [
      {
        id: '90000000-0000-4000-8000-000000000088',
        serviceRequestId: requestId,
        categoryAttributeId,
        value: 20,
        normalizedNumber: 20,
        categoryAttribute: capacityAttribute,
      },
      {
        id: '90000000-0000-4000-8000-000000000087',
        serviceRequestId: requestId,
        categoryAttributeId: handlingAttributeId,
        value: 'PRIORITY',
        normalizedText: 'PRIORITY',
        categoryAttribute: handlingAttribute,
      },
      {
        id: '90000000-0000-4000-8000-000000000086',
        serviceRequestId: requestId,
        categoryAttributeId: historicalAttributeId,
        value: 'MANUAL',
        normalizedText: 'MANUAL',
        categoryAttribute: historicalAttribute,
      },
    ],
  };
  const openRequest = {
    ...request,
    id: openRequestId,
    title: 'Pengiriman arsip cabang berikutnya',
    status: 'OPEN',
    startAt: new Date(now + 144 * 3_600_000).toISOString(),
    endAt: new Date(now + 152 * 3_600_000).toISOString(),
    requestedAttributeValues: request.requestedAttributeValues.map((value) => ({
      ...value,
      id: `${value.id.slice(0, -1)}6`,
      serviceRequestId: openRequestId,
    })),
  };
  const auction = {
    id: auctionId,
    creatorId: request.buyerId,
    serviceRequestId: requestId,
    title: 'Lelang balik distribusi dokumen regional',
    description: 'Pengadaan layanan distribusi dokumen.',
    auctionType: 'REVERSE',
    status: 'OPEN',
    startAt: auctionStart,
    endAt: auctionEnd,
    startingPrice: 500000,
    bidStepAmount: 10000,
    currency: 'IDR',
    createdAt: new Date(now - 2 * 3_600_000).toISOString(),
    serviceRequest: request,
  };
  const bids = [
    {
      id: '60000000-0000-4000-8000-000000000089',
      auctionId,
      bidderId: '10000000-0000-4000-8000-000000000003',
      assetId: '20000000-0000-4000-8000-000000000003',
      amount: 460000,
      currency: 'IDR',
      status: 'ACTIVE',
      notes: 'Termasuk pengambilan dan serah terima digital.',
      submittedAt: new Date(now - 45 * 60_000).toISOString(),
      bidder: {
        id: '10000000-0000-4000-8000-000000000003',
        name: 'PT Lintas Dokumen',
        email: 'lintas@example.test',
        verificationStatus: 'VERIFIED',
      },
      asset: {
        id: '20000000-0000-4000-8000-000000000003',
        ownerId: '10000000-0000-4000-8000-000000000003',
        categoryId,
        name: 'Armada Kurir Standar',
        assetType: 'COURIER_SERVICE',
        status: 'ACTIVE',
        baseLocation: 'Jakarta Barat',
        serviceArea: 'DKI Jakarta',
      },
    },
    {
      id: winningBidId,
      auctionId,
      bidderId: '10000000-0000-4000-8000-000000000004',
      assetId: '20000000-0000-4000-8000-000000000004',
      amount: 420000,
      currency: 'IDR',
      status: 'ACTIVE',
      notes: 'Kurir prioritas, bukti serah terima, dan pelacakan sudah termasuk.',
      submittedAt: new Date(now - 30 * 60_000).toISOString(),
      bidder: {
        id: '10000000-0000-4000-8000-000000000004',
        name: 'PT Kurir Prioritas',
        email: 'prioritas@example.test',
        verificationStatus: 'VERIFIED',
      },
      asset: {
        id: '20000000-0000-4000-8000-000000000004',
        ownerId: '10000000-0000-4000-8000-000000000004',
        categoryId,
        name: 'Priority Document Fleet',
        assetType: 'COURIER_SERVICE',
        status: 'ACTIVE',
        baseLocation: 'Jakarta Pusat',
        serviceArea: 'DKI Jakarta',
      },
    },
  ];
  let walletBalance = 300000;
  let orderPaid = false;

  const wallet = () => ({
    id: '80000000-0000-4000-8000-000000000088',
    userId: request.buyerId,
    balance: walletBalance,
    currency: 'IDR',
    createdAt: new Date(now - 48 * 3_600_000).toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const order = () => {
    const selectedBid = bids.find((bid) => bid.id === winningBidId)!;
    const createdAt = new Date(now - 5 * 60_000).toISOString();

    return {
      id: orderId,
      orderType: 'REVERSE_AUCTION',
      auctionId,
      winningBidId,
      buyerId: request.buyerId,
      vendorId: selectedBid.bidderId,
      assetId: selectedBid.assetId,
      serviceRequestId: requestId,
      amount: selectedBid.amount,
      currency: 'IDR',
      status: orderPaid ? 'CONFIRMED' : 'PENDING_PAYMENT',
      paymentExpiresAt: new Date(now + 30 * 60_000).toISOString(),
      confirmedAt: orderPaid ? new Date().toISOString() : null,
      cancelledAt: null,
      completedAt: null,
      createdAt,
      updatedAt: new Date().toISOString(),
      buyer: {
        id: request.buyerId,
        name: 'Buyer Demo 1',
        email: 'buyer1@imaniprima.local',
        verificationStatus: 'VERIFIED',
      },
      vendor: selectedBid.bidder,
      auction: {
        id: auctionId,
        title: auction.title,
        auctionType: 'REVERSE',
        status: 'CLOSED',
        startAt: auctionStart,
        endAt: auctionEnd,
      },
      winningBid: {
        id: winningBidId,
        bidderId: selectedBid.bidderId,
        amount: selectedBid.amount,
        currency: 'IDR',
        status: 'WINNING',
        submittedAt: selectedBid.submittedAt,
      },
      serviceRequest: {
        id: requestId,
        buyerId: request.buyerId,
        requestType: request.requestType,
        title: request.title,
        status: 'CLOSED',
        startAt: serviceStart,
        endAt: serviceEnd,
        maxBudget: request.maxBudget,
        currency: 'IDR',
      },
      timeline: [
        {
          id: 'e0000000-0000-4000-8000-000000000088',
          targetType: 'AUCTION_ORDER',
          orderId,
          actorId: request.buyerId,
          eventType: 'ORDER_CREATED',
          fromStatus: null,
          toStatus: 'PENDING_PAYMENT',
          title: 'Pesanan lelang dibuat',
          message: 'PT Kurir Prioritas dipilih sebagai seller pemenang.',
          occurredAt: createdAt,
          createdAt,
          actor: {
            id: request.buyerId,
            name: 'Buyer Demo 1',
            email: 'buyer1@imaniprima.local',
          },
        },
        ...(orderPaid
          ? [
              {
                id: 'e0000000-0000-4000-8000-000000000089',
                targetType: 'AUCTION_ORDER',
                orderId,
                actorId: request.buyerId,
                eventType: 'PAYMENT_SUCCEEDED',
                fromStatus: 'PENDING_PAYMENT',
                toStatus: 'CONFIRMED',
                title: 'Pembayaran simulasi berhasil',
                message: 'Pesanan telah dikonfirmasi dan siap dipenuhi seller.',
                occurredAt: new Date().toISOString(),
                createdAt: new Date().toISOString(),
                actor: {
                  id: request.buyerId,
                  name: 'Buyer Demo 1',
                  email: 'buyer1@imaniprima.local',
                },
              },
            ]
          : []),
      ],
    };
  };

  await page.route('**/api/v1/service-requests/me/workspace?*', (route) =>
    route.fulfill({ json: workspaceResult([request, openRequest]) }),
  );
  await page.route(`**/api/v1/service-requests/${requestId}`, (route) =>
    route.fulfill({ json: apiData(request) }),
  );
  await page.route(`**/api/v1/service-requests/${openRequestId}`, (route) =>
    route.fulfill({ json: apiData(openRequest) }),
  );
  await page.route('**/api/v1/auctions/me?*', (route) =>
    route.fulfill({ json: pageResult([auction]) }),
  );
  await page.route('**/api/v1/categories?*', (route) =>
    route.fulfill({ json: pageResult([category]) }),
  );
  await page.route(`**/api/v1/bids?*auctionId=${auctionId}*`, (route) =>
    route.fulfill({ json: pageResult(bids) }),
  );
  await page.route(`**/api/v1/auctions/${auctionId}/select-winner`, (route) => {
    const selectedBid = bids.find((bid) => bid.id === winningBidId)!;
    route.fulfill({
      json: apiData({
        ...auction,
        status: 'CLOSED',
        closedAt: new Date().toISOString(),
        serviceRequest: { ...request, status: 'CLOSED' },
        order: {
          id: orderId,
          orderType: 'REVERSE_AUCTION',
          winningBidId,
          buyerId: request.buyerId,
          vendorId: selectedBid.bidderId,
          amount: selectedBid.amount,
          currency: 'IDR',
          status: 'PENDING_PAYMENT',
          createdAt: new Date().toISOString(),
        },
      }),
    });
  });
  await page.route(`**/api/v1/orders/${orderId}`, (route) =>
    route.fulfill({ json: apiData(order()) }),
  );
  await page.route('**/api/v1/wallet/me', (route) => route.fulfill({ json: apiData(wallet()) }));
  await page.route('**/api/v1/wallet/top-ups', (route) => {
    const payload = route.request().postDataJSON();
    expect(payload).toEqual(expect.objectContaining({ amount: 120000, currency: 'IDR' }));
    walletBalance += payload.amount;
    route.fulfill({ status: 201, json: apiData(wallet()) });
  });
  await page.route('**/api/v1/payments', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      targetType: 'AUCTION_ORDER',
      targetId: orderId,
    });
    orderPaid = true;
    walletBalance -= 420000;
    route.fulfill({
      status: 201,
      json: apiData({
        id: 'a0000000-0000-4000-8000-000000000088',
        payerId: request.buyerId,
        walletId: wallet().id,
        orderId,
        rentalOrderId: null,
        targetType: 'AUCTION_ORDER',
        amount: 420000,
        currency: 'IDR',
        status: 'SUCCEEDED',
        paidAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
    });
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function capture(page: Page, path: string, fullPage = true): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  await page.screenshot({ path, fullPage });
}

test('seeded buyer sees the real reverse-auction opportunity from PostgreSQL', async ({
  page,
}, testInfo) => {
  await loginAsBuyer(page, 'buyer2@imaniprima.local');
  await page.goto('/buyer/requests');

  await expect(page.getByRole('heading', { name: 'Kebutuhan saya' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Filter status kebutuhan' })).toBeVisible();
  await expect(page.locator('app-buyer-request-card')).toHaveCount(6);
  await expect(page.getByText('Menampilkan 6 dari 7 kebutuhan')).toBeVisible();
  await page.getByRole('button', { name: 'Muat 1 kebutuhan lagi' }).click();
  await expect(page.locator('app-buyer-request-card')).toHaveCount(7);
  const seededRequest = page
    .locator('app-buyer-request-card')
    .filter({ hasText: 'Pickup Dokumen Harian - Reverse Auction' });
  await expect(seededRequest).toBeVisible();
  await expect(seededRequest.getByText('Rp430.000')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-request-list.png'));

  await seededRequest
    .getByRole('link', { name: 'Lihat detail Pickup Dokumen Harian - Reverse Auction' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'Pickup Dokumen Harian - Reverse Auction' }),
  ).toBeVisible();
  const seededBid = page.locator('article.bid-row').filter({ hasText: 'Vendor Demo 2' });
  await expect(seededBid).toBeVisible();
  await expect(seededBid.getByText('Rp430.000')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Kembali ke kebutuhan saya' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-seeded-detail.png'));
});

test('buyer selects a reverse-auction winner and completes simulated payment', async ({
  page,
}, testInfo) => {
  await loginAsBuyer(page);
  await mockBuyerWorkspace(page);
  await page.goto('/buyer/requests');

  await expect(page.getByRole('heading', { name: 'Kebutuhan saya' })).toBeVisible();
  const requestCard = page
    .locator('app-buyer-request-card')
    .filter({ hasText: 'Distribusi dokumen kontrak regional' });
  await expect(requestCard.getByText('Rp420.000')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-request-list.png'));

  await requestCard
    .getByRole('link', { name: 'Lihat detail Distribusi dokumen kontrak regional' })
    .click();
  await expect(page).toHaveURL(new RegExp(`/buyer/requests/${requestId}$`));
  await expect(
    page.getByRole('heading', { name: 'Distribusi dokumen kontrak regional' }),
  ).toBeVisible();
  await expect(page.getByText('Kapasitas Dokumen Harian')).toBeVisible();
  await expect(page.getByText('Prioritas', { exact: true })).toBeVisible();
  const historicalSpecification = page
    .locator('.specification-list')
    .filter({ hasText: 'Metode Verifikasi Lama' });
  await expect(historicalSpecification.getByText('Metode Verifikasi Lama')).toBeVisible();
  await expect(historicalSpecification.getByText('Historis', { exact: true })).toBeVisible();
  await expect(historicalSpecification.getByText('MANUAL', { exact: true })).toBeVisible();

  const bestOffer = page.locator('article.bid-row').filter({ hasText: 'PT Kurir Prioritas' });
  await expect(bestOffer.getByText('Rp420.000')).toBeVisible();
  await expect(bestOffer.getByText('Hemat Rp80.000')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pilih penawaran terbaik' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-bid-comparison.png'));

  await bestOffer.getByRole('button', { name: 'Pilih seller' }).click();
  const winnerDialog = page.getByRole('dialog', { name: 'Pilih PT Kurir Prioritas?' });
  await expect(winnerDialog).toBeVisible();
  await winnerDialog.getByRole('button', { name: 'Ya, pilih seller' }).click();

  await expect(page.getByText('Seller berhasil dipilih')).toBeVisible();
  await expect(page.getByText('Seller terpilih. Pesanan baru sudah dibuat')).toBeVisible();
  const winnerPanel = page
    .getByRole('complementary')
    .filter({ hasText: 'Seller berhasil dipilih' });
  await expect(winnerPanel.getByText('Rp420.000')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-winner-selected.png'));

  await page.getByRole('link', { name: 'Buka pesanan' }).last().click();
  await expect(page).toHaveURL(new RegExp(`/orders/${orderId}$`));
  await expect(page.getByRole('heading', { name: 'Selesaikan pembayaran pesanan' })).toBeVisible();
  await expect(page.getByText('PT Kurir Prioritas', { exact: true })).toBeVisible();
  await expect(page.getByText('Saldo kurang')).toBeVisible();
  await expect(page.getByText('Rp120.000')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-auction-checkout.png'));

  await page.getByRole('button', { name: 'Top up saldo' }).click();
  await expect(page.getByText('Saldo mencukupi')).toBeVisible();
  await page.getByRole('button', { name: 'Bayar sekarang' }).click();
  const paymentReview = page.getByRole('dialog', { name: 'Konfirmasi pembayaran' });
  await expect(paymentReview).toBeVisible();
  await paymentReview.getByRole('button', { name: 'Konfirmasi dan bayar', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Pesanan sudah dikonfirmasi' })).toBeVisible();
  await expect(page.getByText('Pembayaran tercatat dan pesanan aktif')).toBeVisible();
  await expect(page.getByText('Pembayaran simulasi berhasil', { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-auction-confirmed.png'));
});

test('buyer can prepare a category-driven request and a new auction period', async ({
  page,
}, testInfo) => {
  await loginAsBuyer(page);
  await mockBuyerWorkspace(page);
  await page.goto('/buyer/requests');

  await page.getByRole('button', { name: 'Buat kebutuhan baru' }).first().click();
  await expect(page).toHaveURL(/\/buyer\/requests\/new$/);
  await expect(page.getByRole('heading', { name: 'Buat kebutuhan layanan' })).toBeVisible();
  const requestEditor = page.locator('form.request-editor');
  await requestEditor.getByLabel('Kategori marketplace').selectOption(categoryId);
  await expect(requestEditor.getByLabel('Kapasitas Dokumen Harian')).toBeVisible();
  await expect(requestEditor.getByLabel('Tingkat Penanganan')).toBeVisible();
  await expect(requestEditor.getByLabel('Metode Verifikasi Lama')).toHaveCount(0);
  await requestEditor.getByLabel('Kapasitas Dokumen Harian').fill('180');
  await requestEditor.getByLabel('Tingkat Penanganan').selectOption('PRIORITY');
  await requestEditor.getByLabel('Judul kebutuhan').fill('Distribusi arsip cabang baru');
  await requestEditor
    .getByLabel('Ruang lingkup')
    .fill('Pengambilan dan distribusi arsip ke kantor cabang dalam satu hari kerja.');
  await requestEditor.getByLabel('Lokasi awal').fill('Jakarta Selatan');
  await requestEditor.getByLabel('Lokasi tujuan').fill('Jakarta Pusat');
  await expect(page.getByText('Ringkasan draft')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-request-form.png'));

  await page.getByRole('button', { name: 'Lanjut ke jadwal' }).click();
  await expect(page.getByRole('heading', { name: 'Jadwal dan anggaran' })).toBeVisible();
  const serviceStart = new Date(Date.now() + 120 * 3_600_000);
  const serviceEnd = new Date(Date.now() + 128 * 3_600_000);
  await requestEditor.getByLabel('Mulai layanan').fill(serviceStart.toISOString().slice(0, 16));
  await requestEditor.getByLabel('Selesai layanan').fill(serviceEnd.toISOString().slice(0, 16));
  await requestEditor.getByLabel('Anggaran maksimum').fill('750000');
  await page.getByRole('button', { name: 'Review draft' }).click();
  await expect(page.getByRole('heading', { name: 'Review kebutuhan' })).toBeVisible();
  await expect(page.getByText('Distribusi arsip cabang baru')).toBeVisible();
  await expect(page.getByText('Rp750.000')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-request-review.png'));
  await page.getByRole('link', { name: 'Kembali ke Lelang Balik' }).click();

  await page.getByRole('link', { name: 'Lihat detail Pengiriman arsip cabang berikutnya' }).click();
  await page.locator('.detail-heading').getByRole('button', { name: 'Atur lelang balik' }).click();
  const auctionDialog = page.getByRole('dialog', { name: 'Atur lelang balik' });
  await expect(auctionDialog.getByLabel('Harga awal')).toHaveValue('500000');
  await expect(
    auctionDialog.getByText('Penawaran harus ditutup sebelum jadwal layanan dimulai.'),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-auction-form.png'), false);
});
