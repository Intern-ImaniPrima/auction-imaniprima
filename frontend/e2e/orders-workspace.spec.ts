import { expect, Page, test } from '@playwright/test';

const PASSWORD = 'ImaniPrima@2026';
const AUCTION_ORDER_ID = '70000000-0000-4000-8000-000000000091';
const CANCELLED_ORDER_ID = '70000000-0000-4000-8000-000000000092';
const RENTAL_ORDER_ID = '70000000-0000-4000-8000-000000000093';
const FULFILLMENT_EVIDENCE_ID = '72000000-0000-4000-8000-000000000093';

function apiData<T>(data: T) {
  return { success: true, message: 'OK', data };
}

function pageResult(items: unknown[]) {
  return apiData({
    items,
    meta: { page: 1, limit: 50, total: items.length, totalPages: items.length ? 1 : 0 },
  });
}

async function login(page: Page, email: string, destination: RegExp): Promise<string> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill(email);
  await form.getByLabel('Password').fill(PASSWORD);
  const loggedIn = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/v1/auth/login') && response.request().method() === 'POST',
  );
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  await expect(page).toHaveURL(destination);
  const userId = (await (await loggedIn).json()).data.user.id as string;
  if (!userId) throw new Error('Authenticated session was not found.');
  return userId;
}

