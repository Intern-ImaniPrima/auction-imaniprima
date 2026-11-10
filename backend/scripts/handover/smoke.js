const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { root } = require('./config');
const { docker, service, sql } = require('./docker');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function poll(read, test, timeout = 45000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await read();
    if (test(value)) return value;
    await delay(500);
  }
  throw new Error('Rehearsal timed out waiting for a verified result');
}

async function waitUntil(timestamp) {
  const now = Date.now();
  if (!Number.isFinite(timestamp) || timestamp > now + 120000)
    throw new Error('Invalid rehearsal wait deadline');
  return poll(
    () => Promise.resolve(Date.now()),
    (time) => time >= timestamp,
    Math.max(5000, timestamp - now + 5000)
  );
}

function backendNode(config, source) {
  return docker(config, ['exec', '-i', service(config, 'backend').Id, 'node'], source);
}

function client(config, { gateCookie } = {}) {
  const origin = config.variables.FRONTEND_BASE_URL;
  return async (method, route, actor, body) => {
    const response = await fetch(origin + '/api/v1' + route, {
      method,
      headers: {
        ...(gateCookie ? { Cookie: gateCookie } : {}),
        ...(actor ? { Authorization: 'Bearer ' + actor.token } : {}),
        ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...(method === 'POST' ? { 'Idempotency-Key': crypto.randomUUID() } : {})
      },
      ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {})
    });
    const value = await response.json();
    if (!response.ok) throw new Error(`Rehearsal HTTP ${response.status} ${route}: ${value.message}`);
    return value.data;
  };
}

async function verifyEmail(config, api, email) {
  await api('POST', '/auth/email-verification/request', null, { email });
  const message = await poll(async () => {
    const result = JSON.parse(
      backendNode(
        config,
        "fetch('http://mailpit:8025/api/v1/messages').then(r=>r.json()).then(v=>console.log(JSON.stringify(v)))"
      )
    );
    return result.messages?.find((item) => item.To?.some((to) => to.Address === email));
  }, Boolean);
  const content = JSON.parse(
    backendNode(
      config,
      `fetch('http://mailpit:8025/api/v1/message/'+${JSON.stringify(message.ID)}).then(r=>r.json()).then(v=>console.log(JSON.stringify(v)))`
    )
  );
  const match = (content.Text || '').match(/[?&]token=([a-f0-9]+)/);
  if (!match) throw new Error('Verification email has no usable token');
  await api('POST', '/auth/email-verification/confirm', null, { token: match[1] });
}

