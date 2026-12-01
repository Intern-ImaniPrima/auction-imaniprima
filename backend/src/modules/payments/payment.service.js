const { randomUUID } = require('node:crypto');
const { Prisma } = require('@prisma/client');

const prisma = require('../../config/prisma');
const { IDEMPOTENCY_OPERATIONS } = require('../../constants/idempotency');
const { NOTIFICATION_TYPES } = require('../../constants/notifications');
const { ORDER_STATUSES, ORDER_TYPES } = require('../../constants/orders');
const {
  PAYMENT_SIMULATION_MODES,
  PAYMENT_STATUSES,
  PAYMENT_TARGET_TYPES
} = require('../../constants/payments');
const { RENTAL_ORDER_STATUSES } = require('../../constants/rentals');
const { WALLET_TRANSACTION_STATUSES, WALLET_TRANSACTION_TYPES } = require('../../constants/wallets');
const HttpError = require('../../utils/http-error');
const { assertBookingActors } = require('../marketplace-config/booking-eligibility.service');
const { isAdmin } = require('../../utils/authorization');
const auditLogService = require('../audit-logs/audit-log.service');
const { serializeUser, userWithRolesInclude } = require('../auth/auth.serializer');
const idempotencyService = require('../idempotency/idempotency.service');
const marketplaceConfigService = require('../marketplace-config/marketplace-config.service');
const { assertBuyerEligible, assertBuyerRole } = require('../marketplace-config/marketplace-policy.service');
const notificationService = require('../notifications/notification.service');
const orderTimelineService = require('../order-timeline/order-timeline.service');
const { createPaymentReceipt } = require('./payment-receipt.service');
const { paymentInclude, serializePayment } = require('./payment.serializer');
const { ORDER_GROUP_REFERENCE, lockOrderGroup } = require('../order-groups/order-group-lifecycle');

function toNumber(value) {
  return Number(value);
}

function buildPaymentFilters(query) {
  const where = {};

  if (query.status) {
    where.status = query.status;
  }

  if (query.targetType) {
    where.targetType = query.targetType;
  }

  if (query.simulationMode) {
    where.simulationMode = query.simulationMode;
  }

  return where;
}

