const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { root } = require('./config');
const { client, poll, waitUntil, backendNode } = require('./smoke');

async function lifecycle(config, options = {}) {
  const fixtureFile = path.join(config.directory, 'fixture.private.json');
  const fixture = JSON.parse(fs.readFileSync(fixtureFile, 'utf8'));
  const api = client(config, options);
  const actors = options.actors || {};
  for (const [role, credentials] of Object.entries(fixture.accounts)) {
    if (actors[role]) continue;
    const login = await api('POST', '/auth/login', null, {
      email: credentials.email,
      password: credentials.password
    });
    actors[role] = { token: login.tokens.accessToken, id: login.user.id };
  }
  const { buyer, seller, outsider } = actors;
  const { listing, availability, category, unit0 } = fixture.entities;
  const scopeUrl = (route) => config.variables.FRONTEND_BASE_URL + '/api/v1' + route;
  async function denied(route, actor, status) {
    assert.equal(
      (
        await fetch(scopeUrl(route), {
          headers: {
            ...(actor ? { Authorization: 'Bearer ' + actor.token } : {}),
            ...(options.gateCookie ? { Cookie: options.gateCookie } : {})
          }
        })
      ).status,
      status
    );
  }
  const save = () => fs.writeFileSync(fixtureFile, JSON.stringify(fixture, null, 2), { mode: 0o600 });
  async function step(name, create) {
    if (!fixture.entities[name]) {
      fixture.entities[name] = await create();
      save();
    }
    return fixture.entities[name];
  }
  const requirement = await step('requirement', () => {
    const start = Date.now() + (options.reverseStartDays ?? 3) * 86400000;
    return api('POST', '/service-requests', buyer, {
      categoryId: category.id,
      requestType: 'OTHER',
      title: 'Distribusi tiga jam dari Tanjung Priok',
      description:
        'Satu truk box untuk distribusi terjadwal selama tiga jam. Harga penawaran adalah total paket untuk jadwal ini.',
      startAt: new Date(start).toISOString(),
      endAt: new Date(start + 3 * 3600000).toISOString(),
      maxBudget: 600000,
      quantity: 1,
      status: 'OPEN',
      originLocation: 'Jakarta Utara'
    });
  });
  const auction = await step('auction', () =>
    api('POST', '/auctions', buyer, {
      serviceRequestId: requirement.id,
      title: requirement.title,
      auctionType: 'REVERSE',
      startAt: new Date(Date.now() - 1000).toISOString(),
      endAt: new Date(Date.now() + 3600000).toISOString(),
      startingPrice: 600000
    })
  );
  await step('published', () => api('PATCH', `/auctions/${auction.id}/publish`, buyer));
  const bid = await step('bid', () =>
    api('POST', '/bids', seller, { auctionId: auction.id, assetId: listing.id, amount: 250000, quantity: 1 })
  );
  const awarded = await step('awarded', () =>
    api('PATCH', `/auctions/${auction.id}/select-winner`, buyer, { bidId: bid.id })
  );
  const order = awarded.order;
  const paid = await step('reversePayment', () =>
    api('POST', '/payments', buyer, { targetType: 'AUCTION_ORDER', targetId: order.id })
  );
  assert.equal(paid.amount, 300000);
  await api('PATCH', `/orders/${order.id}/acknowledge`, seller, { trackingUnitIds: [unit0.id] });
  const receipt = await api('GET', `/payments/receipts/AUCTION_ORDER/${order.id}`, buyer);
  assert.equal(receipt.payment.amount, 300000);
  await denied(`/tracking/orders/AUCTION_ORDER/${order.id}/assignments`, outsider, 404);
  const { io } = require(path.join(root, 'frontend/node_modules/socket.io-client'));
  const socket = io(config.variables.FRONTEND_BASE_URL, {
    ...(options.gateCookie ? { extraHeaders: { Cookie: options.gateCookie } } : {}),
    transports: ['websocket'],
    auth: { token: seller.token }
  });
  let changed = false;
  const notificationReferences = new Set();
  socket.on('notifications:new', (event) => notificationReferences.add(event.referenceId));
  let active, start, end;
  socket.on('chat:changed', (event) => {
    if (event.conversationId === fixture.entities.conversation.id) changed = true;
  });
  try {
    await poll(() => Promise.resolve(socket.connected), Boolean, 15000);
    await api('POST', `/chat/${fixture.entities.conversation.id}/messages`, buyer, {
      clientMessageId: require('node:crypto').randomUUID(),
      body: 'Uji notifikasi realtime handover.'
    });
    await poll(() => Promise.resolve(changed), Boolean, 15000);
    start = Date.now() + 20000;
    end = start + 30000;
    active = await api('POST', '/rentals', buyer, {
      availabilityId: availability.id,
      quantity: 1,
      startAt: new Date(start).toISOString(),
      endAt: new Date(end).toISOString()
    });
    await api('POST', '/payments', buyer, { targetType: 'RENTAL_ORDER', targetId: active.id });
    await poll(() => Promise.resolve(notificationReferences.has(active.id)), Boolean, 15000);
  } finally {
    socket.disconnect();
  }
  await api('PATCH', `/rentals/${active.id}/acknowledge`, seller, { trackingUnitIds: [unit0.id] });
  const future = await api('GET', `/tracking/orders/RENTAL_ORDER/${active.id}`, buyer);
  assert.equal(future.state, 'SCHEDULED');
  assert.equal(future.items.length, 0);
  await waitUntil(start + 1000);
  const position = await api('GET', `/tracking/orders/RENTAL_ORDER/${active.id}`, buyer);
  assert.equal(position.state, 'ACTIVE');
  assert.equal(position.items.length, 1);
  assert.equal(position.isLiveGps, false);
  await waitUntil(start + 3500);
  const moved = await api('GET', `/tracking/orders/RENTAL_ORDER/${active.id}`, buyer);
  assert.notDeepEqual(position.items[0].position, moved.items[0].position);
  await denied(`/rentals/${active.id}`, outsider, 403);
  const evidenceForm = new FormData();
  evidenceForm.append(
    'evidence',
    new Blob([fs.readFileSync(path.join(root, 'frontend/public/images/marketplace/truck-box-canter.jpg'))], {
      type: 'image/jpeg'
    }),
    'handover.jpg'
  );
  const evidence = await api('POST', `/rentals/${active.id}/evidence`, seller, evidenceForm);
  await denied(`/rentals/${active.id}/evidence/${evidence.id}/download`, outsider, 403);
  await denied(`/rentals/${active.id}/evidence/${evidence.id}/download`, null, 401);
  const before = await api('GET', '/wallet/me', buyer);
  await waitUntil(end + 1);
  const completed = await api('PATCH', `/rentals/${active.id}/complete`, seller, {
    completionNote: 'Layanan sintetis selesai; uji pengembalian deposit.'
  });
  assert.equal(completed.status, 'COMPLETED');
  const after = await api('GET', '/wallet/me', buyer);
  assert.equal(after.balance - before.balance, 50000);
  const ended = await api('GET', `/tracking/orders/RENTAL_ORDER/${active.id}`, buyer);
  assert.equal(ended.items.length, 0);
  const scanner = backendNode(
    config,
    `const scanner=require('./src/utils/upload-scanner');
    const sample=Buffer.from('WDVPIVAlQEFQWzRcUFpYNTQoUF4pN0NDKTd9JEVJQ0FSLVNUQU5EQVJELUFOVElWSVJVUy1URVNULUZJTEUhJEgrSCo=','base64');
    scanner.scan(sample).then(()=>{process.exitCode=1}).catch(e=>{if(e.statusCode!==400)process.exitCode=1;else console.log('EICAR_REJECTED')});`
  );
  assert(scanner.includes('EICAR_REJECTED'));
  const report = {
    publicMentorDataTouched: false,
    reversePackageHours: 3,
    reverseRent: 250000,
    reverseDeposit: 50000,
    reversePaid: 300000,
    chatRealtime: true,
    paidBookingNotificationRealtime: true,
    preciseTrackingDuringBookedIntervalOnly: true,
    simulatedPositionMoved: true,
    actualGps: false,
    privateEvidenceDeniedToOutsider: true,
    completedDepositReturned: 50000,
    antivirusEicarRejected: true,
    completedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(config.directory, 'lifecycle.json'), JSON.stringify(report, null, 2));
  return report;
}

module.exports = { lifecycle };
