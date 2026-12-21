import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';
const AUCTION_ORDER_ID = '73000000-0000-4000-8000-000000000001';
const RENTAL_ORDER_ID = '73000000-0000-4000-8000-000000000002';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function filteredPage(items: Record<string, unknown>[], url: string) {
  const query = new URL(url).searchParams;
  const status = query.get('status');
  const search = query.get('search')?.toLocaleLowerCase('id-ID');
  const page = Number(query.get('page') || 1);
  const limit = Number(query.get('limit') || 10);
  const filtered = items.filter((item) => {
    if (status && item['status'] !== status) return false;
    if (!search) return true;
    return JSON.stringify(item).toLocaleLowerCase('id-ID').includes(search);
  });
  const start = (page - 1) * limit;

  return {
    items: filtered.slice(start, start + limit),
    meta: {
      page,
      limit,
      total: filtered.length,
      totalPages: filtered.length ? Math.ceil(filtered.length / limit) : 0,
    },
  };
}

function parties() {
  return {
    buyer: {
      id: 'buyer-admin-inspection',
      name: 'Buyer Operasional',
      email: 'buyer.ops@example.test',
      verificationStatus: 'VERIFIED',
    },
    seller: {
      id: 'seller-admin-inspection',
      name: 'Seller Transportasi',
      email: 'seller.ops@example.test',
      verificationStatus: 'VERIFIED',
    },
  };
}

function auctionOrder(status = 'PENDING_PAYMENT') {
  const { buyer, seller } = parties();
  return {
    id: AUCTION_ORDER_ID,
    orderType: 'REVERSE_AUCTION',
    auctionId: 'auction-admin-inspection',
    winningBidId: 'bid-admin-inspection',
    serviceRequestId: 'request-admin-inspection',
    buyerId: buyer.id,
    vendorId: seller.id,
    amount: 850000,
    currency: 'IDR',
    status,
    paymentExpiresAt: status === 'PENDING_PAYMENT' ? '2099-08-05T10:00:00.000Z' : null,
    cancelledAt: status === 'CANCELLED' ? '2026-08-04T10:20:00.000Z' : null,
    createdAt: '2026-08-04T10:00:00.000Z',
    buyer,
    vendor: seller,
    auction: {
      id: 'auction-admin-inspection',
      title: 'Pengadaan kendaraan operasional',
      auctionType: 'REVERSE',
      status: 'CLOSED',
      startAt: '2026-08-02T10:00:00.000Z',
      endAt: '2026-08-03T10:00:00.000Z',
    },
    serviceRequest: {
      id: 'request-admin-inspection',
      buyerId: buyer.id,
      requestType: 'VEHICLE',
      title: 'Pengadaan kendaraan operasional',
      status: 'CLOSED',
      startAt: '2026-08-10T01:00:00.000Z',
      endAt: '2026-08-12T10:00:00.000Z',
      maxBudget: 1000000,
      currency: 'IDR',
    },
    timeline: [
      {
        id: 'timeline-auction-created',
        targetType: 'AUCTION_ORDER',
        orderId: AUCTION_ORDER_ID,
        actorId: buyer.id,
        eventType: 'ORDER_CREATED',
        fromStatus: null,
        toStatus: 'PENDING_PAYMENT',
        title: 'Pesanan dibuat',
        message: 'Buyer memilih penawaran seller.',
        occurredAt: '2026-08-04T10:00:00.000Z',
        createdAt: '2026-08-04T10:00:00.000Z',
        actor: buyer,
      },
    ],
  };
}

