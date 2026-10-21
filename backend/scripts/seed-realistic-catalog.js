const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { BATCH, DAY, areas, assertLocalTarget, buildCatalog } = require('./demo-catalog-data');

const demoEmails = [
  'admin1@imaniprima.local',
  'vendor1@imaniprima.local',
  'vendor2@imaniprima.local',
  'buyer1@imaniprima.local',
  'buyer2@imaniprima.local'
];

async function resolveAreas(regions) {
  const addresses = [];
  const normalized = (value) => value.trim().toLowerCase().replace(/\s/g, '');
  for (const area of areas) {
    const districts = await regions.listRegions('districts', area.city);
    const district = districts.find((item) => normalized(item.name) === normalized(area.district));
    if (!district) throw new Error(`District unavailable: ${area.label}`);
    const villages = await regions.listRegions('villages', district.code);
    const village = villages.find((item) => normalized(item.name) === normalized(area.village));
    if (!village) throw new Error(`Village unavailable: ${area.label}`);
    addresses.push(
      await regions.validateAddress({
        provinceCode: area.province,
        regencyCode: area.city,
        districtCode: district.code,
        villageCode: village.code,
        street: 'Kompleks Sewa Nusantara, Blok A No. 20 (alamat ilustrasi katalog demo)'
      })
    );
  }
  return addresses;
}

function valuesFor(category, group, item, area) {
  const values = {
    [group.typeLabel]: item.kind,
    [group.numberLabel]: item.capacity,
    [group.detailLabel]: item.detail,
    Location: area,
    'Service Area': area,
    'Lokasi layanan': area,
    Brand: 'Multi-merek sesuai spesifikasi',
    'Tracking Available': false
  };
  return category.attributes
    .filter((attribute) => attribute.isActive && values[attribute.label] !== undefined)
    .map((attribute) => ({ categoryAttributeId: attribute.id, value: values[attribute.label] }));
}

async function protectedSnapshot(prisma) {
  const snapshot = {
    rentals: await prisma.rentalOrder.findMany({
      orderBy: { id: 'asc' },
      select: {
        id: true,
        buyerId: true,
        vendorId: true,
        bookingStartAt: true,
        bookingEndAt: true,
        priceAmount: true,
        unitPriceAmount: true,
        billableUnits: true,
        durationUnit: true,
        specificationSnapshot: true
      }
    }),
    orders: await prisma.order.findMany({
      orderBy: { id: 'asc' },
      select: {
        id: true,
        buyerId: true,
        vendorId: true,
        amount: true,
        bookingStartAt: true,
        bookingEndAt: true,
        specificationSnapshot: true
      }
    }),
    payments: await prisma.payment.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, amount: true, currency: true, status: true, receiptSnapshot: true }
    }),
    wallets: await prisma.wallet.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, balance: true, currency: true }
    }),
    config: await prisma.marketplaceConfig.findMany({ orderBy: { id: 'asc' } })
  };
  return {
    digest: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
    counts: Object.fromEntries(Object.entries(snapshot).map(([key, rows]) => [key, rows.length]))
  };
}