function orderFixtures(buyerId: string, vendorId: string) {
  const buyer = {
    id: buyerId,
    name: 'Buyer Operasional',
    email: 'buyer@example.test',
    verificationStatus: 'VERIFIED',
  };
  const vendor = {
    id: vendorId,
    name: 'PT Kurir Prioritas',
    email: 'seller@example.test',
    verificationStatus: 'VERIFIED',
  };
  const pendingAuction = {
    id: AUCTION_ORDER_ID,
    orderType: 'REVERSE_AUCTION',
    auctionId: '50000000-0000-4000-8000-000000000091',
    winningBidId: '60000000-0000-4000-8000-000000000091',
    buyerId,
    vendorId,
    serviceRequestId: '40000000-0000-4000-8000-000000000091',
    bookingStartAt: '2026-07-25T01:00:00.000Z',
    bookingEndAt: '2026-07-25T09:00:00.000Z',
    amount: 420000,
    currency: 'IDR',
    status: 'PENDING_PAYMENT',
    paymentExpiresAt: '2099-07-23T10:00:00.000Z',
    confirmedAt: null,
    completedAt: null,
    createdAt: '2026-07-22T08:30:00.000Z',
    specificationSnapshot: {
      version: 1,
      capturedAt: '2026-07-22T08:30:00.000Z',
      request: {
        id: '40000000-0000-4000-8000-000000000091',
        categoryId: 'category-courier',
        requestType: 'COURIER_SERVICE',
        title: 'Distribusi dokumen regional',
        originLocation: 'Jakarta',
        destinationLocation: 'Bandung',
        startAt: '2026-07-25T01:00:00.000Z',
        endAt: '2026-07-25T09:00:00.000Z',
        maxBudget: 500000,
        currency: 'IDR',
        status: 'ON_AUCTION',
        category: {
          id: 'category-courier',
          name: 'Layanan kurir',
          slug: 'layanan-kurir',
          durationUnit: 'day',
          status: 'ACTIVE',
        },
        attributes: [
          {
            categoryAttributeId: 'request-handling',
            label: 'Tingkat penanganan',
            isRequired: true,
            isFilterable: true,
            isActive: true,
            sortOrder: 1,
            attributeType: null,
            value: 'Dokumen rahasia',
          },
        ],
      },
      listing: {
        id: 'asset-courier-selected',
        categoryId: 'category-courier',
        name: 'Armada Kurir Prioritas',
        assetType: 'COURIER_SERVICE',
        status: 'ACTIVE',
        baseLocation: 'Jakarta',
        serviceArea: 'Jawa Barat',
        category: {
          id: 'category-courier',
          name: 'Layanan kurir',
          slug: 'layanan-kurir',
          durationUnit: 'day',
          status: 'ACTIVE',
        },
        attributes: [
          {
            categoryAttributeId: 'listing-capacity',
            label: 'Kapasitas harian',
            isRequired: true,
            isFilterable: true,
            isActive: true,
            sortOrder: 1,
            attributeType: null,
            value: 120,
          },
        ],
      },
      availability: {
        id: 'availability-courier-selected',
        assetId: 'asset-courier-selected',
        startAt: '2026-07-25T01:00:00.000Z',
        endAt: '2026-07-25T09:00:00.000Z',
        priceAmount: 420000,
        currency: 'IDR',
      },
    },
    buyer,
    vendor,
    auction: {
      id: '50000000-0000-4000-8000-000000000091',
      title: 'Lelang distribusi dokumen regional',
      auctionType: 'REVERSE',
      status: 'CLOSED',
      startAt: '2026-07-21T01:00:00.000Z',
      endAt: '2026-07-22T01:00:00.000Z',
    },
    serviceRequest: {
      id: '40000000-0000-4000-8000-000000000091',
      buyerId,
      requestType: 'COURIER_SERVICE',
      title: 'Distribusi dokumen regional',
      status: 'CLOSED',
      startAt: '2026-07-25T01:00:00.000Z',
      endAt: '2026-07-25T09:00:00.000Z',
      maxBudget: 500000,
      currency: 'IDR',
    },
    timeline: [
      {
        id: 'timeline-auction-created',
        targetType: 'AUCTION_ORDER',
        orderId: AUCTION_ORDER_ID,
        actorId: buyerId,
        eventType: 'ORDER_CREATED',
        fromStatus: null,
        toStatus: 'PENDING_PAYMENT',
        title: 'Pesanan dibuat',
        message: 'Buyer memilih penawaran seller dari reverse auction.',
        occurredAt: '2026-07-22T08:30:00.000Z',
        createdAt: '2026-07-22T08:30:00.000Z',
        actor: buyer,
      },
    ],
  };
  const cancelledAuction = {
    ...pendingAuction,
    id: CANCELLED_ORDER_ID,
    auctionId: '50000000-0000-4000-8000-000000000092',
    serviceRequestId: '40000000-0000-4000-8000-000000000092',
    title: undefined,
    amount: 380000,
    status: 'CANCELLED',
    paymentExpiresAt: null,
    cancelledAt: '2026-07-20T09:00:00.000Z',
    createdAt: '2026-07-20T08:30:00.000Z',
    auction: {
      ...pendingAuction.auction,
      id: '50000000-0000-4000-8000-000000000092',
      title: 'Lelang pengiriman arsip cabang',
    },
    serviceRequest: {
      ...pendingAuction.serviceRequest,
      id: '40000000-0000-4000-8000-000000000092',
      title: 'Pengiriman arsip cabang',
      status: 'CANCELLED',
    },
  };
  const confirmedRental = {
    id: RENTAL_ORDER_ID,
    buyerId,
    vendorId,
    assetId: '20000000-0000-4000-8000-000000000091',
    availabilityId: '30000000-0000-4000-8000-000000000091',
    bookingStartAt: '2026-07-26T02:00:00.000Z',
    bookingEndAt: '2026-07-26T10:00:00.000Z',
    priceAmount: 650000,
    currency: 'IDR',
    status: 'CONFIRMED',
    paymentExpiresAt: '2026-07-21T10:00:00.000Z',
    confirmedAt: '2026-07-21T09:00:00.000Z',
    createdAt: '2026-07-21T08:30:00.000Z',
    specificationSnapshot: {
      version: 1,
      capturedAt: '2026-07-21T08:30:00.000Z',
      request: null,
      listing: {
        id: '20000000-0000-4000-8000-000000000091',
        categoryId: 'category-venue',
        name: 'Ruang Rapat Nusantara',
        assetType: 'OTHER',
        status: 'ACTIVE',
        baseLocation: 'Jakarta Selatan',
        category: {
          id: 'category-venue',
          name: 'Venue',
          slug: 'venue',
          durationUnit: 'hour',
          status: 'ACTIVE',
        },
        attributes: [
          {
            categoryAttributeId: 'listing-facility',
            label: 'Fasilitas',
            isRequired: false,
            isFilterable: true,
            isActive: true,
            sortOrder: 1,
            attributeType: null,
            value: ['Proyektor', 'Wi-Fi'],
          },
        ],
      },
      availability: {
        id: '30000000-0000-4000-8000-000000000091',
        assetId: '20000000-0000-4000-8000-000000000091',
        startAt: '2026-07-26T02:00:00.000Z',
        endAt: '2026-07-26T10:00:00.000Z',
        priceAmount: 650000,
        currency: 'IDR',
      },
    },
    buyer,
    vendor,
    asset: {
      id: '20000000-0000-4000-8000-000000000091',
      ownerId: vendorId,
      name: 'Ruang Rapat Nusantara',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Selatan',
    },
    availability: {
      id: '30000000-0000-4000-8000-000000000091',
      assetId: '20000000-0000-4000-8000-000000000091',
      status: 'RESERVED',
      startAt: '2026-07-26T02:00:00.000Z',
      endAt: '2026-07-26T10:00:00.000Z',
      priceAmount: 650000,
      currency: 'IDR',
    },
    timeline: [
      {
        id: 'timeline-rental-created',
        targetType: 'RENTAL_ORDER',
        rentalOrderId: RENTAL_ORDER_ID,
        actorId: buyerId,
        eventType: 'RENTAL_CREATED',
        fromStatus: null,
        toStatus: 'PENDING_PAYMENT',
        title: 'Pesanan dibuat',
        message: 'Buyer membuat booking langsung.',
        occurredAt: '2026-07-21T08:30:00.000Z',
        createdAt: '2026-07-21T08:30:00.000Z',
        actor: buyer,
      },
      {
        id: 'timeline-rental-confirmed',
        targetType: 'RENTAL_ORDER',
        rentalOrderId: RENTAL_ORDER_ID,
        actorId: buyerId,
        eventType: 'RENTAL_CONFIRMED',
        fromStatus: 'PENDING_PAYMENT',
        toStatus: 'CONFIRMED',
        title: 'Pembayaran dikonfirmasi',
        message: 'Pembayaran wallet simulasi berhasil.',
        occurredAt: '2026-07-21T09:00:00.000Z',
        createdAt: '2026-07-21T09:00:00.000Z',
        actor: buyer,
      },
    ],
  };
  const confirmedAuction = {
    ...pendingAuction,
    status: 'CONFIRMED',
    confirmedAt: '2026-07-22T09:00:00.000Z',
    timeline: [
      ...pendingAuction.timeline,
      {
        id: 'timeline-auction-confirmed',
        targetType: 'AUCTION_ORDER',
        orderId: AUCTION_ORDER_ID,
        actorId: buyerId,
        eventType: 'ORDER_CONFIRMED',
        fromStatus: 'PENDING_PAYMENT',
        toStatus: 'CONFIRMED',
        title: 'Pembayaran dikonfirmasi',
        message: 'Pembayaran wallet simulasi berhasil dan pesanan siap dipenuhi.',
        occurredAt: '2026-07-22T09:00:00.000Z',
        createdAt: '2026-07-22T09:00:00.000Z',
        actor: buyer,
      },
    ],
  };
  const rentalReceipt = {
    version: 1,
    receiptNumber: 'SIM-20260721-700000000000',
    issuedAt: '2026-07-21T09:00:00.000Z',
    issuer: {
      name: 'Imani Prima Marketplace',
      documentType: 'SIMULATED_PAYMENT_RECEIPT',
    },
    payment: {
      id: '71000000-0000-4000-8000-000000000093',
      status: 'SUCCEEDED',
      simulationMode: 'WALLET',
      amount: 650000,
      currency: 'IDR',
      paidAt: '2026-07-21T09:00:00.000Z',
      markedPaidNote: null,
    },
    transaction: {
      targetType: 'RENTAL_ORDER',
      targetId: RENTAL_ORDER_ID,
      orderType: 'DIRECT_RENTAL',
      title: 'Ruang Rapat Nusantara',
      status: 'CONFIRMED',
      createdAt: confirmedRental.createdAt,
      notes: 'Siapkan ruangan 30 menit sebelum acara.',
      specificationSnapshot: confirmedRental.specificationSnapshot,
    },
    parties: {
      buyer,
      seller: vendor,
    },
    disclaimer:
      'Bukti ini berasal dari pembayaran simulasi dan tidak menunjukkan perpindahan uang nyata.',
  };

  return {
    orders: [pendingAuction, cancelledAuction],
    confirmedAuction,
    rental: confirmedRental,
    rentalReceipt,
  };
}