function rentalOrder(status = 'CONFIRMED') {
  const { buyer, seller } = parties();
  return {
    id: RENTAL_ORDER_ID,
    buyerId: buyer.id,
    vendorId: seller.id,
    assetId: 'asset-admin-inspection',
    availabilityId: 'availability-admin-inspection',
    priceAmount: 650000,
    currency: 'IDR',
    status,
    confirmedAt: '2026-08-04T09:30:00.000Z',
    completedAt: status === 'COMPLETED' ? '2026-08-04T11:00:00.000Z' : null,
    createdAt: '2026-08-04T09:00:00.000Z',
    buyer,
    vendor: seller,
    asset: {
      id: 'asset-admin-inspection',
      ownerId: seller.id,
      name: 'Ruang Rapat Nusantara',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Selatan',
    },
    availability: {
      id: 'availability-admin-inspection',
      assetId: 'asset-admin-inspection',
      status: 'RESERVED',
      startAt: '2026-08-10T02:00:00.000Z',
      endAt: '2026-08-10T10:00:00.000Z',
      priceAmount: 650000,
      currency: 'IDR',
    },
    timeline: [
      {
        id: 'timeline-rental-confirmed',
        targetType: 'RENTAL_ORDER',
        rentalOrderId: RENTAL_ORDER_ID,
        actorId: buyer.id,
        eventType: 'RENTAL_CONFIRMED',
        fromStatus: 'PENDING_PAYMENT',
        toStatus: 'CONFIRMED',
        title: 'Pembayaran dikonfirmasi',
        message: 'Pembayaran wallet simulasi berhasil.',
        occurredAt: '2026-08-04T09:30:00.000Z',
        createdAt: '2026-08-04T09:30:00.000Z',
        actor: buyer,
      },
    ],
  };
}

function paymentRecords() {
  const { buyer, seller } = parties();
  return [
    {
      id: 'payment-admin-inspection',
      payerId: buyer.id,
      walletId: 'wallet-admin-inspection',
      targetType: 'RENTAL_ORDER',
      simulationMode: 'WALLET',
      rentalOrderId: RENTAL_ORDER_ID,
      amount: 650000,
      currency: 'IDR',
      status: 'SUCCEEDED',
      paidAt: '2026-08-04T09:30:00.000Z',
      receiptNumber: 'SIM-2026-0001',
      receiptSnapshot: {
        transaction: { title: 'Ruang Rapat Nusantara' },
        parties: { buyer, seller },
      },
      createdAt: '2026-08-04T09:29:00.000Z',
      updatedAt: '2026-08-04T09:30:00.000Z',
    },
  ];
}

function walletRecords() {
  const { buyer } = parties();
  return [
    {
      id: 'wallet-transaction-top-up',
      walletId: 'wallet-admin-inspection',
      userId: buyer.id,
      type: 'TOP_UP',
      status: 'SUCCEEDED',
      amount: 1500000,
      currency: 'IDR',
      balanceBefore: 0,
      balanceAfter: 1500000,
      description: 'Isi saldo simulasi',
      referenceType: 'WALLET',
      referenceId: 'wallet-admin-inspection',
      createdAt: '2026-08-04T09:00:00.000Z',
      user: buyer,
    },
    {
      id: 'wallet-transaction-payment',
      walletId: 'wallet-admin-inspection',
      userId: buyer.id,
      paymentId: 'payment-admin-inspection',
      type: 'PAYMENT',
      status: 'SUCCEEDED',
      amount: 650000,
      currency: 'IDR',
      balanceBefore: 1500000,
      balanceAfter: 850000,
      description: 'Pembayaran Ruang Rapat Nusantara',
      referenceType: 'RENTAL_ORDER',
      referenceId: RENTAL_ORDER_ID,
      createdAt: '2026-08-04T09:30:00.000Z',
      user: buyer,
    },
  ];
}

async function loginAsAdmin(page: Page): Promise<void> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill('admin1@imaniprima.local');
  await form.getByLabel('Password').fill(PASSWORD);
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

