const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { Prisma } = require('@prisma/client');
const { BATCH, OLD_BATCH, buildActivityPlan } = require('./marketplace-activity-data');
const { assertLocalTarget, DAY } = require('./demo-catalog-data');
const { resolveAreas, valuesFor } = require('./seed-realistic-catalog');

const directory = path.resolve(__dirname, '../test-results', BATCH);
const reportFile = path.join(directory, 'report.json');
const privateFile = path.join(directory, 'accounts.private.json');
const writeJson = (file, value) => {
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
  fs.renameSync(temporary, file);
};
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function inspectOld(client) {
  const where = { metadata: { path: ['demoCatalogBatch'], equals: OLD_BATCH } };
  const assets = await client.asset.findMany({
    where,
    include: {
      attributeValues: true,
      availabilities: true,
      media: true,
      _count: { select: { rentalOrders: true, orders: true, bids: true, auctions: true } }
    },
    orderBy: { id: 'asc' }
  });
  const requests = await client.serviceRequest.findMany({
    where,
    include: {
      requestedAttributeValues: true,
      auctions: { include: { order: true, bids: true } },
      orders: true
    },
    orderBy: { id: 'asc' }
  });
  const used =
    assets.some((asset) => asset.media.length || Object.values(asset._count).some(Boolean)) ||
    requests.some(
      (request) =>
        request.orders.length || request.auctions.some((auction) => auction.order || auction.bids.length)
    );
  if (used)
    throw new Error(
      'Previous catalogue has user activity or uploaded files; refusing destructive replacement'
    );
  if ((assets.length || requests.length) && (assets.length !== 64 || requests.length !== 40))
    throw new Error('Unexpected previous batch size; inspect before deleting');
  return { assets, requests };
}

async function snapshot(client, baseline) {
  const ids = baseline || {
    users: (await client.user.findMany({ select: { id: true } })).map((row) => row.id),
    rentals: (await client.rentalOrder.findMany({ select: { id: true } })).map((row) => row.id),
    orders: (await client.order.findMany({ select: { id: true } })).map((row) => row.id),
    payments: (await client.payment.findMany({ select: { id: true } })).map((row) => row.id),
    wallets: (await client.wallet.findMany({ select: { id: true } })).map((row) => row.id)
  };
  const data = {};
  for (const [key, model] of Object.entries({
    users: 'user',
    rentals: 'rentalOrder',
    orders: 'order',
    payments: 'payment',
    wallets: 'wallet'
  })) {
    const select =
      key === 'users'
        ? { id: true, name: true, email: true, passwordHash: true, status: true, verificationStatus: true }
        : undefined;
    data[key] = await client[model].findMany({
      where: { id: { in: ids[key] } },
      orderBy: { id: 'asc' },
      ...(select ? { select } : {})
    });
  }
  data.config = await client.marketplaceConfig.findMany({ orderBy: { id: 'asc' } });
  return { ids, digest: hash(data) };
}

