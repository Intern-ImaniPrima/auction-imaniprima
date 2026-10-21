const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Prisma } = require('@prisma/client');
const { BATCH, OLD_BATCH, buildActivityPlan } = require('./marketplace-activity-data');
const { assertLocalTarget } = require('./demo-catalog-data');

function renderIndex(report) {
  const money = (value) => 'Rp ' + new Intl.NumberFormat('id-ID').format(value);
  const local = (value) =>
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date(value)) + ' WIB';
  const label = (value) => value.replaceAll('|', '-');
  const lines = [
    '# Indeks Aktivitas Marketplace',
    '',
    `Batch: ${BATCH}. Dibangkitkan dari manifest workflow, tanpa credential atau token.`,
    '',
    '## Listing',
    '',
    '| Listing | Seller | Tarif |',
    '| --- | --- | --- |'
  ];
  for (const row of report.listings)
    lines.push(
      `| [${label(row.name)}](${row.url}) | ${row.seller} | ${money(row.rate)}/${row.unit === 'hour' ? 'jam' : 'hari'} |`
    );
  lines.push(
    '',
    '## Permintaan Dan Penawaran',
    '',
    '| Permintaan | Buyer | Bid | Hasil |',
    '| --- | --- | --- | --- |'
  );
  for (const row of report.requests)
    lines.push(
      `| [${label(row.title)}](${row.url}) | ${row.buyer} | ${row.bids.length} | ${row.orderId ? `Dibayar: ${row.winner}` : 'Terbuka dengan penawaran'} |`
    );
  lines.push(
    '',
    '## Booking Langsung Berbayar',
    '',
    '| Pesanan | Buyer | Seller | Jadwal | Pembayaran | Bukti |',
    '| --- | --- | --- | --- | --- | --- |'
  );
  for (const row of report.bookings)
    lines.push(
      `| [${label(row.listing)}](http://127.0.0.1:4300/orders/rentals/${row.id}) | ${row.buyer} | ${row.seller} | ${local(row.startAt)} - ${local(row.endAt)} | ${money(row.amount)} | [${row.receiptNumber}](http://127.0.0.1:4300/orders/rentals/${row.id}/receipt) |`
    );
  lines.push(
    '',
    '## Pemenang Lelang Berbayar',
    '',
    '| Pesanan | Buyer | Seller | Total penawaran | Bukti |',
    '| --- | --- | --- | --- | --- |'
  );
  for (const row of report.requests.filter((item) => item.orderId))
    lines.push(
      `| [${label(row.title)}](${row.orderUrl}) | ${row.buyer} | ${row.winner} | ${money(row.amount)} | [${row.receiptNumber}](http://127.0.0.1:4300/orders/${row.orderId}/receipt) |`
    );
  lines.push(
    '',
    'Masuk sebagai pihak transaksi atau Admin yang berwenang. Jadwal masa depan belum boleh ditandai selesai.'
  );
  return lines.join('\n') + '\n';
}