async function mockOrders(
  page: Page,
  buyerId: string,
  vendorId: string,
  options: { confirmedAuction?: boolean; futureFulfillment?: boolean } = {},
): Promise<void> {
  const fixtures = orderFixtures(buyerId, vendorId);
  const currentUserId = await page.evaluate(() => {
    const storedUser = localStorage.getItem('auction_session_user');
    return storedUser ? JSON.parse(storedUser).id : null;
  });
  const sellerView = currentUserId === vendorId;
  let auctionOrder = options.confirmedAuction ? fixtures.confirmedAuction : fixtures.orders[0];
  if (options.futureFulfillment) {
    const bookingStartAt = '2099-07-25T01:00:00.000Z';
    const bookingEndAt = '2099-07-25T09:00:00.000Z';
    auctionOrder = {
      ...auctionOrder,
      bookingStartAt,
      bookingEndAt,
      serviceRequest: {
        ...auctionOrder.serviceRequest,
        startAt: bookingStartAt,
        endAt: bookingEndAt,
      },
      specificationSnapshot: {
        ...auctionOrder.specificationSnapshot,
        request: {
          ...auctionOrder.specificationSnapshot.request,
          startAt: bookingStartAt,
          endAt: bookingEndAt,
        },
        availability: {
          ...auctionOrder.specificationSnapshot.availability,
          startAt: bookingStartAt,
          endAt: bookingEndAt,
        },
      },
    };
  }
  await page.route('**/api/v1/orders/me/workspace?*', (route) => {
    const requestUrl = new URL(route.request().url());
    const kind = requestUrl.searchParams.get('kind') || 'ALL';
    const statusGroup = requestUrl.searchParams.get('statusGroup') || 'ALL';
    const sort = requestUrl.searchParams.get('sort') || 'PRIORITY';
    const query = (requestUrl.searchParams.get('q') || '').toLocaleLowerCase('id-ID');
    const pageNumber = Number(requestUrl.searchParams.get('page') || 1);
    const limit = Number(requestUrl.searchParams.get('limit') || 6);
    const workspaceItems = [
      { kind: 'AUCTION' as const, order: auctionOrder },
      { kind: 'AUCTION' as const, order: fixtures.orders[1] },
      { kind: 'RENTAL' as const, rental: fixtures.rental },
    ];
    const entityOf = (item: (typeof workspaceItems)[number]) =>
      item.kind === 'AUCTION' ? item.order : item.rental;
    const requiresAction = (item: (typeof workspaceItems)[number]) => {
      const entity = entityOf(item);
      if (!sellerView) return entity.status === 'PENDING_PAYMENT';
      return (
        entity.status === 'CONFIRMED' &&
        (!entity.bookingEndAt || new Date(entity.bookingEndAt).getTime() <= Date.now())
      );
    };
    const scoped = workspaceItems.filter((item) => {
      if (kind !== 'ALL' && item.kind !== kind) return false;
      if (!query) return true;
      const terms =
        item.kind === 'AUCTION'
          ? [item.order.id, item.order.serviceRequest?.title, item.order.vendor?.name]
          : [item.rental.id, item.rental.asset?.name, item.rental.vendor?.name];
      return terms.some((value) => value?.toLocaleLowerCase('id-ID').includes(query));
    });
    const statusMatches = (item: (typeof workspaceItems)[number]) => {
      const status = entityOf(item).status;
      if (statusGroup === 'ACTION_REQUIRED') return requiresAction(item);
      if (statusGroup === 'IN_PROGRESS') {
        return status === 'PENDING_PAYMENT' || status === 'CONFIRMED';
      }
      if (statusGroup === 'COMPLETED') return status === 'COMPLETED';
      if (statusGroup === 'CANCELLED') return status === 'CANCELLED';
      return true;
    };
    const priority = (item: (typeof workspaceItems)[number]) => {
      const status = entityOf(item).status;
      if (requiresAction(item)) return 0;
      if (status === 'CONFIRMED') return 1;
      if (status === 'PENDING_PAYMENT') return sellerView ? 2 : 0;
      if (status === 'COMPLETED') return 3;
      return 4;
    };
    const filtered = scoped.filter(statusMatches).sort((left, right) => {
      const leftEntity = entityOf(left);
      const rightEntity = entityOf(right);
      if (sort === 'AMOUNT_DESC') {
        const leftAmount = left.kind === 'AUCTION' ? left.order.amount : left.rental.priceAmount;
        const rightAmount =
          right.kind === 'AUCTION' ? right.order.amount : right.rental.priceAmount;
        return rightAmount - leftAmount;
      }
      if (sort === 'SERVICE_ASC') {
        return (
          new Date(leftEntity.bookingStartAt || 0).getTime() -
          new Date(rightEntity.bookingStartAt || 0).getTime()
        );
      }
      if (sort === 'NEWEST') {
        return new Date(rightEntity.createdAt).getTime() - new Date(leftEntity.createdAt).getTime();
      }
      return (
        priority(left) - priority(right) ||
        new Date(rightEntity.createdAt).getTime() - new Date(leftEntity.createdAt).getTime()
      );
    });
    const scopedEntities = scoped.map(entityOf);

    return route.fulfill({
      json: apiData({
        items: filtered.slice((pageNumber - 1) * limit, pageNumber * limit),
        meta: {
          page: pageNumber,
          limit,
          total: filtered.length,
          totalPages: Math.ceil(filtered.length / limit),
        },
        facets: {
          all: scoped.length,
          actionRequired: scoped.filter(requiresAction).length,
          inProgress: scopedEntities.filter((item) =>
            ['PENDING_PAYMENT', 'CONFIRMED'].includes(item.status),
          ).length,
          completed: scopedEntities.filter((item) => item.status === 'COMPLETED').length,
          cancelled: scopedEntities.filter((item) => item.status === 'CANCELLED').length,
        },
      }),
    });
  });
  await page.route('**/api/v1/orders/me?*', (route) =>
    route.fulfill({ json: pageResult([auctionOrder, fixtures.orders[1]]) }),
  );
  await page.route('**/api/v1/rentals/me?*', (route) =>
    route.fulfill({ json: pageResult([fixtures.rental]) }),
  );
  await page.route(`**/api/v1/rentals/${RENTAL_ORDER_ID}`, (route) =>
    route.fulfill({ json: apiData(fixtures.rental) }),
  );
  await page.route(`**/api/v1/payments/receipts/RENTAL_ORDER/${RENTAL_ORDER_ID}`, (route) =>
    route.fulfill({ json: apiData(fixtures.rentalReceipt) }),
  );
  await page.route(`**/api/v1/orders/${AUCTION_ORDER_ID}`, (route) =>
    route.fulfill({ json: apiData(auctionOrder) }),
  );
  await page.route(`**/api/v1/rentals/${RENTAL_ORDER_ID}/evidence`, async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: apiData([]) });
    }

    const requestBody = route.request().postDataBuffer()?.toString('utf8') || '';
    expect(route.request().headers()['content-type']).toContain('multipart/form-data');
    expect(requestBody).toContain('berita-acara.pdf');
    expect(requestBody).toContain('Serah terima telah ditandatangani di lokasi.');

    return route.fulfill({
      status: 201,
      json: apiData({
        id: FULFILLMENT_EVIDENCE_ID,
        targetType: 'RENTAL_ORDER',
        orderId: null,
        rentalOrderId: RENTAL_ORDER_ID,
        uploaderId: vendorId,
        originalName: 'berita-acara.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 28,
        note: 'Serah terima telah ditandatangani di lokasi.',
        createdAt: '2026-07-26T10:15:00.000Z',
        uploader: fixtures.rental.vendor,
      }),
    });
  });
  await page.route(
    new RegExp(`/api/v1/rentals/${RENTAL_ORDER_ID}/evidence/${FULFILLMENT_EVIDENCE_ID}/download$`),
    (route) =>
      route.fulfill({
        status: 200,
        body: '%PDF-1.7\nmock fulfillment evidence',
        headers: {
          'content-type': 'application/pdf',
          'content-disposition': 'attachment; filename="berita-acara.pdf"',
        },
      }),
  );
  await page.route(
    new RegExp(`/api/v1/rentals/${RENTAL_ORDER_ID}/evidence/${FULFILLMENT_EVIDENCE_ID}$`),
    (route) => route.fulfill({ json: apiData({ id: FULFILLMENT_EVIDENCE_ID }) }),
  );
  await page.route('**/api/v1/wallet/me', (route) =>
    route.fulfill({
      json: apiData({
        id: 'wallet-orders-fixture',
        userId: buyerId,
        balance: 750000,
        currency: 'IDR',
        createdAt: '2026-07-22T08:00:00.000Z',
        updatedAt: '2026-07-22T08:00:00.000Z',
      }),
    }),
  );
  await page.route(`**/api/v1/rentals/${RENTAL_ORDER_ID}/complete`, (route) => {
    const completionNote = (route.request().postDataJSON() as { completionNote?: string })
      .completionNote;
    expect(completionNote).toBe('Ruangan telah digunakan dan dikembalikan dengan baik.');

    return route.fulfill({
      json: apiData({
        ...fixtures.rental,
        status: 'COMPLETED',
        completedAt: new Date().toISOString(),
        timeline: [
          ...fixtures.rental.timeline,
          {
            id: 'timeline-rental-completed',
            targetType: 'RENTAL_ORDER',
            rentalOrderId: RENTAL_ORDER_ID,
            actorId: vendorId,
            eventType: 'RENTAL_COMPLETED',
            fromStatus: 'CONFIRMED',
            toStatus: 'COMPLETED',
            title: 'Pemenuhan selesai',
            message: `Seller menandai layanan telah selesai. Catatan pelaksanaan: ${completionNote}`,
            metadata: {
              reason: 'SELLER_COMPLETION',
              completionNote,
            },
            occurredAt: new Date().toISOString(),
            createdAt: new Date().toISOString(),
          },
        ],
      }),
    });
  });
  await page.route(`**/api/v1/orders/${AUCTION_ORDER_ID}/complete`, (route) => {
    const completionNote = (route.request().postDataJSON() as { completionNote?: string })
      .completionNote;
    expect(completionNote).toBe(
      'Pengiriman dokumen telah diterima buyer sesuai jadwal dan spesifikasi.',
    );
    const completedAt = new Date().toISOString();
    auctionOrder = {
      ...auctionOrder,
      status: 'COMPLETED',
      completedAt,
      timeline: [
        ...auctionOrder.timeline,
        {
          id: 'timeline-auction-completed',
          targetType: 'AUCTION_ORDER',
          orderId: AUCTION_ORDER_ID,
          actorId: vendorId,
          eventType: 'ORDER_COMPLETED',
          fromStatus: 'CONFIRMED',
          toStatus: 'COMPLETED',
          title: 'Pemenuhan selesai',
          message: `Seller menandai layanan telah selesai. Catatan pelaksanaan: ${completionNote}`,
          metadata: {
            reason: 'SELLER_COMPLETION',
            completionNote,
          },
          occurredAt: completedAt,
          createdAt: completedAt,
          actor: fixtures.confirmedAuction.vendor,
        },
      ],
    };

    return route.fulfill({ json: apiData(auctionOrder) });
  });
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