function assertCanViewPayment(auth, payment) {
  if (isAdmin(auth) || payment.payerId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Payment access is not allowed');
}

function assertTargetBelongsToPayer(auth, target) {
  if (target.buyerId === auth.userId) {
    return;
  }

  throw new HttpError(403, 'Only the buyer can pay this target');
}

function assertTargetCanBePaid(target, now = new Date()) {
  if (target.existingPayment) {
    throw new HttpError(409, 'Payment already exists for this target');
  }

  if (target.status !== target.pendingStatus) {
    throw new HttpError(409, 'Only pending payment target can be paid');
  }

  if (target.paymentExpiresAt && target.paymentExpiresAt <= now) {
    throw new HttpError(409, 'Payment deadline has expired');
  }
  const isForwardOrder = target.entity.orderType === ORDER_TYPES.FORWARD_AUCTION;
  if (isForwardOrder) {
    if (target.entity.bookingEndAt && target.entity.bookingEndAt <= now) {
      throw new HttpError(
        409,
        'Waktu layanan sudah berakhir. Pembayaran pesanan ini tidak lagi dapat diproses.'
      );
    }
  } else if (target.entity.bookingStartAt && target.entity.bookingStartAt <= now) {
    throw new HttpError(
      409,
      'Waktu layanan sudah dimulai. Pembayaran pesanan ini tidak lagi dapat diproses.'
    );
  }
}

function assertNotGroupedOrder(target) {
  if (target.entity?.orderGroupId) {
    throw new HttpError(
      409,
      'Pesanan ini bagian dari alokasi beberapa Seller. Bayar seluruh kelompok sekaligus dari halaman alokasi.'
    );
  }
}

function assertPaymentSimulationMode(config, requiredMode) {
  if (config.paymentSimulationMode === requiredMode) {
    return;
  }

  if (requiredMode === PAYMENT_SIMULATION_MODES.WALLET) {
    throw new HttpError(409, 'Wallet payment is disabled while payment simulation mode is MARK_AS_PAID');
  }

  throw new HttpError(409, 'Mark-as-paid is disabled while payment simulation mode is WALLET');
}

async function getAuctionOrderTarget(targetId, client = prisma) {
  const order = await client.order.findUnique({
    where: {
      id: targetId
    },
    include: {
      payment: true
    }
  });

  if (!order) {
    throw new HttpError(404, 'Order not found');
  }

  return {
    entity: order,
    targetType: PAYMENT_TARGET_TYPES.AUCTION_ORDER,
    orderId: order.id,
    rentalOrderId: null,
    buyerId: order.buyerId,
    vendorId: order.vendorId,
    // The simulated deposit is charged together with the agreed price.
    amount: new Prisma.Decimal(order.amount).add(order.depositAmount ?? 0),
    rentAmount: order.amount,
    depositAmount: order.depositAmount ?? 0,
    currency: order.currency,
    status: order.status,
    pendingStatus: ORDER_STATUSES.PENDING_PAYMENT,
    confirmedStatus: ORDER_STATUSES.CONFIRMED,
    paymentExpiresAt: order.paymentExpiresAt,
    existingPayment: order.payment
  };
}

async function getRentalOrderTarget(targetId, client = prisma) {
  const rentalOrder = await client.rentalOrder.findUnique({
    where: {
      id: targetId
    },
    include: {
      payment: true
    }
  });

  if (!rentalOrder) {
    throw new HttpError(404, 'Rental order not found');
  }

  return {
    entity: rentalOrder,
    targetType: PAYMENT_TARGET_TYPES.RENTAL_ORDER,
    orderId: null,
    rentalOrderId: rentalOrder.id,
    buyerId: rentalOrder.buyerId,
    vendorId: rentalOrder.vendorId,
    // Rent plus the simulated deposit, which comes back in full on completion.
    amount: new Prisma.Decimal(rentalOrder.priceAmount).add(rentalOrder.depositAmount ?? 0),
    rentAmount: rentalOrder.priceAmount,
    depositAmount: rentalOrder.depositAmount ?? 0,
    currency: rentalOrder.currency,
    status: rentalOrder.status,
    pendingStatus: RENTAL_ORDER_STATUSES.PENDING_PAYMENT,
    confirmedStatus: RENTAL_ORDER_STATUSES.CONFIRMED,
    paymentExpiresAt: rentalOrder.paymentExpiresAt,
    existingPayment: rentalOrder.payment
  };
}

async function getPaymentTarget(payload, client = prisma) {
  if (payload.targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER) {
    return getAuctionOrderTarget(payload.targetId, client);
  }

  if (payload.targetType === PAYMENT_TARGET_TYPES.RENTAL_ORDER) {
    return getRentalOrderTarget(payload.targetId, client);
  }

  throw new HttpError(400, 'Unsupported payment target type');
}

async function getTargetBuyer(target, client = prisma) {
  const buyer = await client.user.findUnique({
    where: {
      id: target.buyerId
    },
    include: userWithRolesInclude
  });

  if (!buyer) {
    throw new HttpError(409, 'Payment target buyer account is unavailable');
  }

  return serializeUser(buyer);
}

async function getTargetSeller(target, client = prisma) {
  const seller = await client.user.findUnique({
    where: {
      id: target.vendorId
    },
    select: {
      id: true,
      name: true,
      email: true
    }
  });

  if (!seller) {
    throw new HttpError(409, 'Payment target seller account is unavailable');
  }

  return seller;
}

async function getTargetBuyerSummary(target, client = prisma) {
  const buyer = await client.user.findUnique({
    where: {
      id: target.buyerId
    },
    select: {
      id: true,
      name: true,
      email: true
    }
  });

  if (!buyer) {
    throw new HttpError(409, 'Payment target buyer account is unavailable');
  }

  return buyer;
}

async function getWalletForPayment(auth, currency, client = prisma) {
  const wallet = await client.wallet.findUnique({
    where: {
      userId: auth.userId
    }
  });

  if (!wallet) {
    throw new HttpError(409, 'Top up wallet before making payment');
  }

  if (wallet.currency !== currency) {
    throw new HttpError(400, 'Wallet currency must match payment currency');
  }

  return wallet;
}

async function markTargetConfirmed(tx, target, now) {
  const updateResult =
    target.targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER
      ? await tx.order.updateMany({
          where: {
            id: target.orderId,
            status: target.pendingStatus
          },
          data: {
            status: target.confirmedStatus,
            confirmedAt: now
          }
        })
      : await tx.rentalOrder.updateMany({
          where: {
            id: target.rentalOrderId,
            status: target.pendingStatus
          },
          data: {
            status: target.confirmedStatus,
            confirmedAt: now
          }
        });

  if (updateResult.count !== 1) {
    throw new HttpError(409, 'Payment target is no longer pending');
  }
}

async function performWalletPayment(tx, auth, user, payload) {
  const config = await marketplaceConfigService.ensureConfig(tx);
  assertPaymentSimulationMode(config, PAYMENT_SIMULATION_MODES.WALLET);

  const target = await getPaymentTarget(payload, tx);
  assertTargetBelongsToPayer(auth, target);
  assertNotGroupedOrder(target);
  assertTargetCanBePaid(target);
  await assertBuyerEligible(user, target.amount, target.currency, config);
  await assertBookingActors(tx, target.buyerId, target.vendorId, target.amount, target.currency, config);

  const wallet = await getWalletForPayment(auth, target.currency, tx);
  const amount = toNumber(target.amount);
  const debitResult = await tx.wallet.updateMany({
    where: {
      id: wallet.id,
      balance: {
        gte: amount
      }
    },
    data: {
      balance: {
        decrement: amount
      }
    }
  });

  if (debitResult.count !== 1) {
    throw new HttpError(409, 'Insufficient wallet balance');
  }

  const updatedWallet = await tx.wallet.findUnique({
    where: {
      id: wallet.id
    }
  });

  if (!updatedWallet) {
    throw new HttpError(409, 'Wallet is unavailable');
  }

  const balanceAfter = toNumber(updatedWallet.balance);
  const balanceBefore = Number(new Prisma.Decimal(updatedWallet.balance).add(target.amount));
  const now = new Date();
  const paymentId = randomUUID();
  const receiptBuyer = await getTargetBuyerSummary(target, tx);
  const seller = await getTargetSeller(target, tx);
  const receipt = createPaymentReceipt({
    paymentId,
    target,
    buyer: receiptBuyer,
    seller,
    simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
    amount,
    currency: target.currency,
    paidAt: now
  });

  await markTargetConfirmed(tx, target, now);

  const createdPayment = await tx.payment.create({
    data: {
      id: paymentId,
      payerId: auth.userId,
      walletId: updatedWallet.id,
      markedPaidById: null,
      targetType: target.targetType,
      simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
      orderId: target.orderId,
      rentalOrderId: target.rentalOrderId,
      amount,
      currency: target.currency,
      status: PAYMENT_STATUSES.SUCCEEDED,
      paidAt: now,
      markedPaidNote: null,
      receiptNumber: receipt.receiptNumber,
      receiptSnapshot: receipt.receiptSnapshot
    },
    include: paymentInclude
  });

  await orderTimelineService.recordPaymentSucceeded(tx, {
    targetType: target.targetType,
    targetId: payload.targetId,
    actorId: auth.userId,
    fromStatus: target.pendingStatus,
    toStatus: target.confirmedStatus,
    occurredAt: now,
    title: 'Pembayaran berhasil',
    message: `Pembayaran simulasi ${target.currency} ${amount} berhasil dan order dikonfirmasi.`,
    metadata: {
      paymentId: createdPayment.id,
      walletId: updatedWallet.id,
      simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
      amount,
      currency: target.currency
    }
  });

  await tx.walletTransaction.create({
    data: {
      walletId: updatedWallet.id,
      userId: auth.userId,
      paymentId: createdPayment.id,
      type: WALLET_TRANSACTION_TYPES.PAYMENT,
      status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
      amount,
      currency: target.currency,
      balanceBefore,
      balanceAfter,
      description: `Simulated payment for ${target.targetType}`,
      referenceType: target.targetType,
      referenceId: payload.targetId
    }
  });

  await notificationService.createManyForUsers(tx, [
    {
      userId: auth.userId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      title: 'Payment berhasil',
      message: `Pembayaran simulasi ${target.currency} ${amount} berhasil dan order sudah dikonfirmasi.`,
      referenceType: target.targetType,
      referenceId: payload.targetId
    },
    {
      userId: target.vendorId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      title: 'Order sudah dibayar',
      message: `Buyer menyelesaikan pembayaran simulasi ${target.currency} ${amount}.`,
      referenceType: target.targetType,
      referenceId: payload.targetId
    }
  ]);

  await auditLogService.create(
    {
      actorId: auth.userId,
      actorRole: auth.roles[0],
      action: 'WALLET_PAYMENT_SUCCEEDED',
      entityType: 'Payment',
      entityId: createdPayment.id,
      metadata: {
        targetType: target.targetType,
        targetId: payload.targetId,
        simulationMode: PAYMENT_SIMULATION_MODES.WALLET,
        walletId: updatedWallet.id,
        amount,
        currency: target.currency
      }
    },
    tx
  );

  return serializePayment(createdPayment);
}

async function create(auth, user, payload, idempotencyKey) {
  assertBuyerRole(user);

  try {
    return await idempotencyService.execute({
      userId: auth.userId,
      operation: IDEMPOTENCY_OPERATIONS.WALLET_PAYMENT,
      key: idempotencyKey,
      payload,
      handler: (tx) => performWalletPayment(tx, auth, user, payload)
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new HttpError(409, 'Payment already exists for this target');
    }

    throw error;
  }
}

async function performMarkAsPaid(tx, auth, payload) {
  const config = await marketplaceConfigService.ensureConfig(tx);
  assertPaymentSimulationMode(config, PAYMENT_SIMULATION_MODES.MARK_AS_PAID);

  const target = await getPaymentTarget(payload, tx);
  assertNotGroupedOrder(target);
  assertTargetCanBePaid(target);

  const buyer = await getTargetBuyer(target, tx);
  await assertBuyerEligible(buyer, target.amount, target.currency, config);
  await assertBookingActors(tx, target.buyerId, target.vendorId, target.amount, target.currency, config);

  const amount = toNumber(target.amount);
  const now = new Date();
  const paymentId = randomUUID();
  const seller = await getTargetSeller(target, tx);
  const receipt = createPaymentReceipt({
    paymentId,
    target,
    buyer,
    seller,
    simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID,
    amount,
    currency: target.currency,
    paidAt: now,
    markedPaidNote: payload.note || null
  });

  await markTargetConfirmed(tx, target, now);

  const createdPayment = await tx.payment.create({
    data: {
      id: paymentId,
      payerId: target.buyerId,
      walletId: null,
      markedPaidById: auth.userId,
      targetType: target.targetType,
      simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID,
      orderId: target.orderId,
      rentalOrderId: target.rentalOrderId,
      amount,
      currency: target.currency,
      status: PAYMENT_STATUSES.SUCCEEDED,
      paidAt: now,
      markedPaidNote: payload.note || null,
      receiptNumber: receipt.receiptNumber,
      receiptSnapshot: receipt.receiptSnapshot
    },
    include: paymentInclude
  });

  await orderTimelineService.recordPaymentSucceeded(tx, {
    targetType: target.targetType,
    targetId: payload.targetId,
    actorId: auth.userId,
    fromStatus: target.pendingStatus,
    toStatus: target.confirmedStatus,
    occurredAt: now,
    title: 'Pembayaran ditandai lunas',
    message: `Admin menandai pembayaran simulasi ${target.currency} ${amount} sebagai lunas dan order dikonfirmasi.`,
    metadata: {
      paymentId: createdPayment.id,
      markedPaidById: auth.userId,
      simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID,
      amount,
      currency: target.currency
    }
  });

  await notificationService.createManyForUsers(tx, [
    {
      userId: target.buyerId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      title: 'Payment ditandai lunas',
      message: `Admin menandai pembayaran simulasi ${target.currency} ${amount} sebagai lunas.`,
      referenceType: target.targetType,
      referenceId: payload.targetId
    },
    {
      userId: target.vendorId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      title: 'Order sudah dibayar',
      message: `Admin mengonfirmasi pembayaran simulasi ${target.currency} ${amount}.`,
      referenceType: target.targetType,
      referenceId: payload.targetId
    }
  ]);

  await auditLogService.create(
    {
      actorId: auth.userId,
      actorRole: auth.roles[0],
      action: 'PAYMENT_MARKED_AS_PAID',
      entityType: 'Payment',
      entityId: createdPayment.id,
      metadata: {
        targetType: target.targetType,
        targetId: payload.targetId,
        buyerId: target.buyerId,
        vendorId: target.vendorId,
        simulationMode: PAYMENT_SIMULATION_MODES.MARK_AS_PAID,
        note: payload.note || null,
        amount,
        currency: target.currency
      }
    },
    tx
  );

  return serializePayment(createdPayment);
}

async function markAsPaid(auth, payload, idempotencyKey) {
  if (!isAdmin(auth)) {
    throw new HttpError(403, 'Only admin can mark a payment as paid');
  }

  try {
    return await idempotencyService.execute({
      userId: auth.userId,
      operation: IDEMPOTENCY_OPERATIONS.PAYMENT_MARK_AS_PAID,
      key: idempotencyKey,
      payload,
      handler: (tx) => performMarkAsPaid(tx, auth, payload)
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      throw new HttpError(409, 'Payment already exists for this target');
    }

    throw error;
  }
}

async function list(query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = buildPaymentFilters(query);

  const [total, payments] = await prisma.$transaction([
    prisma.payment.count({
      where
    }),
    prisma.payment.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: paymentInclude
    })
  ]);

  return {
    items: payments.map(serializePayment),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function listMine(auth, query) {
  const page = query.page || 1;
  const limit = query.limit || 20;
  const where = {
    ...buildPaymentFilters(query),
    payerId: auth.userId
  };

  const [total, payments] = await prisma.$transaction([
    prisma.payment.count({
      where
    }),
    prisma.payment.findMany({
      where,
      orderBy: {
        createdAt: 'desc'
      },
      skip: (page - 1) * limit,
      take: limit,
      include: paymentInclude
    })
  ]);

  return {
    items: payments.map(serializePayment),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    }
  };
}

async function getById(id, auth) {
  const payment = await prisma.payment.findUnique({
    where: {
      id
    },
    include: paymentInclude
  });

  if (!payment) {
    throw new HttpError(404, 'Payment not found');
  }

  assertCanViewPayment(auth, payment);

  return serializePayment(payment);
}

async function getReceipt(targetType, targetId, auth) {
  const payment = await prisma.payment.findUnique({
    where:
      targetType === PAYMENT_TARGET_TYPES.AUCTION_ORDER
        ? {
            orderId: targetId
          }
        : {
            rentalOrderId: targetId
          },
    select: {
      status: true,
      receiptSnapshot: true,
      order: {
        select: {
          buyerId: true,
          vendorId: true
        }
      },
      rentalOrder: {
        select: {
          buyerId: true,
          vendorId: true
        }
      }
    }
  });

  if (!payment) {
    throw new HttpError(404, 'Payment receipt not found');
  }

  const target = payment.order || payment.rentalOrder;

  if (!target) {
    throw new HttpError(409, 'Payment target is unavailable');
  }

  if (!isAdmin(auth) && target.buyerId !== auth.userId && target.vendorId !== auth.userId) {
    throw new HttpError(403, 'Payment receipt access is not allowed');
  }

  if (payment.status !== PAYMENT_STATUSES.SUCCEEDED || !payment.receiptSnapshot) {
    throw new HttpError(409, 'Payment receipt is not available');
  }

  return payment.receiptSnapshot;
}

// One simulated checkout for every Seller in a multi-Seller award. Each Seller's order keeps its own
// payment and receipt; the Buyer's wallet is debited once for the total. Any refusal (deadline,
// eligibility, short balance) rolls back the whole group, so no Seller is paid without the others.
async function settleOrderGroup(tx, auth, groupId, simulationMode, note = null) {
  const config = await marketplaceConfigService.ensureConfig(tx);
  assertPaymentSimulationMode(config, simulationMode);
  const group = await lockOrderGroup(tx, groupId);
  const wallet = simulationMode === PAYMENT_SIMULATION_MODES.WALLET;
  if (wallet && group.buyerId !== auth.userId) {
    throw new HttpError(403, 'Hanya Buyer pemilik alokasi yang dapat membayar kelompok ini.');
  }
  const now = new Date();
  if (group.status !== ORDER_STATUSES.PENDING_PAYMENT) {
    throw new HttpError(409, 'Kelompok pesanan ini tidak lagi menunggu pembayaran.');
  }
  if (group.paymentExpiresAt <= now) throw new HttpError(409, 'Batas waktu pembayaran kelompok sudah lewat.');

  const targets = [];
  for (const order of group.orders) {
    const target = await getAuctionOrderTarget(order.id, tx);
    assertTargetCanBePaid(target, now);
    targets.push(target);
  }
  const total = targets.reduce((sum, target) => sum.add(target.amount), new Prisma.Decimal(0));
  const rent = targets.reduce((sum, target) => sum.add(target.rentAmount), new Prisma.Decimal(0));
  if (!targets.length || !rent.eq(group.totalAmount)) {
    throw new HttpError(409, 'Total kelompok tidak lagi sesuai dengan pesanan Seller. Muat ulang halaman.');
  }

  const buyer = await getTargetBuyer(targets[0], tx);
  await assertBuyerEligible(buyer, total, group.currency, config);
  // KYC follows the total the Buyer commits to, not each Seller's share.
  for (const target of targets) {
    await assertBookingActors(tx, target.buyerId, target.vendorId, total, group.currency, config);
  }

  let updatedWallet = null;
  if (wallet) {
    const buyerWallet = await getWalletForPayment(auth, group.currency, tx);
    const debit = await tx.wallet.updateMany({
      where: { id: buyerWallet.id, balance: { gte: total } },
      data: { balance: { decrement: total } }
    });
    if (debit.count !== 1) {
      throw new HttpError(409, 'Saldo wallet tidak cukup untuk membayar seluruh kelompok sekaligus.');
    }
    updatedWallet = await tx.wallet.findUnique({ where: { id: buyerWallet.id } });
  }

  const buyerSummary = await getTargetBuyerSummary(targets[0], tx);
  const paymentIds = [];
  for (const target of targets) {
    const amount = toNumber(target.amount);
    const paymentId = randomUUID();
    const seller = await getTargetSeller(target, tx);
    const receipt = createPaymentReceipt({
      paymentId,
      target,
      buyer: wallet ? buyerSummary : buyer,
      seller,
      simulationMode,
      amount,
      currency: target.currency,
      paidAt: now,
      ...(wallet ? {} : { markedPaidNote: note })
    });
    await markTargetConfirmed(tx, target, now);
    await tx.payment.create({
      data: {
        id: paymentId,
        payerId: target.buyerId,
        walletId: updatedWallet?.id || null,
        markedPaidById: wallet ? null : auth.userId,
        targetType: target.targetType,
        simulationMode,
        orderId: target.orderId,
        rentalOrderId: null,
        amount,
        currency: target.currency,
        status: PAYMENT_STATUSES.SUCCEEDED,
        paidAt: now,
        markedPaidNote: wallet ? null : note,
        receiptNumber: receipt.receiptNumber,
        receiptSnapshot: receipt.receiptSnapshot
      }
    });
    paymentIds.push(paymentId);
    await orderTimelineService.recordPaymentSucceeded(tx, {
      targetType: target.targetType,
      targetId: target.orderId,
      actorId: auth.userId,
      fromStatus: target.pendingStatus,
      toStatus: target.confirmedStatus,
      occurredAt: now,
      title: wallet ? 'Pembayaran kelompok berhasil' : 'Pembayaran kelompok ditandai lunas',
      message: `Bagian Seller ${target.currency} ${amount} lunas melalui satu pembayaran kelompok.`,
      metadata: { paymentId, orderGroupId: group.id, simulationMode, amount, currency: target.currency }
    });
  }

  const confirmed = await tx.orderGroup.updateMany({
    where: { id: group.id, status: ORDER_STATUSES.PENDING_PAYMENT },
    data: { status: ORDER_STATUSES.CONFIRMED, confirmedAt: now }
  });
  if (confirmed.count !== 1) throw new HttpError(409, 'Kelompok pesanan ini tidak lagi menunggu pembayaran.');

  if (wallet) {
    await tx.walletTransaction.create({
      data: {
        walletId: updatedWallet.id,
        userId: auth.userId,
        paymentId: null,
        type: WALLET_TRANSACTION_TYPES.PAYMENT,
        status: WALLET_TRANSACTION_STATUSES.SUCCEEDED,
        amount: total,
        currency: group.currency,
        balanceBefore: new Prisma.Decimal(updatedWallet.balance).add(total),
        balanceAfter: updatedWallet.balance,
        description: `Pembayaran simulasi satu kelompok untuk ${targets.length} Seller`,
        referenceType: ORDER_GROUP_REFERENCE,
        referenceId: group.id
      }
    });
  }

  const totalAmount = toNumber(total);
  await notificationService.createManyForUsers(tx, [
    {
      userId: group.buyerId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      title: 'Pembayaran alokasi berhasil',
      message: `Pembayaran simulasi ${group.currency} ${totalAmount} untuk ${targets.length} Seller berhasil. Semua pesanan dikonfirmasi.`,
      referenceType: ORDER_GROUP_REFERENCE,
      referenceId: group.id
    },
    ...targets.map((target) => ({
      userId: target.vendorId,
      type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
      title: 'Order sudah dibayar',
      message: `Buyer menyelesaikan pembayaran simulasi ${target.currency} ${toNumber(target.amount)} untuk bagian Anda.`,
      referenceType: target.targetType,
      referenceId: target.orderId
    }))
  ]);

  await auditLogService.create(
    {
      actorId: auth.userId,
      actorRole: auth.roles[0],
      action: wallet ? 'ORDER_GROUP_PAYMENT_SUCCEEDED' : 'ORDER_GROUP_MARKED_AS_PAID',
      entityType: 'OrderGroup',
      entityId: group.id,
      metadata: {
        simulationMode,
        walletId: updatedWallet?.id || null,
        paymentIds,
        orderIds: targets.map((target) => target.orderId),
        amount: totalAmount,
        currency: group.currency,
        note: wallet ? null : note
      }
    },
    tx
  );
  return group.id;
}

module.exports = {
  create,
  getById,
  getReceipt,
  list,
  listMine,
  markAsPaid,
  settleOrderGroup
};