async function replaceOld(prisma, adminId) {
  const old = await inspectOld(prisma);
  if (!old.assets.length) return { listings: 0, requests: 0, categories: 0 };
  const backupFile = path.join(directory, 'previous-catalog-backup.json');
  if (!fs.existsSync(backupFile)) fs.writeFileSync(backupFile, JSON.stringify(old, null, 2), { flag: 'wx' });
  const original = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, `../test-results/${OLD_BATCH}-first-run.json`), 'utf8')
  );
  const categoryIds = original.categories.slice(3).map((category) => category.id);
  return prisma.$transaction(
    async (tx) => {
      for (const asset of old.assets)
        await tx.$queryRaw(Prisma.sql`SELECT id FROM assets WHERE id = ${asset.id}::uuid FOR UPDATE`);
      for (const request of old.requests)
        for (const auction of request.auctions)
          await tx.$queryRaw(Prisma.sql`SELECT id FROM auctions WHERE id = ${auction.id}::uuid FOR UPDATE`);
      const current = await inspectOld(tx);
      if (hash(current) !== hash(old))
        throw new Error('Previous batch changed after backup; inspect before retrying');
      const assetIds = old.assets.map((row) => row.id);
      const requestIds = old.requests.map((row) => row.id);
      const auctionIds = old.requests.flatMap((row) => row.auctions.map((auction) => auction.id));
      const removedNotifications = await tx.notification.deleteMany({
        where: { referenceId: { in: [...assetIds, ...requestIds, ...auctionIds] } }
      });
      await tx.auction.deleteMany({ where: { id: { in: auctionIds } } });
      await tx.serviceRequest.deleteMany({ where: { id: { in: requestIds } } });
      await tx.asset.deleteMany({ where: { id: { in: assetIds } } });
      let removedCategories = 0;
      for (const id of categoryIds) {
        const occupied =
          (await tx.asset.count({ where: { categoryId: id } })) +
          (await tx.serviceRequest.count({ where: { categoryId: id } }));
        if (!occupied) {
          await tx.categoryAttribute.deleteMany({ where: { categoryId: id } });
          removedCategories += (await tx.category.deleteMany({ where: { id } })).count;
        }
      }
      await tx.auditLog.create({
        data: {
          actorId: adminId,
          actorRole: 'ADMIN',
          action: 'DEMO_CATALOG_REPLACED_BY_REQUEST',
          entityType: 'DemoCatalog',
          metadata: {
            oldBatch: OLD_BATCH,
            newBatch: BATCH,
            backupHash: hash(old),
            removedListings: assetIds.length,
            removedRequests: requestIds.length,
            removedAuctions: auctionIds.length,
            removedNotifications: removedNotifications.count,
            removedCategories
          }
        }
      });
      return {
        listings: assetIds.length,
        requests: requestIds.length,
        auctions: auctionIds.length,
        categories: removedCategories,
        notifications: removedNotifications.count
      };
    },
    { timeout: 30000 }
  );
}