async function run({ apply = false } = {}) {
  const env = require('../src/config/env');
  assertLocalTarget(env.databaseUrl, env.nodeEnv);
  const prisma = require('../src/config/prisma');
  const regions = require('../src/modules/regions/region.service');
  const categories = require('../src/modules/categories/category.service');
  const assets = require('../src/modules/assets/asset.service');
  const availabilities = require('../src/modules/availabilities/availability.service');
  const requests = require('../src/modules/service-requests/service-request.service');
  const auctions = require('../src/modules/auctions/auction.service');
  const audit = require('../src/modules/audit-logs/audit-log.service');
  const categorySchemas = require('../src/modules/categories/category.validation');
  const { createAssetSchema, reviewAssetSchema } = require('../src/modules/assets/asset.validation');
  const { createAvailabilitySchema } = require('../src/modules/availabilities/availability.validation');
  const {
    createServiceRequestSchema
  } = require('../src/modules/service-requests/service-request.validation');
  const { createAuctionSchema } = require('../src/modules/auctions/auction.validation');
  const resultDirectory = path.resolve(__dirname, '../test-results');
  fs.mkdirSync(resultDirectory, { recursive: true });
  const lockFile = path.join(resultDirectory, `${BATCH}.lock`);
  let lock;
  const report = {
    batch: BATCH,
    applied: apply,
    categories: [],
    listings: [],
    requests: [],
    created: { categories: 0, listings: 0, requests: 0, auctions: 0 },
    reused: { listings: 0, requests: 0 }
  };
  try {
    if (apply) lock = fs.openSync(lockFile, 'wx');
    const users = await prisma.user.findMany({
      where: { email: { in: demoEmails } },
      include: { roles: { include: { role: true } } }
    });
    const actors = demoEmails.map((email, index) => {
      const record = users.find((user) => user.email === email);
      const role = index === 0 ? 'ADMIN' : index < 3 ? 'VENDOR' : 'BUYER';
      if (
        !record ||
        record.status !== 'ACTIVE' ||
        record.verificationStatus !== 'VERIFIED' ||
        !record.roles.some((entry) => entry.role.name === role)
      )
        throw new Error(`Verified demo ${role} account required: ${email}`);
      return {
        user: {
          id: record.id,
          roles: [role],
          status: record.status,
          verificationStatus: record.verificationStatus
        },
        auth: { userId: record.id, roles: [role] },
        email
      };
    });
    const [admin, ...participants] = actors;
    const sellers = participants.slice(0, 2);
    const buyers = participants.slice(2);
    const now = new Date();
    const catalog = buildCatalog(now);
    const before = await protectedSnapshot(prisma);
    const addresses = await resolveAreas(regions);
    const types = await prisma.attributeType.findMany({ where: { isActive: true } });
    const typeId = (code) => {
      const type = types.find((item) => item.code === code);
      if (!type) throw new Error(`Required predefined attribute type is missing: ${code}`);
      return type.id;
    };
    const categoryMap = new Map();
    for (const group of catalog.groups) {
      let category = await prisma.category.findUnique({
        where: { slug: group.slug },
        include: { attributes: true }
      });
      if (!category && group.existing) throw new Error(`Existing category missing: ${group.slug}`);
      if (!category && apply) {
        const created = await categories.create(
          admin.auth,
          categorySchemas.createCategorySchema.parse({
            name: group.name,
            slug: group.slug,
            durationUnit: group.unit,
            description: `Penyewaan ${group.name.toLowerCase()} berdasarkan pilihan jadwal, spesifikasi dan tarif per ${group.unit === 'hour' ? 'jam' : 'hari'}.`
          })
        );
        category = await prisma.category.findUnique({
          where: { id: created.id },
          include: { attributes: true }
        });
        report.created.categories++;
      }
      if (category && (category.status !== 'ACTIVE' || category.durationUnit !== group.unit))
        throw new Error(`Category configuration differs; refusing to change it: ${group.slug}`);
      if (category && !group.existing) {
        const fields = [
          {
            label: group.typeLabel,
            attributeTypeId: typeId('SINGLE_SELECT_SPEC'),
            isRequired: true,
            isFilterable: true,
            options: { values: group.options }
          },
          {
            label: group.numberLabel,
            attributeTypeId: typeId('NUMERIC_SPEC'),
            isRequired: true,
            isFilterable: true,
            validation: { min: 1 }
          },
          {
            label: 'Lokasi layanan',
            attributeTypeId: typeId('LOCATION'),
            isRequired: true,
            isFilterable: true,
            options: { addressSource: 'PRIMARY_AREA' }
          },
          {
            label: group.detailLabel,
            attributeTypeId: typeId('TEXT_SPEC'),
            isRequired: false,
            isFilterable: false
          }
        ];
        for (const [index, field] of fields.entries()) {
          const existing = category.attributes.find((item) => item.label === field.label);
          if (
            existing &&
            (!existing.isActive ||
              existing.attributeTypeId !== field.attributeTypeId ||
              JSON.stringify(existing.options?.values || null) !==
                JSON.stringify(field.options?.values || null))
          )
            throw new Error(`Category attributes differ: ${group.slug}/${field.label}`);
          if (!existing && apply)
            await categories.createAttribute(
              category.id,
              admin.auth,
              categorySchemas.createCategoryAttributeSchema.parse({ ...field, sortOrder: index })
            );
        }
        category = await prisma.category.findUnique({
          where: { id: category.id },
          include: { attributes: true }
        });
      }
      categoryMap.set(group.slug, category);
      report.categories.push({
        name: group.name,
        slug: group.slug,
        id: category?.id || null,
        durationUnit: group.unit
      });
    }
    if (!apply) {
      return {
        ...report,
        planned: {
          listings: catalog.listings.length,
          requests: catalog.requests.length,
          newCategories: report.categories.filter((item) => !item.id).length
        },
        preview: catalog.listings.slice(0, 3).map((item) => ({ name: item.name, rate: item.rate }))
      };
    }
    const day = new Date(
      `${new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)}T09:00:00+07:00`
    );
    const availableFrom = new Date(+day + 2 * DAY);
    const availableUntil = new Date(+day + 120 * DAY);
    for (const item of catalog.listings) {
      const seller = sellers[item.index % 2];
      const category = categoryMap.get(item.group.slug);
      const address = addresses[item.areaIndex];
      const marker = { demoCatalogBatch: BATCH, demoCatalogKey: item.key };
      let asset = await prisma.asset.findFirst({
        where: {
          metadata: { path: ['demoCatalogKey'], equals: item.key },
          AND: { metadata: { path: ['demoCatalogBatch'], equals: BATCH } }
        }
      });
      const fresh = !asset;
      if (!asset) {
        asset = await assets.create(
          seller.auth,
          seller.user,
          createAssetSchema.parse({
            name: item.name,
            description: item.description,
            categoryId: category.id,
            assetType: 'OTHER',
            baseLocation: regions.addressLabel(address),
            address,
            defaultPriceAmount: item.rate,
            serviceArea: areas[item.areaIndex].label,
            capacityValue: item.capacity,
            capacityUnit:
              item.group.slug === 'equipment-rental'
                ? 'ton'
                : item.group.slug === 'logistics-transportation-services'
                  ? 'kg'
                  : item.group.slug === 'gudang-penyimpanan'
                    ? 'm2'
                    : 'orang',
            metadata: {
              ...marker,
              imageUrl: item.imageUrl,
              imageCaption: 'Foto ilustrasi katalog demo; spesifikasi mengikuti deskripsi.'
            },
            terms: [
              item.group.included,
              'Periksa kelengkapan dan kondisi pada serah terima; kembalikan pada akhir jadwal yang dipesan.',
              'Foto merupakan ilustrasi. Nama, alamat jalan dan harga adalah data contoh untuk QA, bukan penawaran perusahaan nyata.'
            ],
            attributeValues: valuesFor(category, item.group, item, regions.addressLabel(address))
          })
        );
        report.created.listings++;
        await audit.create({
          actorId: seller.auth.userId,
          actorRole: 'VENDOR',
          action: 'DEMO_CATALOG_LISTING_CREATED',
          entityType: 'Asset',
          entityId: asset.id,
          metadata: marker
        });
      } else {
        if (asset.ownerId !== seller.auth.userId || asset.categoryId !== category.id)
          throw new Error(`Owned seed identity differs: ${item.key}`);
        report.reused.listings++;
      }
      if (fresh || asset.status === 'DRAFT') {
        const slots = await prisma.assetAvailability.count({ where: { assetId: asset.id } });
        if (!slots) {
          await availabilities.create(
            asset.id,
            seller.auth,
            seller.user,
            createAvailabilitySchema.parse({
              startAt: availableFrom,
              endAt: availableUntil,
              priceAmount: item.rate,
              currency: 'IDR',
              ...(item.group.unit === 'hour'
                ? {
                    operatingHours: {
                      timeZone: 'Asia/Jakarta',
                      daysOfWeek:
                        item.group.slug === 'studio-ruang-kreatif'
                          ? [1, 2, 3, 4, 5, 6, 7]
                          : [1, 2, 3, 4, 5, 6],
                      opensAt: item.group.slug === 'studio-ruang-kreatif' ? '10:00' : '09:00',
                      closesAt: item.group.slug === 'studio-ruang-kreatif' ? '22:00' : '18:00'
                    }
                  }
                : {}),
              notes: `Ketersediaan katalog ${BATCH}; tarif per ${item.group.unit === 'hour' ? 'jam' : '24 jam'}, bukan total periode buka.`
            })
          );
          await availabilities.create(
            asset.id,
            seller.auth,
            seller.user,
            createAvailabilitySchema.parse({
              status: 'BLOCKED',
              startAt: new Date(+day + (76 + item.index) * DAY),
              endAt: new Date(+day + (77 + item.index) * DAY),
              notes: 'Jadwal pemeriksaan berkala; tidak tersedia untuk pemesanan.'
            })
          );
        }
        asset = await assets.submit(asset.id, seller.auth, seller.user);
      }
      if (asset.status === 'PENDING_APPROVAL')
        asset = await assets.review(
          asset.id,
          admin.auth,
          reviewAssetSchema.parse({
            decision: 'APPROVE',
            reviewNote:
              'Katalog contoh realistis untuk QA; spesifikasi, tarif dan ketersediaan telah diperiksa.'
          })
        );
      if (!['ACTIVE', 'INACTIVE', 'ARCHIVED'].includes(asset.status))
        throw new Error(`Unexpected listing state: ${item.key}`);
      report.listings.push({
        id: asset.id,
        name: asset.name,
        category: item.group.name,
        seller: seller.email,
        rate: item.rate,
        unit: item.group.unit,
        url: `http://127.0.0.1:4300/rentals/${asset.id}`
      });
    }
    for (const item of catalog.requests) {
      const buyer = buyers[item.index % 2];
      const category = categoryMap.get(item.group.slug);
      const address = addresses[item.areaIndex];
      const marker = { demoCatalogBatch: BATCH, demoCatalogKey: item.key };
      let request = await prisma.serviceRequest.findFirst({
        where: {
          metadata: { path: ['demoCatalogKey'], equals: item.key },
          AND: { metadata: { path: ['demoCatalogBatch'], equals: BATCH } }
        }
      });
      if (!request) {
        request = await requests.create(
          buyer.auth,
          buyer.user,
          createServiceRequestSchema.parse({
            title: item.title,
            description: item.description,
            requestType: 'OTHER',
            categoryId: category.id,
            startAt: item.startAt,
            endAt: item.endAt,
            maxBudget: item.budget,
            currency: 'IDR',
            status: 'OPEN',
            address,
            metadata: marker,
            requestedAttributeValues: valuesFor(category, item.group, item, regions.addressLabel(address))
          })
        );
        report.created.requests++;
        await audit.create({
          actorId: buyer.auth.userId,
          actorRole: 'BUYER',
          action: 'DEMO_CATALOG_REQUEST_CREATED',
          entityType: 'ServiceRequest',
          entityId: request.id,
          metadata: marker
        });
      } else {
        if (request.buyerId !== buyer.auth.userId || request.categoryId !== category.id)
          throw new Error(`Owned request differs: ${item.key}`);
        report.reused.requests++;
      }
      let auction = await prisma.auction.findFirst({
        where: { serviceRequestId: request.id },
        orderBy: { createdAt: 'desc' }
      });
      if (!auction && request.status === 'OPEN') {
        auction = await auctions.create(
          buyer.auth,
          buyer.user,
          createAuctionSchema.parse({
            serviceRequestId: request.id,
            auctionType: 'REVERSE',
            title: request.title,
            description: request.description,
            startAt: new Date(+now - 60000),
            endAt: new Date(+now + (3 + (item.index % 3)) * DAY),
            startingPrice: Number(request.maxBudget),
            currency: 'IDR',
            bidStepAmount: 10000
          })
        );
        report.created.auctions++;
      }
      if (auction?.status === 'DRAFT') auction = await auctions.publish(auction.id, buyer.auth, buyer.user);
      report.requests.push({
        id: request.id,
        auctionId: auction?.id || null,
        title: request.title,
        category: item.group.name,
        buyer: buyer.email,
        budget: Number(request.maxBudget),
        startAt: request.startAt,
        endAt: request.endAt,
        url: auction ? `http://127.0.0.1:4300/auctions/${auction.id}` : null
      });
    }
    const after = await protectedSnapshot(prisma);
    if (before.digest !== after.digest)
      throw new Error(
        'Protected contracts, payments, balances or marketplace configuration changed during the run; inspect before retrying'
      );
    report.protectedRecordsUnchanged = true;
    report.protectedCounts = before.counts;
    report.recordedAt = new Date().toISOString();
    const reportPath = path.join(resultDirectory, `${BATCH}.json`);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    return { ...report, reportPath };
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
  if (args.includes('--apply')) {
    process.stderr.write(
      'Catalogue-only demo retired by user request. Use replace-demo-marketplace.js after reviewing its dry-run.\n'
    );
    process.exitCode = 1;
  } else if (
    args.some((arg) => !['--apply', '--dry-run'].includes(arg)) ||
    (args.includes('--apply') && args.includes('--dry-run'))
  ) {
    process.stderr.write('Usage: node scripts/seed-realistic-catalog.js [--dry-run | --apply]\n');
    process.exitCode = 1;
  } else
    run({ apply: args.includes('--apply') })
      .then((result) => {
        process.stdout.write(
          JSON.stringify(
            {
              batch: result.batch,
              applied: result.applied,
              created: result.created,
              reused: result.reused,
              planned: result.planned,
              protectedRecordsUnchanged: result.protectedRecordsUnchanged,
              reportPath: result.reportPath
            },
            null,
            2
          ) + '\n'
        );
      })
      .catch((error) => {
        process.stderr.write(`${error.message}\n`);
        process.exitCode = 1;
      });
}

module.exports = { resolveAreas, run, valuesFor };