async function capture(page: Page, path: string): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  await page.screenshot({ path, fullPage: true });
}

test('buyer can scan and filter orders that require payment', async ({ page }, testInfo) => {
  const buyerId = await login(page, 'buyer1@imaniprima.local', /\/peta$/);
  await mockOrders(page, buyerId, 'seller-orders-fixture');
  await page.goto('/orders');

  await expect(page.getByRole('heading', { name: 'Pesanan saya' })).toBeVisible();
  await expect(page.locator('article.order-card')).toHaveCount(3);
  await expectNoHorizontalOverflow(page);
  const message = page.locator('.status-context[data-status="PENDING_PAYMENT"] p');
  const messageBox = await message.boundingBox();
  expect(messageBox!.width).toBeGreaterThan(180);
  expect(messageBox!.height).toBeLessThan(150);
  await capture(page, testInfo.outputPath('buyer-orders.png'));

  await page.getByRole('tab', { name: /Perlu tindakan/ }).click();
  await expect(page.locator('article.order-card')).toHaveCount(1);
  const paymentOrder = page.locator('article.order-card').filter({
    hasText: 'Distribusi dokumen regional',
  });
  await expect(paymentOrder.getByRole('link', { name: 'Bayar sekarang' })).toHaveAttribute(
    'href',
    `/orders/${AUCTION_ORDER_ID}`,
  );

  await page.getByRole('tab', { name: /^Semua/ }).click();
  await page.getByRole('searchbox', { name: 'Cari pesanan' }).fill('Ruang Rapat');
  await expect(page.locator('article.order-card')).toHaveCount(1);
  await expect(page.getByText('Ruang Rapat Nusantara')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('buyer can review the frozen specifications of an auction order', async ({
  page,
}, testInfo) => {
  const buyerId = await login(page, 'buyer1@imaniprima.local', /\/peta$/);
  await mockOrders(page, buyerId, 'seller-orders-fixture');
  await page.goto(`/orders/${AUCTION_ORDER_ID}`);

  const snapshot = page.locator('app-order-specification-snapshot');
  await expect(snapshot.getByRole('heading', { name: 'Spesifikasi saat transaksi' })).toBeVisible();
  await expect(snapshot.getByText('Distribusi dokumen regional', { exact: true })).toBeVisible();
  await expect(snapshot.getByText('Tingkat penanganan')).toBeVisible();
  await expect(snapshot.getByText('Dokumen rahasia')).toBeVisible();
  await expect(snapshot.getByText('Armada Kurir Prioritas')).toBeVisible();
  await expect(snapshot.getByText('Kapasitas harian')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('buyer-auction-order-snapshot.png'));
});

test('reverse order connectors never cross labels on desktop or mobile', async ({ page }, info) => {
  const vendorId = await login(page, 'vendor1@imaniprima.local', /\/assets$/);
  await mockOrders(page, 'buyer-orders-fixture', vendorId, { confirmedAuction: true });
  await page.goto(`/orders/${AUCTION_ORDER_ID}`);
  const flow = page.locator('.order-flow');
  await expect(flow.locator('li')).toHaveCount(5);
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const geometry = await flow.locator('li').evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = getComputedStyle(node, '::after');
        const label = node.querySelector('div')!.getBoundingClientRect();
        const marker = node.querySelector('span')!.getBoundingClientRect();
        return {
          position: style.position,
          labelTop: label.top,
          labelBottom: label.bottom,
          markerBottom: marker.bottom,
          connectorHeight: parseFloat(style.height),
          connectorTop: node.getBoundingClientRect().top + parseFloat(style.top),
        };
      }),
    );
    for (const step of geometry) {
      if (width > 680) expect(step.position).toBe('static');
      else {
        expect(step.position).toBe('absolute');
        expect(step.labelTop).toBeGreaterThanOrEqual(step.markerBottom);
        expect(step.connectorTop + step.connectorHeight).toBeLessThan(step.labelTop);
      }
    }
    await expectNoHorizontalOverflow(page);
    await flow.screenshot({ path: info.outputPath(`reverse-order-steps-${width}.png`) });
  }
});