async function run({ apply = false, replace = false } = {}) {
  const env = require('../src/config/env');
  assertLocalTarget(env.databaseUrl, env.nodeEnv);
  if (env.mailProvider !== 'preview' || !env.authDeliveryPreviewEnabled)
    throw new Error(
      'Local preview delivery required; never send these fictional accounts to a real mail provider'
    );
  const prisma = require('../src/config/prisma');
  const auth = require('../src/modules/auth/auth.service');
  const authSchemas = require('../src/modules/auth/auth.validation');
  const regions = require('../src/modules/regions/region.service');
  const audit = require('../src/modules/audit-logs/audit-log.service');
  const sharp = require('sharp');
  fs.mkdirSync(directory, { recursive: true });
  let lock;
  const lockFile = path.join(directory, 'run.lock');
  let report;
  try {
    if (apply) lock = fs.openSync(lockFile, 'wx');
    const old = await inspectOld(prisma);
    const now = new Date();
    report = fs.existsSync(reportFile)
      ? JSON.parse(fs.readFileSync(reportFile, 'utf8'))
      : {
          batch: BATCH,
          startedAt: now.toISOString(),
          categories: [],
          accounts: [],
          listings: [],
          requests: [],
          bookings: [],
          operations: 0
        };
    const plan = buildActivityPlan(new Date(report.startedAt));
    if (!apply)
      return {
        dryRun: true,
        old: { listings: old.assets.length, requests: old.requests.length },
        planned: {
          sellers: 6,
          buyers: 8,
          listings: plan.listings.length,
          requests: plan.requests.length,
          bids: plan.requests.reduce((n, item) => n + item.offers.length, 0),
          paidDirect: plan.bookings.length,
          paidReverse: plan.requests.filter((item) => item.winnerIndex !== null).length
        }
      };
    if (old.assets.length && !replace)
      throw new Error('Explicit --replace-previous required for removal of the unused prior batch');
    if (!process.env.DEMO_ADMIN_PASSWORD)
      throw new Error('DEMO_ADMIN_PASSWORD is required; do not put credentials in source code');
    const privateData = fs.existsSync(privateFile)
      ? JSON.parse(fs.readFileSync(privateFile, 'utf8'))
      : { batch: BATCH, password: randomBytes(18).toString('base64url') + '!7a', accounts: [] };
    if (privateData.batch !== BATCH) throw new Error('Unexpected private account manifest');
    writeJson(privateFile, privateData);
    const sessions = new Map();
    let nextMutation = Date.now();
    const api = `http://127.0.0.1:${env.port}/api/v1`;
    const checkpoint = () => writeJson(reportFile, report);
    async function call(method, endpoint, actor, payload, idempotencyKey) {
      if (method !== 'GET') {
        const delay = nextMutation - Date.now();
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
        nextMutation = Date.now() + 560;
      }
      const session = typeof actor === 'string' ? sessions.get(actor) : actor;
      const headers = session ? { Authorization: `Bearer ${session.tokens.accessToken}` } : {};
      if (idempotencyKey) headers['Idempotency-Key'] = `${BATCH}-${idempotencyKey}`;
      const form = payload instanceof FormData;
      if (payload !== undefined && !form) headers['Content-Type'] = 'application/json';
      let response;
      for (let attempt = 0; attempt < 3; attempt++) {
        response = await fetch(`${api}${endpoint}`, {
          method,
          headers,
          ...(payload !== undefined ? { body: form ? payload : JSON.stringify(payload) } : {}),
          signal: AbortSignal.timeout(60000)
        });
        if (response.status !== 429) break;
        const seconds = Math.max(1, Number(response.headers.get('retry-after')) || 60);
        if (seconds > 120)
          throw new Error(
            'Authentication rate limited; wait for the existing limiter window without disabling protection'
          );
        await response.arrayBuffer();
        await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      }
      const body = await response.json();
      if (!response.ok) throw new Error(`${method} ${endpoint}: HTTP ${response.status} ${body.message}`);
      report.operations++;
      return body.data;
    }
    const admin = await call('POST', '/auth/login', null, {
      email: 'admin1@imaniprima.local',
      password: process.env.DEMO_ADMIN_PASSWORD
    });
    if (!admin.user.roles.includes('ADMIN')) throw new Error('Admin account required');
    sessions.set('admin', admin);
    if (!report.baseline) {
      report.baseline = await snapshot(prisma);
      checkpoint();
    }
    if (old.assets.length) {
      report.removed = await replaceOld(prisma, admin.user.id);
      checkpoint();
    }

    for (const person of [...plan.sellers, ...plan.buyers]) {
      let record = await prisma.user.findUnique({ where: { email: person.email } });
      const owned = privateData.accounts.find((item) => item.email === person.email);
      if (record && (!owned || owned.id !== record.id || record.name !== person.name))
        throw new Error(`Unowned existing account: ${person.email}`);
      let session;
      if (!record) {
        session = await auth.register(
          authSchemas.registerSchema.parse({
            name: person.name,
            email: person.email,
            password: privateData.password,
            role: person.role
          })
        );
        privateData.accounts.push({ ...person, id: session.user.id });
        writeJson(privateFile, privateData);
        await audit.create({
          actorId: session.user.id,
          actorRole: person.role,
          action: 'DEMO_ACTIVITY_ACCOUNT_REGISTERED',
          entityType: 'User',
          entityId: session.user.id,
          metadata: { batch: BATCH }
        });
        record = await prisma.user.findUnique({ where: { id: session.user.id } });
      } else session = await auth.login({ email: person.email, password: privateData.password });
      if (!session.user.roles.includes(person.role)) throw new Error('Existing demo role differs');
      sessions.set(person.email, session);
      if (!record.emailVerifiedAt) {
        const delivery = await auth.requestEmailVerification({ email: person.email });
        if (!delivery.devPreview?.token) throw new Error('Email preview token unavailable');
        await auth.confirmEmailVerification({ token: delivery.devPreview.token });
      }
      let verification = (await call('GET', '/verifications/me', person.email)).find(
        (item) => item.status === 'APPROVED'
      );
      if (!verification) {
        verification = (await call('GET', '/verifications/me', person.email)).find(
          (item) => item.status === 'PENDING'
        );
        if (!verification) {
          const image = await sharp({
            create: { width: 1100, height: 520, channels: 3, background: '#ffffff' }
          })
            .composite([
              {
                input: Buffer.from(
                  `<svg width="1100" height="520"><rect x="16" y="16" width="1068" height="488" fill="#eef7f5" stroke="#17695e"/><g font-family="Arial" fill="#183b3e"><text x="50" y="90" font-size="32">DOKUMEN SIMULASI QA - BUKAN IDENTITAS RESMI</text><text x="50" y="165" font-size="24">${person.name.replaceAll('&', '&amp;')}</text><text x="50" y="220" font-size="22">${person.email}</text><text x="50" y="300" font-size="24">Dokumen fiktif untuk pengujian alur KYC/KYB lokal.</text><text x="50" y="350" font-size="22">Tidak menyatakan legalitas atau identitas perusahaan nyata.</text></g></svg>`
                )
              }
            ])
            .png()
            .toBuffer();
          const form = new FormData();
          form.set('documentType', 'OTHER');
          form.set('companyName', person.name);
          form.set(
            'submittedNote',
            `${BATCH}: Dokumen simulasi, bukan KTP/NIB asli. Mohon review untuk demonstrasi marketplace lokal.`
          );
          form.set('document', new Blob([image], { type: 'image/png' }), 'dokumen-simulasi-qa.png');
          verification = await call('POST', '/verifications/upload', person.email, form);
        }
        verification = await call('PATCH', `/verifications/${verification.id}/review`, 'admin', {
          decision: 'APPROVE',
          reviewNote:
            'Disetujui hanya untuk skenario QA lokal. Dokumen ini jelas bertanda simulasi dan bukan bukti legalitas nyata.'
        });
      }
      if (!report.accounts.some((item) => item.id === record.id))
        report.accounts.push({
          ...person,
          id: record.id,
          verificationId: verification.id,
          verificationStatus: verification.status
        });
      checkpoint();
    }
    process.stdout.write('Registered, email-verified and Admin-reviewed 14 new demo accounts.\n');
    const addresses = await resolveAreas(regions);
    const types = await prisma.attributeType.findMany({ where: { isActive: true } });
    const categoryMap = new Map();
    for (const group of plan.groups) {
      let category = await prisma.category.findUnique({
        where: { slug: group.slug },
        include: { attributes: true }
      });
      if (!category && group.existing) throw new Error(`Missing original category: ${group.slug}`);
      if (!category) {
        category = await call('POST', '/categories', 'admin', {
          name: group.name,
          slug: group.slug,
          durationUnit: group.unit,
          description: `Sewa ${group.name.toLowerCase()} dengan spesifikasi dan tarif per ${group.unit === 'hour' ? 'jam' : 'hari'}.`
        });
      }
      if (category.status !== 'ACTIVE' || category.durationUnit !== group.unit)
        throw new Error('Category configuration differs');
      if (!group.existing) {
        const fields = [
          {
            label: group.typeLabel,
            type: 'SINGLE_SELECT_SPEC',
            options: { values: group.options },
            isFilterable: true,
            isRequired: true
          },
          {
            label: group.numberLabel,
            type: 'NUMERIC_SPEC',
            validation: { min: 1 },
            isFilterable: true,
            isRequired: true
          },
          {
            label: 'Lokasi layanan',
            type: 'LOCATION',
            options: { addressSource: 'PRIMARY_AREA' },
            isFilterable: true,
            isRequired: true
          },
          { label: group.detailLabel, type: 'TEXT_SPEC', isFilterable: false, isRequired: false }
        ];
        for (const [index, field] of fields.entries()) {
          const { type, ...payload } = field;
          if (!category.attributes?.some((item) => item.label === field.label))
            await call('POST', `/categories/${category.id}/attributes`, 'admin', {
              ...payload,
              attributeTypeId: types.find((item) => item.code === type).id,
              sortOrder: index
            });
        }
      }
      category = await prisma.category.findUnique({
        where: { id: category.id },
        include: { attributes: true }
      });
      categoryMap.set(group.slug, category);
      if (!report.categories.some((item) => item.id === category.id))
        report.categories.push({ id: category.id, name: group.name, slug: group.slug });
      checkpoint();
    }
    const base = new Date(
      new Date(report.startedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }) + 'T09:00:00+07:00'
    );
    const listingMap = new Map();
    for (const item of plan.listings) {
      const person = plan.sellers[item.sellerIndex];
      const category = categoryMap.get(item.group.slug);
      const address = addresses[item.areaIndex];
      let asset = await prisma.asset.findFirst({
        where: {
          metadata: { path: ['activityKey'], equals: item.key },
          AND: { metadata: { path: ['activityBatch'], equals: BATCH } }
        }
      });
      if (!asset)
        asset = await call('POST', '/assets', person.email, {
          name: item.name,
          description: item.description,
          assetType: 'OTHER',
          categoryId: category.id,
          baseLocation: regions.addressLabel(address),
          address,
          serviceArea: regions.addressLabel(address),
          defaultPriceAmount: item.rate,
          metadata: { activityBatch: BATCH, activityKey: item.key, imageUrl: item.imageUrl },
          terms: [
            item.group.included,
            'Foto ilustrasi; identitas usaha, alamat jalan dan harga fiktif untuk QA lokal.'
          ],
          attributeValues: valuesFor(category, item.group, item, regions.addressLabel(address))
        });
      if (asset.ownerId !== sessions.get(person.email).user.id || asset.categoryId !== category.id)
        throw new Error('Seed asset ownership differs');
      if (!(await prisma.assetAvailability.count({ where: { assetId: asset.id } })))
        await call('POST', `/assets/${asset.id}/availabilities`, person.email, {
          startAt: new Date(+base + 2 * DAY),
          endAt: new Date(+base + 120 * DAY),
          priceAmount: item.rate,
          currency: 'IDR',
          ...(item.group.unit === 'hour'
            ? {
                operatingHours: {
                  timeZone: 'Asia/Jakarta',
                  daysOfWeek:
                    item.group.slug === 'studio-ruang-kreatif' ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6],
                  opensAt: item.group.slug === 'studio-ruang-kreatif' ? '10:00' : '09:00',
                  closesAt: item.group.slug === 'studio-ruang-kreatif' ? '22:00' : '18:00'
                }
              }
            : {})
        });
      if (asset.status === 'DRAFT') asset = await call('PATCH', `/assets/${asset.id}/submit`, person.email);
      if (asset.status === 'PENDING_APPROVAL')
        asset = await call('PATCH', `/assets/${asset.id}/review`, 'admin', {
          decision: 'APPROVE',
          reviewNote:
            'Kategori, tarif, deskripsi dan kalender ditinjau untuk demonstrasi QA lokal. Identitas unit dan foto bersifat ilustrasi.'
        });
      if (asset.status !== 'ACTIVE') throw new Error(`Unexpected publication state ${asset.status}`);
      const row = {
        id: asset.id,
        key: item.key,
        name: asset.name,
        category: item.group.name,
        seller: person.email,
        rate: item.rate,
        unit: item.group.unit,
        url: `http://127.0.0.1:4300/rentals/${asset.id}`
      };
      listingMap.set(item.key, row);
      if (!report.listings.some((listing) => listing.id === row.id)) report.listings.push(row);
      checkpoint();
    }
    process.stdout.write('Published and Admin-approved 80 rental listings.\n');

    async function payAndAcknowledge(targetType, targetId, buyer, seller, amount, key) {
      let payment = await prisma.payment.findFirst({
        where: targetType === 'RENTAL_ORDER' ? { rentalOrderId: targetId } : { orderId: targetId }
      });
      if (!payment) {
        const wallet = await call('GET', '/wallet/me', buyer.email);
        if (wallet.balance < amount)
          await call(
            'POST',
            '/wallet/top-ups',
            buyer.email,
            {
              amount: amount - wallet.balance + 500000,
              description: 'Top-up simulasi untuk demonstrasi QA lokal, bukan transfer bank.'
            },
            `topup-${key}`
          );
        payment = await call('POST', '/payments', buyer.email, { targetType, targetId }, `pay-${key}`);
      }
      if (Number(payment.amount) !== amount || payment.status !== 'SUCCEEDED')
        throw new Error(`Unexpected paid amount/status for ${key}: ${payment.status}`);
      const route = targetType === 'RENTAL_ORDER' ? 'rentals' : 'orders';
      const result = await call('PATCH', `/${route}/${targetId}/acknowledge`, seller.email, {
        note: 'Ketersediaan, kelengkapan dan jadwal telah diperiksa. Kami siap melayani sesuai spesifikasi pesanan; serah terima dilakukan pada awal jadwal.'
      });
      if (!result.sellerAcknowledgedAt || result.status !== 'CONFIRMED')
        throw new Error('Seller readiness not persisted');
      const receipt = await call('GET', `/payments/receipts/${targetType}/${targetId}`, buyer.email);
      return {
        paymentId: payment.id,
        amount,
        status: result.status,
        sellerAcknowledgedAt: result.sellerAcknowledgedAt,
        receiptNumber: receipt.receiptNumber || payment.receiptNumber
      };
    }
    for (const item of plan.bookings) {
      const asset = listingMap.get(item.assetKey);
      const buyer = plan.buyers[item.buyerIndex];
      const seller = plan.sellers[item.sellerIndex];
      let row = report.bookings.find((booking) => booking.key === item.key);
      if (!row) {
        let rental = await prisma.rentalOrder.findFirst({
          where: {
            assetId: asset.id,
            buyerId: sessions.get(buyer.email).user.id,
            bookingStartAt: item.startAt,
            bookingEndAt: item.endAt,
            notes: item.note
          }
        });
        if (!rental) {
          const slots = await prisma.assetAvailability.findMany({
            where: {
              assetId: asset.id,
              status: 'AVAILABLE',
              startAt: { lte: item.startAt },
              endAt: { gte: item.endAt }
            }
          });
          if (slots.length !== 1) throw new Error('Expected one free direct-booking interval');
          rental = await call('POST', '/rentals', buyer.email, {
            availabilityId: slots[0].id,
            startAt: item.startAt,
            endAt: item.endAt,
            notes: item.note
          });
        }
        if (!['PENDING_PAYMENT', 'CONFIRMED'].includes(rental.status))
          throw new Error('Existing demo booking no longer resumable');
        if (Number(rental.priceAmount) !== item.amount || rental.billableUnits !== item.units)
          throw new Error('Direct price mismatch');
        row = {
          key: item.key,
          id: rental.id,
          listing: asset.name,
          buyer: buyer.email,
          seller: seller.email,
          startAt: item.startAt,
          endAt: item.endAt,
          amount: item.amount,
          url: `http://127.0.0.1:4300/orders/rentals/${rental.id}`
        };
        report.bookings.push(row);
        checkpoint();
      }
      Object.assign(
        row,
        await payAndAcknowledge('RENTAL_ORDER', row.id, buyer, seller, item.amount, item.key)
      );
      checkpoint();
    }
    process.stdout.write('24 direct bookings paid and acknowledged by their Sellers.\n');
    for (const item of plan.requests) {
      const buyer = plan.buyers[item.buyerIndex];
      const address = addresses[item.areaIndex];
      const category = categoryMap.get(item.group.slug);
      let request = await prisma.serviceRequest.findFirst({
        where: {
          metadata: { path: ['activityKey'], equals: item.key },
          AND: { metadata: { path: ['activityBatch'], equals: BATCH } }
        }
      });
      if (!request)
        request = await call('POST', '/service-requests', buyer.email, {
          title: item.title,
          description: item.description,
          categoryId: category.id,
          requestType: 'OTHER',
          status: 'OPEN',
          startAt: item.startAt,
          endAt: item.endAt,
          maxBudget: item.budget,
          currency: 'IDR',
          address,
          metadata: { activityBatch: BATCH, activityKey: item.key },
          requestedAttributeValues: valuesFor(category, item.group, item, regions.addressLabel(address))
        });
      if (request.buyerId !== sessions.get(buyer.email).user.id)
        throw new Error('Seed request ownership differs');
      let auction = await prisma.auction.findFirst({
        where: { serviceRequestId: request.id },
        include: { order: true }
      });
      if (!auction)
        auction = await call('POST', '/auctions', buyer.email, {
          serviceRequestId: request.id,
          title: request.title,
          description: request.description,
          auctionType: 'REVERSE',
          startAt: new Date(Date.now() - 60000),
          endAt: new Date(+new Date(report.startedAt) + (3 + (item.index % 3)) * DAY),
          startingPrice: item.budget,
          bidStepAmount: 10000,
          currency: 'IDR'
        });
      if (auction.status === 'DRAFT')
        auction = await call('PATCH', `/auctions/${auction.id}/publish`, buyer.email);
      const bids = [];
      for (const offer of item.offers) {
        const seller = plan.sellers[offer.sellerIndex];
        const asset = listingMap.get(offer.assetKey);
        let bid = await prisma.bid.findFirst({
          where: { auctionId: auction.id, assetId: asset.id, bidderId: sessions.get(seller.email).user.id }
        });
        if (!bid)
          bid = await call('POST', '/bids', seller.email, {
            auctionId: auction.id,
            assetId: asset.id,
            amount: offer.amount,
            currency: 'IDR',
            notes: offer.note
          });
        bids.push({ id: bid.id, seller: seller.email, assetId: asset.id, amount: Number(bid.amount) });
      }
      let row = report.requests.find((entry) => entry.id === request.id);
      if (!row) {
        row = {
          id: request.id,
          key: item.key,
          auctionId: auction.id,
          title: request.title,
          category: item.group.name,
          buyer: buyer.email,
          budget: item.budget,
          startAt: item.startAt,
          endAt: item.endAt,
          bids,
          url: `http://127.0.0.1:4300/auctions/${auction.id}`
        };
        report.requests.push(row);
        checkpoint();
      }
      if (item.winnerIndex !== null) {
        const chosen = bids[item.winnerIndex];
        let order = await prisma.order.findUnique({ where: { auctionId: auction.id } });
        if (!order) {
          const selected = await call('PATCH', `/auctions/${auction.id}/select-winner`, buyer.email, {
            bidId: chosen.id
          });
          order = selected.order;
        }
        if (!order) throw new Error('Award did not produce an order');
        row.orderId = order.id;
        row.orderUrl = `http://127.0.0.1:4300/orders/${order.id}`;
        row.winner = chosen.seller;
        Object.assign(
          row,
          await payAndAcknowledge(
            'AUCTION_ORDER',
            order.id,
            buyer,
            plan.sellers.find((seller) => seller.email === chosen.seller),
            chosen.amount,
            item.key
          )
        );
      } else row.status = 'OPEN';
      checkpoint();
    }
    const after = await snapshot(prisma, report.baseline.ids);
    if (after.digest !== report.baseline.digest)
      throw new Error(
        'Pre-existing accounts/contracts/payments/balances/configuration changed; inspect before retrying'
      );
    report.preExistingRecordsUnchanged = true;
    delete report.lastError;
    report.completedAt = new Date().toISOString();
    checkpoint();
    return {
      batch: BATCH,
      removed: report.removed,
      accounts: report.accounts.length,
      listings: report.listings.length,
      requests: report.requests.length,
      bids: report.requests.reduce((n, row) => n + row.bids.length, 0),
      paidDirect: report.bookings.filter((row) => row.paymentId).length,
      paidReverse: report.requests.filter((row) => row.paymentId).length,
      openAuctions: report.requests.filter((row) => !row.orderId).length,
      preExistingRecordsUnchanged: true,
      reportFile,
      privateAccountFile: privateFile
    };
  } catch (error) {
    if (report) {
      report.lastError = error.message;
      writeJson(reportFile, report);
    }
    throw error;
  } finally {
    if (lock !== undefined) {
      fs.closeSync(lock);
      fs.unlinkSync(lockFile);
    }
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (
    args.some((arg) => !['--dry-run', '--apply', '--replace-previous'].includes(arg)) ||
    (args.includes('--dry-run') && args.includes('--apply'))
  ) {
    process.stderr.write(
      'Usage: node scripts/replace-demo-marketplace.js [--dry-run | --apply --replace-previous]\n'
    );
    process.exitCode = 1;
  } else
    run({ apply: args.includes('--apply'), replace: args.includes('--replace-previous') })
      .then((result) => process.stdout.write(JSON.stringify(result, null, 2) + '\n'))
      .catch((error) => {
        process.stderr.write(error.message + '\n');
        process.exitCode = 1;
      });
}

module.exports = { inspectOld, run };