async function run() {
  const env = require('../src/config/env');
  assertLocalTarget(env.databaseUrl, env.nodeEnv);
  const prisma = require('../src/config/prisma');
  const root = path.resolve(__dirname, '../test-results', BATCH);
  const report = JSON.parse(fs.readFileSync(path.join(root, 'report.json'), 'utf8'));
  const plan = buildActivityPlan(new Date(report.startedAt));
  assert.ok(report.completedAt && report.preExistingRecordsUnchanged, 'Workflow must complete first');
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const userIds = report.accounts.map((item) => item.id);
        const users = await tx.user.findMany({
          where: { id: { in: userIds } },
          select: {
            id: true,
            status: true,
            emailVerifiedAt: true,
            verificationStatus: true,
            verificationRequests: {
              select: { status: true, reviewerId: true, documentMimeType: true, documentSizeBytes: true }
            }
          }
        });
        assert.equal(users.length, 14);
        for (const user of users) {
          assert.equal(user.status, 'ACTIVE');
          assert.equal(user.verificationStatus, 'VERIFIED');
          assert.ok(user.emailVerifiedAt);
          assert.ok(
            user.verificationRequests.some(
              (item) =>
                item.status === 'APPROVED' &&
                item.reviewerId &&
                item.documentMimeType === 'image/png' &&
                item.documentSizeBytes > 0
            )
          );
        }
        const assets = await tx.asset.findMany({
          where: { metadata: { path: ['activityBatch'], equals: BATCH } }
        });
        assert.equal(assets.length, 80);
        for (const asset of assets) {
          assert.equal(asset.status, 'ACTIVE');
          assert.ok(asset.reviewerId && asset.reviewedAt);
        }
        assert.equal(
          await tx.asset.count({ where: { metadata: { path: ['demoCatalogBatch'], equals: OLD_BATCH } } }),
          0
        );
        assert.equal(
          await tx.serviceRequest.count({
            where: { metadata: { path: ['demoCatalogBatch'], equals: OLD_BATCH } }
          }),
          0
        );
        const buyerIds = report.accounts.filter((item) => item.role === 'BUYER').map((item) => item.id);
        const rentals = await tx.rentalOrder.findMany({
          where: { buyerId: { in: buyerIds } },
          include: { payment: true }
        });
        assert.equal(rentals.length, 24);
        for (const rental of rentals) {
          const row = report.bookings.find((item) => item.id === rental.id);
          const expected = plan.bookings.find((item) => item.key === row.key);
          assert.equal(Number(rental.priceAmount), expected.amount);
          assert.equal(rental.billableUnits, expected.units);
          assert.equal(+rental.bookingStartAt, +expected.startAt);
          assert.equal(+rental.bookingEndAt, +expected.endAt);
          assert.equal(rental.status, 'CONFIRMED');
          assert.ok(rental.sellerAcknowledgedAt);
          assert.equal(rental.payment.status, 'SUCCEEDED');
          assert.equal(Number(rental.payment.amount), expected.amount);
          assert.equal(rental.payment.receiptSnapshot.payment.amount, expected.amount);
        }
        const requests = await tx.serviceRequest.findMany({
          where: { metadata: { path: ['activityBatch'], equals: BATCH } },
          include: { auctions: { include: { bids: true, order: { include: { payment: true } } } } }
        });
        assert.equal(requests.length, 40);
        const auctions = requests.flatMap((item) => item.auctions);
        const bids = auctions.flatMap((item) => item.bids);
        const orders = auctions.filter((item) => item.order).map((item) => item.order);
        assert.equal(auctions.length, 40);
        assert.equal(bids.length, 56);
        assert.equal(orders.length, 16);
        for (const [status, count] of [
          ['WINNING', 16],
          ['REJECTED', 16],
          ['ACTIVE', 24]
        ])
          assert.equal(bids.filter((item) => item.status === status).length, count);
        assert.equal(auctions.filter((item) => item.status === 'OPEN').length, 24);
        for (const order of orders) {
          const bid = bids.find((item) => item.id === order.winningBidId);
          assert.equal(Number(order.amount), Number(bid.amount));
          assert.equal(order.vendorId, bid.bidderId);
          assert.equal(order.status, 'CONFIRMED');
          assert.ok(order.sellerAcknowledgedAt);
          assert.equal(order.payment.status, 'SUCCEEDED');
          assert.equal(Number(order.payment.amount), Number(bid.amount));
          assert.equal(order.payment.receiptSnapshot.payment.amount, Number(bid.amount));
        }
        const wallets = await tx.wallet.findMany({
          where: { userId: { in: buyerIds } },
          include: { transactions: true }
        });
        assert.equal(wallets.length, 8);
        for (const wallet of wallets) {
          let balance = new Prisma.Decimal(0);
          for (const entry of wallet.transactions) {
            assert.equal(entry.status, 'SUCCEEDED');
            balance = entry.type === 'PAYMENT' ? balance.sub(entry.amount) : balance.add(entry.amount);
          }
          assert.ok(balance.equals(wallet.balance), 'Wallet must reconcile to its ledger');
        }
        const payments = [...rentals.map((item) => item.payment), ...orders.map((item) => item.payment)];
        assert.equal(new Set(payments.map((item) => item.id)).size, 40);
        assert.equal(
          await tx.walletTransaction.count({ where: { userId: { in: buyerIds }, type: 'PAYMENT' } }),
          40
        );
        return {
          batch: BATCH,
          checkedAt: new Date().toISOString(),
          accounts: 14,
          approvedDocuments: 14,
          activeReviewedListings: 80,
          requests: 40,
          bids: 56,
          paidDirect: 24,
          paidReverse: 16,
          paymentReceipts: 40,
          readinessAcknowledgements: 40,
          openAuctions: 24,
          buyerWalletsReconciled: 8,
          totalPaid: payments.reduce((sum, item) => sum + Number(item.amount), 0),
          previousBatchRemoved: true,
          noDuplicateTransactions: true
        };
      },
      { isolationLevel: 'RepeatableRead', timeout: 30000 }
    );
    fs.writeFileSync(path.join(root, 'audit.json'), JSON.stringify(result, null, 2));
    const docRoot = path.resolve(__dirname, '../../docs/qa', BATCH);
    fs.mkdirSync(docRoot, { recursive: true });
    fs.writeFileSync(path.join(docRoot, 'CATALOG.md'), renderIndex(report));
    fs.writeFileSync(path.join(docRoot, 'audit-summary.json'), JSON.stringify(result, null, 2));
    return result;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module)
  run()
    .then((result) => process.stdout.write(JSON.stringify(result, null, 2) + '\n'))
    .catch((error) => {
      process.stderr.write(error.message + '\n');
      process.exitCode = 1;
    });
module.exports = { renderIndex, run };