test('buyer reviews reverse payment before any debit request and can cancel safely', async ({
  page,
}, testInfo) => {
  const buyerId = await login(page, 'buyer1@imaniprima.local', /\/peta$/);
  await mockOrders(page, buyerId, 'seller-orders-fixture');
  let paymentRequests = 0;
  await page.route('**/api/v1/payments', (route) => {
    paymentRequests += 1;
    return route.fulfill({
      status: 409,
      json: { success: false, message: 'Pembayaran diblokir fixture UI; tidak ada debit nyata.' },
    });
  });
  await page.goto(`/orders/${AUCTION_ORDER_ID}`);
  await page.getByRole('button', { name: 'Bayar sekarang', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Konfirmasi pembayaran' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('PT Kurir Prioritas');
  await expect(dialog).toContainText('420.000');
  expect(paymentRequests).toBe(0);
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('reverse-payment-review.png'));
  await dialog.getByRole('button', { name: 'Batal', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(paymentRequests).toBe(0);
  await page.getByRole('button', { name: 'Bayar sekarang', exact: true }).click();
  await dialog.getByRole('button', { name: 'Konfirmasi dan bayar', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Pembayaran diblokir fixture UI');
  expect(paymentRequests).toBe(1);
});

test('seller can review and complete confirmed reverse-auction fulfillment', async ({
  page,
}, testInfo) => {
  const vendorId = await login(page, 'vendor1@imaniprima.local', /\/assets$/);
  await mockOrders(page, 'buyer-orders-fixture', vendorId, { confirmedAuction: true });
  await page.goto(`/orders/${AUCTION_ORDER_ID}`);

  await expect(
    page.getByRole('heading', { level: 1, name: 'Pesanan siap dipenuhi' }),
  ).toBeVisible();
  await expect(page.locator('.back-link')).toHaveAttribute('href', '/orders');
  const summary = page.locator('.order-summary');
  await expect(summary.getByText('Buyer', { exact: true })).toBeVisible();
  await expect(summary.getByText('Buyer Operasional', { exact: true })).toBeVisible();
  await expect(summary.getByText('buyer@example.test', { exact: true })).toBeVisible();
  await expect(summary.getByText('Seller terpilih', { exact: true })).toHaveCount(0);
  await expect(page.locator('.order-flow li').filter({ hasText: 'Pembayaran' })).toHaveClass(
    /complete/,
  );
  await expect(page.locator('.order-flow li').filter({ hasText: 'Pemenuhan' })).toHaveClass(
    /active/,
  );
  await expect(page.getByRole('heading', { name: 'Riwayat pesanan' })).toBeVisible();
  await expect(page.getByText('Pembayaran wallet simulasi berhasil')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tandai layanan selesai' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-auction-fulfillment.png'));

  await page.getByRole('button', { name: 'Tandai layanan selesai' }).click();
  await expect(page.getByText('Tandai pesanan selesai?')).toBeVisible();
  await page
    .getByLabel('Catatan pelaksanaan')
    .fill('Pengiriman dokumen telah diterima buyer sesuai jadwal dan spesifikasi.');
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-auction-completion-dialog.png'));
  await page.getByRole('button', { name: 'Ya, selesai' }).click();

  await expect(page.getByText('Pesanan reverse auction berhasil diselesaikan.')).toBeVisible();
  await expect(page.locator('.order-status')).toHaveText('Selesai');
  await expect(page.getByText('Pesanan reverse auction telah selesai')).toBeVisible();
  await expect(
    page.getByText(
      'Seller menandai layanan telah selesai. Catatan pelaksanaan: Pengiriman dokumen telah diterima buyer sesuai jadwal dan spesifikasi.',
    ),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-auction-completed.png'));
});

test('seller sees a scheduled completion lock before fulfillment ends', async ({
  page,
}, testInfo) => {
  const vendorId = await login(page, 'vendor1@imaniprima.local', /\/assets$/);
  await mockOrders(page, 'buyer-orders-fixture', vendorId, {
    confirmedAuction: true,
    futureFulfillment: true,
  });
  await page.goto(`/orders/${AUCTION_ORDER_ID}`);

  await expect(page.getByRole('heading', { name: 'Layanan masih terjadwal' })).toBeVisible();
  const completeButton = page.getByRole('button', { name: 'Tandai layanan selesai' });
  await expect(completeButton).toBeVisible();
  await expect(completeButton).toBeDisabled();
  await expect(page.getByText('Dapat diselesaikan setelah')).toBeVisible();
  await expect(page.locator('.completion-window-note strong')).toHaveText('25 Jul 2099, 16.00 WIB');
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-auction-scheduled-completion-lock.png'));
});

test('seller can review and complete confirmed rental fulfillment', async ({ page }, testInfo) => {
  const vendorId = await login(page, 'vendor1@imaniprima.local', /\/assets$/);
  await mockOrders(page, 'buyer-orders-fixture', vendorId);
  await page.goto('/orders');

  await expect(page.getByRole('heading', { name: 'Pesanan masuk' })).toBeVisible();
  await page.getByRole('tab', { name: /Perlu tindakan/ }).click();
  const rental = page.locator('article.order-card').filter({ hasText: 'Ruang Rapat Nusantara' });
  await expect(rental).toBeVisible();
  await expect(rental.getByRole('button', { name: 'Tandai selesai' })).toHaveCount(0);
  // Paid but not yet acknowledged: the list leads with readiness; completion stays on the detail page.
  await expect(rental.getByRole('link', { name: 'Konfirmasi kesiapan' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-action-required.png'));

  await rental.getByRole('link', { name: 'Konfirmasi kesiapan' }).click();
  await expect(page).toHaveURL(`/orders/rentals/${RENTAL_ORDER_ID}`);
  await expect(page.getByRole('heading', { name: 'Detail pesanan sewa' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Riwayat pesanan' })).toBeVisible();
  const snapshot = page.locator('app-order-specification-snapshot');
  await expect(snapshot.getByRole('heading', { name: 'Spesifikasi saat transaksi' })).toBeVisible();
  await expect(snapshot.getByText('Fasilitas')).toBeVisible();
  await expect(snapshot.getByText('Proyektor, Wi-Fi')).toBeVisible();
  await expect(page.getByText('Pembayaran wallet simulasi berhasil.')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-rental-detail.png'));

  await page.getByRole('button', { name: 'Tandai layanan selesai' }).click();
  await expect(page.getByText('Tandai pesanan selesai?')).toBeVisible();
  await page
    .getByLabel('Catatan pelaksanaan')
    .fill('Ruangan telah digunakan dan dikembalikan dengan baik.');
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-completion-dialog.png'));
  await page.getByRole('button', { name: 'Ya, selesai' }).click();

  await expect(page.getByText('Pemenuhan sewa berhasil ditandai selesai.')).toBeVisible();
  await expect(page.locator('.order-status')).toHaveText('Selesai');
  await expect(page.getByText('Pesanan sewa telah selesai')).toBeVisible();
  await expect(
    page.getByText(
      'Seller menandai layanan telah selesai. Catatan pelaksanaan: Ruangan telah digunakan dan dikembalikan dengan baik.',
    ),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-order-completed.png'));
});

test('seller can upload, download, and remove rental fulfillment evidence', async ({
  page,
}, testInfo) => {
  const vendorId = await login(page, 'vendor1@imaniprima.local', /\/assets$/);
  await mockOrders(page, 'buyer-orders-fixture', vendorId);
  await page.goto(`/orders/rentals/${RENTAL_ORDER_ID}`);

  const evidencePanel = page.locator('app-fulfillment-evidence-panel');
  await expect(evidencePanel.getByRole('heading', { name: 'Bukti layanan' })).toBeVisible();
  await expect(evidencePanel.getByText('Belum ada bukti layanan')).toBeVisible();

  await evidencePanel.locator('input[type="file"]').setInputFiles({
    name: 'berita-acara.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7\nfulfillment proof'),
  });
  await evidencePanel.locator('textarea').fill('Serah terima telah ditandatangani di lokasi.');
  await evidencePanel.getByRole('button', { name: 'Unggah bukti' }).click();

  await expect(
    page.locator('app-toast-host').getByText('Bukti pelaksanaan berhasil ditambahkan.'),
  ).toBeVisible();
  await expect(evidencePanel.getByText('berita-acara.pdf')).toBeVisible();
  await expect(
    evidencePanel.getByText('Serah terima telah ditandatangani di lokasi.'),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('seller-rental-fulfillment-evidence.png'));

  const downloadPromise = page.waitForEvent('download');
  await evidencePanel.getByRole('button', { name: 'Unduh berita-acara.pdf' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('berita-acara.pdf');

  await evidencePanel.getByRole('button', { name: 'Hapus berita-acara.pdf' }).click();
  await expect(evidencePanel.getByText('Hapus file ini?')).toBeVisible();
  await evidencePanel.getByRole('button', { name: 'Hapus', exact: true }).click();

  await expect(
    page.locator('app-toast-host').getByText('Bukti pelaksanaan berhasil dihapus.'),
  ).toBeVisible();
  await expect(evidencePanel.getByText('Belum ada bukti layanan')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('buyer can open and print an immutable rental transaction receipt', async ({
  page,
}, testInfo) => {
  const buyerId = await login(page, 'buyer1@imaniprima.local', /\/peta$/);
  await mockOrders(page, buyerId, 'seller-orders-fixture');
  await page.goto(`/orders/rentals/${RENTAL_ORDER_ID}`);

  await page.getByRole('link', { name: 'Bukti transaksi', exact: true }).click();
  await expect(page).toHaveURL(`/orders/rentals/${RENTAL_ORDER_ID}/receipt`);
  await expect(page.getByRole('heading', { name: 'Bukti Transaksi' })).toBeVisible();
  await expect(
    page.locator('.receipt-reference').getByText('SIM-20260721-700000000000'),
  ).toBeVisible();
  await expect(page.getByText('Buyer Operasional')).toBeVisible();
  await expect(page.getByText('PT Kurir Prioritas')).toBeVisible();
  await expect(page.getByText('Ruang Rapat Nusantara').first()).toBeVisible();
  await expect(page.getByText(/Rp\s*650\.000/)).toBeVisible();
  await expect(page.getByText('Proyektor, Wi-Fi')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await capture(page, testInfo.outputPath('rental-transaction-receipt.png'));

  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.locator('.receipt-toolbar')).toBeHidden();
  await expect(page.locator('.receipt-document')).toBeVisible();
  await capture(page, testInfo.outputPath('rental-transaction-receipt-print.png'));
});