async function smoke(config, options = {}) {
  const filename = path.join(config.directory, 'fixture.private.json');
  const api = client(config, options);
  let fixture;
  const save = () => fs.writeFileSync(filename, JSON.stringify(fixture, null, 2), { mode: 0o600 });
  if (fs.existsSync(filename)) fixture = JSON.parse(fs.readFileSync(filename, 'utf8'));
  else {
    assert.equal(
      sql(config, 'SELECT count(*) FROM users'),
      '0',
      'Fixture bootstrap requires an empty rehearsal'
    );
    fixture = { accounts: {}, entities: {} };
    const tag = crypto.randomBytes(4).toString('hex');
    for (const role of ['admin', 'seller', 'buyer'])
      fixture.accounts[role] = {
        email: `${role}-${tag}@example.test`,
        password: 'Qa9!' + crypto.randomBytes(16).toString('hex')
      };
    save();
  }
  const accounts = {};
  let verifiedEmailCount = 0;
  if (!fixture.accounts.outsider) {
    fixture.accounts.outsider = {
      email: `outsider-${crypto.randomBytes(4).toString('hex')}@example.test`,
      password: 'Qa9!' + crypto.randomBytes(16).toString('hex')
    };
    save();
  }
  for (const [role, credentials] of Object.entries(fixture.accounts)) {
    if (!credentials.registered) {
      await api('POST', '/auth/register', null, {
        email: credentials.email,
        password: credentials.password,
        name: 'Handover QA ' + role,
        role: ['seller', 'outsider'].includes(role) ? 'VENDOR' : 'BUYER'
      });
      credentials.registered = true;
      save();
    }
    if (!credentials.verified) {
      await verifyEmail(config, api, credentials.email);
      verifiedEmailCount++;
      credentials.verified = true;
      save();
    }
    if (role === 'admin') {
      assert.match(credentials.email, /^admin-[a-f0-9]{8}@example\.test$/);
      docker(config, [
        'exec',
        service(config, 'backend').Id,
        'node',
        'scripts/bootstrap-marketplace.js',
        '--apply',
        '--database-name',
        'marketplace',
        '--admin-email',
        credentials.email
      ]);
    }
    const result = await api('POST', '/auth/login', null, {
      email: credentials.email,
      password: credentials.password
    });
    accounts[role] = { ...credentials, token: result.tokens.accessToken, id: result.user.id };
  }
  const { admin, seller, buyer } = accounts;
  options.actors = accounts;
  await api('PATCH', '/marketplace-config', admin, {
    listingApprovalRequired: true,
    sellerKybRequired: false,
    buyerKycRequired: false,
    buyerKycThresholdAmount: null,
    paymentSimulationMode: 'WALLET'
  });
  async function step(name, create) {
    if (!fixture.entities[name]) {
      fixture.entities[name] = await create();
      save();
    }
    return fixture.entities[name];
  }
  const category = await step('category', () =>
    api('POST', '/categories', admin, {
      name: 'Transportasi Handover QA',
      trackingEnabled: true,
      slug: 'handover-' + crypto.randomBytes(5).toString('hex'),
      durationUnit: 'hour'
    })
  );
  await api('PATCH', `/categories/${category.id}`, admin, { trackingEnabled: true });
  const listing = await step('listing', () =>
    api('POST', '/assets', seller, {
      name: 'Truk Box CDD - Distribusi Terjadwal',
      categoryId: category.id,
      assetType: 'OTHER',
      description:
        'Armada box untuk pengiriman terjadwal. Dua unit setara; tarif per unit per jam. Listing sintetis khusus pengujian handover.',
      baseLocation: 'Pangkalan Tanjung Priok, Jakarta Utara',
      totalQuantity: 2,
      defaultPriceAmount: 100000,
      depositAmount: 50000,
      locationMode: 'MOVING',
      trackingMode: 'SIMULATED',
      mapPoint: { longitude: 106.85, latitude: -6.12 }
    })
  );
  const image = await step('image', async () => {
    const imagePath = path.join(root, 'frontend/public/images/marketplace/truck-box-canter.jpg');
    const form = new FormData();
    form.append('image', new Blob([fs.readFileSync(imagePath)], { type: 'image/jpeg' }), 'truck.jpg');
    return api('POST', `/assets/${listing.id}/media`, seller, form);
  });
  const units = [];
  for (let index = 0; index < 2; index++)
    units.push(
      await step('unit' + index, () =>
        api('POST', '/tracking/units', seller, {
          assetId: listing.id,
          label: 'CDD Handover ' + (index + 1),
          routeCoordinates: [
            [106.85, -6.12],
            [106.86, -6.13]
          ],
          durationSeconds: 300,
          catalogVisible: true
        })
      )
    );
  await step('approved', async () => {
    await api('PATCH', `/assets/${listing.id}/submit`, seller);
    return api('PATCH', `/assets/${listing.id}/review`, admin, {
      decision: 'APPROVE',
      reviewNote: 'Synthetic QA only.'
    });
  });
  const availability = await step('availability', () =>
    api('POST', `/assets/${listing.id}/availabilities`, seller, {
      startAt: new Date(Date.now() - 3600000).toISOString(),
      endAt: new Date(Date.now() + 14 * 86400000).toISOString(),
      status: 'AVAILABLE',
      priceAmount: 100000
    })
  );
  const rental = await step('rental', () => {
    const start = Date.now() + (options.directStartDays ?? 2) * 86400000;
    return api('POST', '/rentals', buyer, {
      availabilityId: availability.id,
      quantity: 2,
      startAt: new Date(start).toISOString(),
      endAt: new Date(start + 3 * 3600000).toISOString()
    });
  });
  assert.equal(rental.priceAmount, 600000);
  assert.equal(rental.depositAmount, 100000);
  await step('funding', () => api('POST', '/wallet/top-ups', buyer, { amount: 3000000, currency: 'IDR' }));
  const payment = await step('payment', () =>
    api('POST', '/payments', buyer, { targetType: 'RENTAL_ORDER', targetId: rental.id, method: 'WALLET' })
  );
  assert.equal(payment.amount, 700000);
  await api('PATCH', `/rentals/${rental.id}/acknowledge`, seller, {
    trackingUnitIds: units.map((unit) => unit.id)
  });
  const names = await api('GET', `/tracking/orders/RENTAL_ORDER/${rental.id}/assignments`, seller);
  assert.equal(names.items.length, 2);
  assert.equal(names.canChange, true);
  const inaccessible = await fetch(
    config.variables.FRONTEND_BASE_URL + `/api/v1/tracking/orders/RENTAL_ORDER/${rental.id}/assignments`,
    {
      headers: {
        Authorization: 'Bearer ' + buyer.token,
        ...(options.gateCookie ? { Cookie: options.gateCookie } : {})
      }
    }
  );
  assert.equal(inaccessible.status, 403);
  const conversation = await step('conversation', () => api('POST', '/chat', buyer, { memberId: seller.id }));
  await step('message', () =>
    api('POST', `/chat/${conversation.id}/messages`, buyer, {
      clientMessageId: crypto.randomUUID(),
      body: 'Mohon siapkan dua armada sesuai jadwal yang sudah dibayar.',
      listingId: listing.id
    })
  );
  const messages = await api('GET', `/chat/${conversation.id}/messages`, seller);
  assert(JSON.stringify(messages).includes('Mohon siapkan dua armada'));
  const receipt = await api('GET', `/payments/receipts/RENTAL_ORDER/${rental.id}`, buyer);
  assert.equal(receipt.payment.amount, 700000);
  fixture.image = image;
  save();
  const report = {
    project: config.project,
    productionProfile: false,
    actualSmtpVerification: verifiedEmailCount > 0,
    verifiedEmailCount,
    reusedVerifiedAccounts: verifiedEmailCount === 0,
    roles: 3,
    approval: true,
    scannedImageUpload: true,
    directHours: 3,
    directQuantity: 2,
    rent: 600000,
    deposit: 100000,
    paid: 700000,
    assignedUnits: 2,
    buyerAssignmentDenied: true,
    chatStoredAndReadableByCounterparty: true,
    completedAt: new Date().toISOString()
  };
  fs.writeFileSync(path.join(config.directory, 'smoke.json'), JSON.stringify(report, null, 2));
  return report;
}

module.exports = { backendNode, client, poll, waitUntil, smoke };