for (const kind of ['AUCTION', 'RENTAL'] as const) {
  test(`admin gets an explanation before completing a future ${kind} service`, async ({
    page,
  }, testInfo) => {
    const schedule = {
      bookingStartAt: '2099-11-16T02:00:00.000Z',
      bookingEndAt: '2099-11-16T10:00:00.000Z',
    };
    const order = { ...auctionOrder('CONFIRMED'), ...schedule };
    const rental = { ...rentalOrder(), ...schedule };
    let completionRequests = 0;
    await page.route(/\/api\/v1\/orders\?.*$/, (route) =>
      route.fulfill({ json: apiData(filteredPage([order], route.request().url())) }),
    );
    await page.route(/\/api\/v1\/rentals\?.*$/, (route) =>
      route.fulfill({ json: apiData(filteredPage([rental], route.request().url())) }),
    );
    await page.route(/\/api\/v1\/(?:orders|rentals)\/[^/]+\/complete$/, (route) => {
      completionRequests++;
      return route.fulfill({ status: 409, json: { success: false } });
    });

    await loginAsAdmin(page);
    await page.getByRole('tab', { name: 'Marketplace', exact: true }).click();
    const row = page.locator('tr').filter({
      hasText: kind === 'AUCTION' ? order.auction.title : rental.asset.name,
    });
    const complete = row.getByRole('button', { name: 'Selesaikan', exact: true });
    await complete.click();
    const dialog = page.getByRole('alertdialog');
    await expect(
      dialog.getByRole('heading', { name: 'Pesanan belum dapat diselesaikan' }),
    ).toBeVisible();
    await expect(dialog).toContainText('Jadwal layanan belum dimulai.');
    await expect(dialog).toContainText('09.00 WIB');
    await expect(dialog.getByRole('textbox')).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Ya, selesai' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Mengerti' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    const bounds = await dialog.boundingBox();
    const viewport = page.viewportSize()!;
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
    await page.screenshot({
      path: testInfo.outputPath(`admin-${kind.toLowerCase()}-completion-blocked.png`),
      fullPage: false,
    });

    await dialog.getByRole('button', { name: 'Mengerti' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(complete).toBeFocused();
    await complete.click();
    await dialog.getByRole('button', { name: 'Tutup konfirmasi' }).focus();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: 'Mengerti' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(completionRequests).toBe(0);
  });
}

test('admin inspects and manages auction and rental orders from Marketplace', async ({
  page,
}, testInfo) => {
  let currentAuction = auctionOrder();
  let currentRental = rentalOrder();
  let submittedCancellationReason: string | null = null;
  let submittedCompletionNote: string | null = null;
  let submittedMarkAsPaidNote: string | null = null;
  let submittedMarkAsPaidKey: string | null = null;
  let currentPayments = paymentRecords();
  const additionalAuctionOrders = Array.from({ length: 10 }, (_, index) => ({
    ...auctionOrder(),
    id: `74000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    auction: {
      ...auctionOrder().auction,
      title: `Permintaan operasional ${index + 2}`,
    },
  }));

  await page.route(/\/api\/v1\/orders\?.*$/, (route) =>
    route.fulfill({
      json: apiData(
        filteredPage([currentAuction, ...additionalAuctionOrders], route.request().url()),
      ),
    }),
  );
  await page.route(/\/api\/v1\/rentals\?.*$/, (route) =>
    route.fulfill({
      json: apiData(filteredPage([currentRental], route.request().url())),
    }),
  );
  await page.route('**/api/v1/admin/dashboard/summary*', (route) =>
    route.fulfill({
      json: apiData({
        orders: {
          auctionOrdersByStatus: { PENDING_PAYMENT: 11 },
          rentalOrdersByStatus: { CONFIRMED: 1 },
        },
      }),
    }),
  );
  await page.route(/\/api\/v1\/payments\?.*$/, (route) =>
    route.fulfill({ json: apiData(filteredPage(currentPayments, route.request().url())) }),
  );
  await page.route('**/api/v1/marketplace-config', (route) =>
    route.fulfill({
      json: apiData({
        id: 'marketplace-config-admin-inspection',
        listingApprovalRequired: true,
        sellerKybRequired: true,
        buyerKycRequired: true,
        buyerKycThresholdAmount: 5000000,
        marketplaceMode: 'MULTI_SELLER',
        defaultCurrency: 'IDR',
        paymentSimulationMode: 'MARK_AS_PAID',
      }),
    }),
  );
  await page.route('**/api/v1/payments/mark-as-paid', (route) => {
    const payload = route.request().postDataJSON() as {
      targetType: string;
      targetId: string;
      note?: string;
    };
    submittedMarkAsPaidNote = payload.note || null;
    submittedMarkAsPaidKey = route.request().headers()['idempotency-key'] || null;
    const selectedIndex = additionalAuctionOrders.findIndex(
      (order) => order.id === payload.targetId,
    );
    if (selectedIndex >= 0) {
      additionalAuctionOrders[selectedIndex] = {
        ...additionalAuctionOrders[selectedIndex],
        status: 'CONFIRMED',
        paymentExpiresAt: null,
      };
    }
    const markedPayment = {
      id: 'payment-marked-paid-admin-inspection',
      payerId: parties().buyer.id,
      markedPaidById: 'admin-admin-inspection',
      targetType: payload.targetType,
      simulationMode: 'MARK_AS_PAID',
      orderId: payload.targetId,
      amount: 850000,
      currency: 'IDR',
      status: 'SUCCEEDED',
      paidAt: '2026-08-04T10:35:00.000Z',
      markedPaidNote: payload.note,
      receiptNumber: 'SIM-2026-0002',
      receiptSnapshot: {
        transaction: { title: 'Permintaan operasional 2' },
        parties: parties(),
      },
      createdAt: '2026-08-04T10:35:00.000Z',
      updatedAt: '2026-08-04T10:35:00.000Z',
    };
    currentPayments = [markedPayment, ...currentPayments];
    return route.fulfill({ status: 201, json: apiData(markedPayment) });
  });
  await page.route(/\/api\/v1\/wallet\/transactions\/all\?.*$/, (route) =>
    route.fulfill({ json: apiData(filteredPage(walletRecords(), route.request().url())) }),
  );
  await page.route(`**/api/v1/orders/${AUCTION_ORDER_ID}`, (route) =>
    route.fulfill({ json: apiData(currentAuction) }),
  );
  await page.route(`**/api/v1/orders/${AUCTION_ORDER_ID}/cancel`, (route) => {
    submittedCancellationReason =
      (route.request().postDataJSON() as { reason?: string }).reason || null;
    currentAuction = auctionOrder('CANCELLED');
    return route.fulfill({ json: apiData(currentAuction) });
  });
  await page.route(`**/api/v1/rentals/${RENTAL_ORDER_ID}`, (route) =>
    route.fulfill({ json: apiData(currentRental) }),
  );
  await page.route(`**/api/v1/rentals/${RENTAL_ORDER_ID}/complete`, (route) => {
    submittedCompletionNote =
      (route.request().postDataJSON() as { completionNote?: string }).completionNote || null;
    currentRental = rentalOrder('COMPLETED');
    return route.fulfill({ json: apiData(currentRental) });
  });

  await loginAsAdmin(page);
  await page.getByRole('tab', { name: 'Marketplace', exact: true }).click();

  const auctionPanel = page.locator('.market-panel').filter({
    has: page.getByRole('heading', { name: 'Pesanan hasil penawaran seller' }),
  });
  await auctionPanel.getByRole('button', { name: 'Berikutnya' }).click();
  await expect(auctionPanel.getByText('Halaman 2 dari 2')).toBeVisible();
  await auctionPanel.getByRole('button', { name: 'Sebelumnya' }).click();
  await expect(auctionPanel.getByText('Halaman 1 dari 2')).toBeVisible();

  await page.locator('#market-status').selectOption('CONFIRMED');
  await expect(page.getByText('Tidak ada pesanan Lelang balik')).toBeVisible();
  await expect(page.getByText('Ruang Rapat Nusantara')).toBeVisible();

  await page.locator('#market-search').fill('Ruang Rapat');
  await page.getByRole('button', { name: 'Cari', exact: true }).click();
  await expect(page.locator('.market-result-summary')).toContainText('1transaksi ditemukan');
  await page.locator('#market-type').selectOption('RENTAL');
  await expect(page.getByRole('heading', { name: 'Pesanan hasil penawaran seller' })).toHaveCount(
    0,
  );
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(page.locator('.market-result-summary')).toContainText('12transaksi ditemukan');
  await expectNoHorizontalOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-market-workspace.png'),
    fullPage: false,
  });

  await page.getByRole('tab', { name: 'Keuangan', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Arus pembayaran marketplace' })).toBeVisible();
  await expect(page.locator('.finance-simulation-notice')).toHaveCount(0);
  await expect(page.getByText('Bukti SIM-2026-0001')).toBeVisible();
  await expect(page.getByText('Pembayaran Ruang Rapat Nusantara')).toBeVisible();
  await expect(page.getByText('Tandai dibayar aktif')).toBeVisible();

  const settlementRow = page.locator('article.settlement-row').filter({
    hasText: 'Permintaan operasional 2',
  });
  await settlementRow.getByRole('button', { name: 'Tandai lunas' }).click();
  await expect(
    page.getByRole('heading', { name: 'Tandai transaksi ini sebagai lunas?' }),
  ).toBeVisible();
  await page
    .getByLabel('Catatan internal Opsional')
    .fill('Pembayaran simulasi telah diverifikasi oleh Admin operasional.');
  await page.getByRole('button', { name: 'Konfirmasi lunas' }).click();
  await expect(page.getByText('Pembayaran berhasil ditandai lunas.')).toBeVisible();
  await expect(settlementRow).toHaveCount(0);
  await expect(page.getByText('Bukti SIM-2026-0002')).toBeVisible();
  expect(submittedMarkAsPaidNote).toBe(
    'Pembayaran simulasi telah diverifikasi oleh Admin operasional.',
  );
  expect(submittedMarkAsPaidKey).toBeTruthy();
  await expectNoHorizontalOverflow(page);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-finance-workspace.png'),
    fullPage: false,
  });
  await page.getByRole('tab', { name: 'Marketplace', exact: true }).click();

  const auctionRow = page.locator('tr').filter({ hasText: 'Pengadaan kendaraan operasional' });
  await auctionRow.getByRole('link', { name: 'Tinjau' }).click();
  await expect(page).toHaveURL(`/orders/${AUCTION_ORDER_ID}`);
  await expect(page.getByText('Pengawasan Admin', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Buyer Operasional', { exact: true })).toBeVisible();
  await expect(page.getByText('Seller Transportasi', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Batalkan pesanan' }).click();
  await expect(page.getByText('Batalkan pesanan ini?')).toBeVisible();
  await page
    .getByLabel('Alasan pembatalan')
    .fill('Jadwal layanan tidak lagi tersedia untuk transaksi ini.');
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('admin-order-cancel-dialog.png'),
    fullPage: false,
  });
  await page.getByRole('button', { name: 'Ya, batalkan' }).click();
  await expect(page.getByText('Pesanan reverse auction berhasil dibatalkan.')).toBeVisible();
  expect(submittedCancellationReason).toBe(
    'Jadwal layanan tidak lagi tersedia untuk transaksi ini.',
  );
  await expect(page.locator('.order-status')).toHaveText('Dibatalkan');
  await expectNoHorizontalOverflow(page);

  await page.getByRole('link', { name: 'Kembali ke operasional' }).click();
  await expect(page).toHaveURL(/\/admin\?section=orders$/);
  await expect(
    page.getByRole('heading', { name: 'Pesanan dari ketersediaan produk' }),
  ).toBeVisible();

  const rentalRow = page.locator('tr').filter({ hasText: 'Ruang Rapat Nusantara' });
  await rentalRow.getByRole('link', { name: 'Tinjau' }).click();
  await expect(page).toHaveURL(`/orders/rentals/${RENTAL_ORDER_ID}`);
  await expect(page.getByRole('heading', { name: 'Pengawasan pesanan sewa' })).toBeVisible();
  await expect(page.getByText('Pembayaran wallet simulasi berhasil.')).toBeVisible();

  await page.getByRole('button', { name: 'Tandai layanan selesai' }).click();
  await expect(page.getByText('Tandai pesanan selesai?')).toBeVisible();
  await page
    .getByLabel('Catatan pelaksanaan')
    .fill('Pemenuhan telah diperiksa dan sesuai dengan pesanan.');
  await page.getByRole('button', { name: 'Ya, selesai' }).click();
  await expect(page.getByText('Pemenuhan sewa berhasil ditandai selesai.')).toBeVisible();
  expect(submittedCompletionNote).toBe('Pemenuhan telah diperiksa dan sesuai dengan pesanan.');
  await expect(page.locator('.order-status')).toHaveText('Selesai');
  await expectNoHorizontalOverflow(page);

  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: testInfo.outputPath('admin-rental-order-completed.png'),
    fullPage: true,
  });
});
