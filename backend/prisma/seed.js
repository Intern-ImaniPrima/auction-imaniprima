const bcrypt = require('bcrypt');
const { PrismaClient, RoleName } = require('@prisma/client');
const {
  buildOrderSpecificationSnapshot,
  specificationListingInclude
} = require('../src/modules/orders/order-specification.service');
const objectStorage = require('../src/utils/storage/object-storage');

const prisma = new PrismaClient();

const PASSWORD = 'ImaniPrima@2026';

function createSeedVerificationPdf() {
  const stream = [
    'BT',
    '/F1 18 Tf',
    '72 760 Td',
    '(PT Buyer Demo 2) Tj',
    '0 -30 Td',
    '/F1 11 Tf',
    '(Dokumen legal contoh untuk verifikasi marketplace.) Tj',
    '0 -20 Td',
    '(Nomor dokumen: NIB-BUYER-0002) Tj',
    '0 -20 Td',
    '(Status: diajukan untuk pemeriksaan administrator.) Tj',
    'ET'
  ].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  const offsets = [0];
  let pdf = '%PDF-1.4\n';

  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  pdf += `startxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'ascii');
}

const IDS = {
  buyer1: '10000000-0000-4000-8000-000000000001',
  buyer2: '10000000-0000-4000-8000-000000000002',
  vendor1: '10000000-0000-4000-8000-000000000003',
  vendor2: '10000000-0000-4000-8000-000000000004',
  admin1: '10000000-0000-4000-8000-000000000005',
  admin2: '10000000-0000-4000-8000-000000000006',
  vendor1AssetCourier: '20000000-0000-4000-8000-000000000001',
  vendor1AssetWarehouse: '20000000-0000-4000-8000-000000000002',
  vendor2AssetCourier: '20000000-0000-4000-8000-000000000003',
  auctionAvailability: '30000000-0000-4000-8000-000000000001',
  rentalAvailability: '30000000-0000-4000-8000-000000000002',
  openAvailability: '30000000-0000-4000-8000-000000000003',
  openVendor1CourierAvailability: '30000000-0000-4000-8000-000000000005',
  openVendor1WarehouseAvailability: '30000000-0000-4000-8000-000000000006',
  reverseServiceRequest: '40000000-0000-4000-8000-000000000001',
  forwardAuction: '50000000-0000-4000-8000-000000000001',
  reverseAuction: '50000000-0000-4000-8000-000000000002',
  winningBid: '60000000-0000-4000-8000-000000000001',
  reverseBid: '60000000-0000-4000-8000-000000000002',
  auctionOrder: '70000000-0000-4000-8000-000000000001',
  rentalOrder: '70000000-0000-4000-8000-000000000002',
  buyer1Wallet: '80000000-0000-4000-8000-000000000001',
  buyer2Wallet: '80000000-0000-4000-8000-000000000002',
  buyer1TopUp: '90000000-0000-4000-8000-000000000001',
  buyer2TopUp: '90000000-0000-4000-8000-000000000002',
  auctionOrderCreatedTimeline: '90000000-0000-4000-8000-000000000101',
  rentalOrderCreatedTimeline: '90000000-0000-4000-8000-000000000102',
  buyer2Verification: 'a0000000-0000-4000-8000-000000000001',
  marketplaceConfig: 'b0000000-0000-4000-8000-000000000001',
  attributeNumericSpec: 'b0000000-0000-4000-8000-000000000101',
  attributeTextSpec: 'b0000000-0000-4000-8000-000000000102',
  attributeSingleSelect: 'b0000000-0000-4000-8000-000000000103',
  attributeDurationUnit: 'b0000000-0000-4000-8000-000000000104',
  attributeLocation: 'b0000000-0000-4000-8000-000000000105',
  attributeDimension: 'b0000000-0000-4000-8000-000000000106',
  venueCategory: 'c0000000-0000-4000-8000-000000000001',
  equipmentCategory: 'c0000000-0000-4000-8000-000000000002',
  courierCategory: 'c0000000-0000-4000-8000-000000000003',
  venueCapacityAttribute: 'd0000000-0000-4000-8000-000000000001',
  venueLocationAttribute: 'd0000000-0000-4000-8000-000000000002',
  venueFacilityAttribute: 'd0000000-0000-4000-8000-000000000003',
  equipmentLoadAttribute: 'd0000000-0000-4000-8000-000000000004',
  equipmentLocationAttribute: 'd0000000-0000-4000-8000-000000000005',
  equipmentConditionAttribute: 'd0000000-0000-4000-8000-000000000006',
  courierDailyCapacityAttribute: 'd0000000-0000-4000-8000-000000000007',
  courierServiceAreaAttribute: 'd0000000-0000-4000-8000-000000000008',
  courierHandlingLevelAttribute: 'd0000000-0000-4000-8000-000000000009'
};

const accounts = [
  {
    key: 'buyer1',
    id: IDS.buyer1,
    role: RoleName.BUYER,
    name: 'Buyer Demo 1',
    email: 'buyer1@imaniprima.local'
  },
  {
    key: 'buyer2',
    id: IDS.buyer2,
    role: RoleName.BUYER,
    name: 'Buyer Demo 2',
    email: 'buyer2@imaniprima.local'
  },
  {
    key: 'vendor1',
    id: IDS.vendor1,
    role: RoleName.VENDOR,
    name: 'Vendor Demo 1',
    email: 'vendor1@imaniprima.local'
  },
  {
    key: 'vendor2',
    id: IDS.vendor2,
    role: RoleName.VENDOR,
    name: 'Vendor Demo 2',
    email: 'vendor2@imaniprima.local'
  },
  {
    key: 'admin1',
    id: IDS.admin1,
    role: RoleName.ADMIN,
    name: 'Admin Demo 1',
    email: 'admin1@imaniprima.local'
  },
  {
    key: 'admin2',
    id: IDS.admin2,
    role: RoleName.ADMIN,
    name: 'Admin Demo 2',
    email: 'admin2@imaniprima.local'
  }
];

const seededUserIds = {};

function hoursFromNow(hours) {
  return new Date(Date.now() + hours * 60 * 60 * 1000);
}

function userId(key) {
  return seededUserIds[key] || IDS[key];
}

function categoryAttributesByLabel(category) {
  return Object.fromEntries((category?.attributes || []).map((attribute) => [attribute.label, attribute]));
}

async function upsertListingAttributeValues(assetId, category, values) {
  const attributesByLabel = categoryAttributesByLabel(category);

  for (const item of values) {
    const attribute = attributesByLabel[item.label];

    if (!attribute) {
      continue;
    }

    const data = {
      value: item.value,
      normalizedText: item.normalizedText ?? null,
      normalizedNumber: item.normalizedNumber ?? null,
      normalizedBoolean: item.normalizedBoolean ?? null
    };

    await prisma.listingAttributeValue.upsert({
      where: {
        assetId_categoryAttributeId: {
          assetId,
          categoryAttributeId: attribute.id
        }
      },
      update: data,
      create: {
        assetId,
        categoryAttributeId: attribute.id,
        ...data
      }
    });
  }
}

async function upsertRequestAttributeValues(serviceRequestId, category, values) {
  const attributesByLabel = categoryAttributesByLabel(category);

  for (const item of values) {
    const attribute = attributesByLabel[item.label];

    if (!attribute) {
      continue;
    }

    const data = {
      value: item.value,
      normalizedText: item.normalizedText ?? null,
      normalizedNumber: item.normalizedNumber ?? null,
      normalizedBoolean: item.normalizedBoolean ?? null
    };

    await prisma.jobRequestAttributeValue.upsert({
      where: {
        serviceRequestId_categoryAttributeId: {
          serviceRequestId,
          categoryAttributeId: attribute.id
        }
      },
      update: data,
      create: {
        serviceRequestId,
        categoryAttributeId: attribute.id,
        ...data
      }
    });
  }
}

async function seedRoles() {
  const roles = [RoleName.BUYER, RoleName.VENDOR, RoleName.ADMIN];

  for (const name of roles) {
    await prisma.role.upsert({
      where: { name },
      update: {},
      create: { name }
    });
  }

  return roles;
}

async function seedUsers() {
  const passwordHash = await bcrypt.hash(PASSWORD, 12);

  for (const account of accounts) {
    const role = await prisma.role.findUnique({
      where: { name: account.role }
    });

    const user = await prisma.user.upsert({
      where: { email: account.email },
      update: {
        name: account.name,
        passwordHash,
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      },
      create: {
        id: account.id,
        name: account.name,
        email: account.email,
        passwordHash,
        verificationStatus: 'VERIFIED',
        status: 'ACTIVE'
      }
    });

    await prisma.userRole.deleteMany({
      where: { userId: user.id }
    });

    await prisma.userRole.create({
      data: {
        userId: user.id,
        roleId: role.id
      }
    });

    seededUserIds[account.key] = user.id;
  }
}

async function seedMarketplaceConfiguration() {
  await prisma.marketplaceConfig.upsert({
    where: { id: IDS.marketplaceConfig },
    update: {
      listingApprovalRequired: true,
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: 5000000,
      marketplaceMode: 'MULTI_SELLER',
      defaultCurrency: 'IDR',
      paymentSimulationMode: 'WALLET'
    },
    create: {
      id: IDS.marketplaceConfig,
      listingApprovalRequired: true,
      sellerKybRequired: true,
      buyerKycRequired: false,
      buyerKycThresholdAmount: 5000000,
      marketplaceMode: 'MULTI_SELLER',
      defaultCurrency: 'IDR',
      paymentSimulationMode: 'WALLET'
    }
  });

  const attributeTypes = [
    {
      id: IDS.attributeNumericSpec,
      code: 'NUMERIC_SPEC',
      name: 'Numeric Spec',
      valueType: 'NUMBER',
      description: 'Numeric specification such as capacity, max load, or area size'
    },
    {
      id: IDS.attributeTextSpec,
      code: 'TEXT_SPEC',
      name: 'Text Spec',
      valueType: 'TEXT',
      description: 'Free text specification for category-specific details'
    },
    {
      id: IDS.attributeSingleSelect,
      code: 'SINGLE_SELECT_SPEC',
      name: 'Single Select Spec',
      valueType: 'SINGLE_SELECT',
      description: 'Single option selected from category-defined options'
    },
    {
      id: IDS.attributeDurationUnit,
      code: 'DURATION_UNIT',
      name: 'Duration Unit',
      valueType: 'TEXT',
      description: 'Duration unit used by listing pricing, such as hour, day, or night'
    },
    {
      id: IDS.attributeLocation,
      code: 'LOCATION',
      name: 'Location',
      valueType: 'LOCATION',
      description: 'Location or service area information'
    },
    {
      id: IDS.attributeDimension,
      code: 'DIMENSION',
      name: 'Dimension',
      valueType: 'DIMENSION',
      description: 'Dimension information such as size, length, width, or height'
    }
  ];

  const seededAttributeTypes = {};

  for (const attributeType of attributeTypes) {
    const savedAttributeType = await prisma.attributeType.upsert({
      where: { code: attributeType.code },
      update: {
        name: attributeType.name,
        valueType: attributeType.valueType,
        description: attributeType.description,
        isActive: true
      },
      create: {
        ...attributeType,
        isActive: true
      }
    });

    seededAttributeTypes[attributeType.code] = savedAttributeType;
  }

  const venueCategory = await prisma.category.upsert({
    where: { slug: 'venue-rental' },
    update: {
      name: 'Sewa Venue',
      description: 'Kategori konfigurabel untuk penyewaan venue atau ruangan',
      durationUnit: 'day',
      status: 'ACTIVE'
    },
    create: {
      id: IDS.venueCategory,
      name: 'Sewa Venue',
      slug: 'venue-rental',
      description: 'Kategori konfigurabel untuk penyewaan venue atau ruangan',
      durationUnit: 'day',
      status: 'ACTIVE'
    }
  });

  const equipmentCategory = await prisma.category.upsert({
    where: { slug: 'equipment-rental' },
    update: {
      name: 'Sewa Peralatan',
      description: 'Kategori konfigurabel untuk penyewaan peralatan',
      durationUnit: 'day',
      status: 'ACTIVE'
    },
    create: {
      id: IDS.equipmentCategory,
      name: 'Sewa Peralatan',
      slug: 'equipment-rental',
      description: 'Kategori konfigurabel untuk penyewaan peralatan',
      durationUnit: 'day',
      status: 'ACTIVE'
    }
  });

  const courierCategory = await prisma.category.upsert({
    where: { slug: 'courier-service' },
    update: {
      name: 'Layanan Kurir',
      description: 'Kategori konfigurabel untuk layanan kurir dan pengambilan dokumen',
      durationUnit: 'day',
      status: 'ACTIVE'
    },
    create: {
      id: IDS.courierCategory,
      name: 'Layanan Kurir',
      slug: 'courier-service',
      description: 'Kategori konfigurabel untuk layanan kurir dan pengambilan dokumen',
      durationUnit: 'day',
      status: 'ACTIVE'
    }
  });

  const categoryAttributes = [
    {
      id: IDS.venueCapacityAttribute,
      categoryId: venueCategory.id,
      attributeTypeId: seededAttributeTypes.NUMERIC_SPEC.id,
      label: 'Kapasitas Ruangan',
      isRequired: true,
      isFilterable: true,
      validation: { min: 1 },
      sortOrder: 0
    },
    {
      id: IDS.venueLocationAttribute,
      categoryId: venueCategory.id,
      attributeTypeId: seededAttributeTypes.LOCATION.id,
      label: 'Lokasi Venue',
      isRequired: true,
      isFilterable: true,
      sortOrder: 1
    },
    {
      id: IDS.venueFacilityAttribute,
      categoryId: venueCategory.id,
      attributeTypeId: seededAttributeTypes.TEXT_SPEC.id,
      label: 'Catatan Fasilitas',
      isRequired: false,
      isFilterable: false,
      sortOrder: 2
    },
    {
      id: IDS.equipmentLoadAttribute,
      categoryId: equipmentCategory.id,
      attributeTypeId: seededAttributeTypes.NUMERIC_SPEC.id,
      label: 'Beban Maksimum',
      isRequired: true,
      isFilterable: true,
      validation: { min: 0 },
      sortOrder: 0
    },
    {
      id: IDS.equipmentLocationAttribute,
      categoryId: equipmentCategory.id,
      attributeTypeId: seededAttributeTypes.LOCATION.id,
      label: 'Lokasi Peralatan',
      isRequired: true,
      isFilterable: true,
      sortOrder: 1
    },
    {
      id: IDS.equipmentConditionAttribute,
      categoryId: equipmentCategory.id,
      attributeTypeId: seededAttributeTypes.SINGLE_SELECT_SPEC.id,
      label: 'Kondisi Peralatan',
      isRequired: true,
      isFilterable: true,
      options: {
        values: ['NEW', 'GOOD', 'FAIR']
      },
      sortOrder: 2
    },
    {
      id: IDS.courierDailyCapacityAttribute,
      categoryId: courierCategory.id,
      attributeTypeId: seededAttributeTypes.NUMERIC_SPEC.id,
      label: 'Kapasitas Dokumen Harian',
      isRequired: true,
      isFilterable: true,
      validation: { min: 1 },
      sortOrder: 0
    },
    {
      id: IDS.courierServiceAreaAttribute,
      categoryId: courierCategory.id,
      attributeTypeId: seededAttributeTypes.LOCATION.id,
      label: 'Area Layanan',
      isRequired: true,
      isFilterable: true,
      sortOrder: 1
    },
    {
      id: IDS.courierHandlingLevelAttribute,
      categoryId: courierCategory.id,
      attributeTypeId: seededAttributeTypes.SINGLE_SELECT_SPEC.id,
      label: 'Tingkat Penanganan',
      isRequired: true,
      isFilterable: true,
      options: {
        values: ['STANDARD', 'SECURE', 'PRIORITY']
      },
      sortOrder: 2
    }
  ];

  for (const attribute of categoryAttributes) {
    await prisma.categoryAttribute.upsert({
      where: { id: attribute.id },
      update: {
        categoryId: attribute.categoryId,
        attributeTypeId: attribute.attributeTypeId,
        label: attribute.label,
        isRequired: attribute.isRequired,
        isFilterable: attribute.isFilterable,
        options: attribute.options || undefined,
        validation: attribute.validation || undefined,
        sortOrder: attribute.sortOrder,
        isActive: true
      },
      create: attribute
    });
  }
}

async function resetScenarioPaymentsAndWalletLedger() {
  await prisma.walletTransaction.deleteMany({
    where: {
      userId: {
        in: [userId('buyer1'), userId('buyer2')]
      }
    }
  });

  await prisma.payment.deleteMany({
    where: {
      OR: [{ orderId: IDS.auctionOrder }, { rentalOrderId: IDS.rentalOrder }]
    }
  });
}

async function seedAssetsAndAvailabilities() {
  const venueCategory = await prisma.category.findUnique({
    where: { slug: 'venue-rental' },
    include: {
      attributes: true
    }
  });
  const courierCategory = await prisma.category.findUnique({
    where: { slug: 'courier-service' },
    include: {
      attributes: true
    }
  });

  await prisma.asset.upsert({
    where: { id: IDS.vendor1AssetCourier },
    update: {
      ownerId: userId('vendor1'),
      categoryId: courierCategory?.id || null,
      name: 'Secure Document Courier Fleet',
      description: 'Kurir dokumen sensitif area Jabodetabek.',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Selatan',
      serviceArea: 'Jabodetabek',
      capacityValue: 40,
      capacityUnit: 'dokumen/hari',
      metadata: {
        imageUrl: '/images/marketplace/secure-document-courier.jpg'
      }
    },
    create: {
      id: IDS.vendor1AssetCourier,
      ownerId: userId('vendor1'),
      categoryId: courierCategory?.id || null,
      name: 'Secure Document Courier Fleet',
      description: 'Kurir dokumen sensitif area Jabodetabek.',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Selatan',
      serviceArea: 'Jabodetabek',
      capacityValue: 40,
      capacityUnit: 'dokumen/hari',
      metadata: {
        imageUrl: '/images/marketplace/secure-document-courier.jpg'
      }
    }
  });

  await prisma.asset.upsert({
    where: { id: IDS.vendor1AssetWarehouse },
    update: {
      ownerId: userId('vendor1'),
      categoryId: venueCategory?.id || null,
      name: 'Warehouse Transit Slot',
      description: 'Ruang transit dokumen dan paket kecil sebelum distribusi.',
      assetType: 'WAREHOUSE',
      status: 'ACTIVE',
      baseLocation: 'Tangerang',
      serviceArea: 'Banten dan Jakarta Barat',
      capacityValue: 120,
      capacityUnit: 'box',
      metadata: {
        imageUrl: '/images/marketplace/warehouse-transit.jpg'
      }
    },
    create: {
      id: IDS.vendor1AssetWarehouse,
      ownerId: userId('vendor1'),
      categoryId: venueCategory?.id || null,
      name: 'Warehouse Transit Slot',
      description: 'Ruang transit dokumen dan paket kecil sebelum distribusi.',
      assetType: 'WAREHOUSE',
      status: 'ACTIVE',
      baseLocation: 'Tangerang',
      serviceArea: 'Banten dan Jakarta Barat',
      capacityValue: 120,
      capacityUnit: 'box',
      metadata: {
        imageUrl: '/images/marketplace/warehouse-transit.jpg'
      }
    }
  });

  await prisma.asset.upsert({
    where: { id: IDS.vendor2AssetCourier },
    update: {
      ownerId: userId('vendor2'),
      categoryId: courierCategory?.id || null,
      name: 'Vendor 2 Priority Courier',
      description: 'Layanan kurir prioritas untuk reverse auction buyer.',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Pusat',
      serviceArea: 'DKI Jakarta',
      capacityValue: 25,
      capacityUnit: 'dokumen/hari',
      metadata: {
        imageUrl: '/images/marketplace/courier-service.jpg'
      }
    },
    create: {
      id: IDS.vendor2AssetCourier,
      ownerId: userId('vendor2'),
      categoryId: courierCategory?.id || null,
      name: 'Vendor 2 Priority Courier',
      description: 'Layanan kurir prioritas untuk reverse auction buyer.',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Pusat',
      serviceArea: 'DKI Jakarta',
      capacityValue: 25,
      capacityUnit: 'dokumen/hari',
      metadata: {
        imageUrl: '/images/marketplace/courier-service.jpg'
      }
    }
  });

  await prisma.assetAvailability.upsert({
    where: { id: IDS.auctionAvailability },
    update: {
      assetId: IDS.vendor1AssetWarehouse,
      status: 'RESERVED',
      startAt: hoursFromNow(-48),
      endAt: hoursFromNow(24),
      priceAmount: 950000,
      currency: 'IDR',
      notes: 'Reserved by closed forward auction order'
    },
    create: {
      id: IDS.auctionAvailability,
      assetId: IDS.vendor1AssetWarehouse,
      status: 'RESERVED',
      startAt: hoursFromNow(-48),
      endAt: hoursFromNow(24),
      priceAmount: 950000,
      currency: 'IDR',
      notes: 'Reserved by closed forward auction order'
    }
  });

  await prisma.assetAvailability.upsert({
    where: { id: IDS.rentalAvailability },
    update: {
      assetId: IDS.vendor1AssetCourier,
      status: 'RESERVED',
      startAt: hoursFromNow(24),
      endAt: hoursFromNow(32),
      priceAmount: 450000,
      currency: 'IDR',
      notes: 'Reserved by pending direct rental'
    },
    create: {
      id: IDS.rentalAvailability,
      assetId: IDS.vendor1AssetCourier,
      status: 'RESERVED',
      startAt: hoursFromNow(24),
      endAt: hoursFromNow(32),
      priceAmount: 450000,
      currency: 'IDR',
      notes: 'Reserved by pending direct rental'
    }
  });

  await prisma.assetAvailability.upsert({
    where: { id: IDS.openAvailability },
    update: {
      assetId: IDS.vendor2AssetCourier,
      status: 'AVAILABLE',
      startAt: hoursFromNow(70),
      endAt: hoursFromNow(100),
      priceAmount: 600000,
      currency: 'IDR',
      notes: 'Available slot for manual testing'
    },
    create: {
      id: IDS.openAvailability,
      assetId: IDS.vendor2AssetCourier,
      status: 'AVAILABLE',
      startAt: hoursFromNow(70),
      endAt: hoursFromNow(100),
      priceAmount: 600000,
      currency: 'IDR',
      notes: 'Available slot for manual testing'
    }
  });

  const additionalOpenAvailabilities = [
    {
      id: IDS.openVendor1CourierAvailability,
      assetId: IDS.vendor1AssetCourier,
      startAt: hoursFromNow(128),
      endAt: hoursFromNow(136),
      priceAmount: 480000,
      notes: 'Available secure document courier slot'
    },
    {
      id: IDS.openVendor1WarehouseAvailability,
      assetId: IDS.vendor1AssetWarehouse,
      startAt: hoursFromNow(144),
      endAt: hoursFromNow(152),
      priceAmount: 950000,
      notes: 'Available warehouse transit slot'
    }
  ];

  for (const availability of additionalOpenAvailabilities) {
    await prisma.assetAvailability.upsert({
      where: { id: availability.id },
      update: {
        assetId: availability.assetId,
        status: 'AVAILABLE',
        startAt: availability.startAt,
        endAt: availability.endAt,
        priceAmount: availability.priceAmount,
        currency: 'IDR',
        notes: availability.notes
      },
      create: {
        ...availability,
        status: 'AVAILABLE',
        currency: 'IDR'
      }
    });
  }

  if (venueCategory) {
    const attributesByLabel = Object.fromEntries(
      venueCategory.attributes.map((attribute) => [attribute.label, attribute])
    );
    const listingValues = [
      {
        attribute: attributesByLabel['Kapasitas Ruangan'],
        value: 120,
        normalizedNumber: 120
      },
      {
        attribute: attributesByLabel['Lokasi Venue'],
        value: 'Tangerang',
        normalizedText: 'Tangerang'
      },
      {
        attribute: attributesByLabel['Catatan Fasilitas'],
        value: 'Ruang transit dokumen dan paket kecil sebelum distribusi',
        normalizedText: 'Ruang transit dokumen dan paket kecil sebelum distribusi'
      }
    ].filter((item) => item.attribute);

    for (const item of listingValues) {
      await prisma.listingAttributeValue.upsert({
        where: {
          assetId_categoryAttributeId: {
            assetId: IDS.vendor1AssetWarehouse,
            categoryAttributeId: item.attribute.id
          }
        },
        update: {
          value: item.value,
          normalizedText: item.normalizedText || null,
          normalizedNumber: item.normalizedNumber || null,
          normalizedBoolean: null
        },
        create: {
          assetId: IDS.vendor1AssetWarehouse,
          categoryAttributeId: item.attribute.id,
          value: item.value,
          normalizedText: item.normalizedText || null,
          normalizedNumber: item.normalizedNumber || null,
          normalizedBoolean: null
        }
      });
    }
  }

  if (courierCategory) {
    const attributesByLabel = Object.fromEntries(
      courierCategory.attributes.map((attribute) => [attribute.label, attribute])
    );
    const courierListingValues = [
      {
        assetId: IDS.vendor1AssetCourier,
        attribute: attributesByLabel['Kapasitas Dokumen Harian'],
        value: 40,
        normalizedNumber: 40
      },
      {
        assetId: IDS.vendor1AssetCourier,
        attribute: attributesByLabel['Area Layanan'],
        value: 'Jabodetabek',
        normalizedText: 'Jabodetabek'
      },
      {
        assetId: IDS.vendor1AssetCourier,
        attribute: attributesByLabel['Tingkat Penanganan'],
        value: 'SECURE',
        normalizedText: 'SECURE'
      },
      {
        assetId: IDS.vendor2AssetCourier,
        attribute: attributesByLabel['Kapasitas Dokumen Harian'],
        value: 25,
        normalizedNumber: 25
      },
      {
        assetId: IDS.vendor2AssetCourier,
        attribute: attributesByLabel['Area Layanan'],
        value: 'DKI Jakarta',
        normalizedText: 'DKI Jakarta'
      },
      {
        assetId: IDS.vendor2AssetCourier,
        attribute: attributesByLabel['Tingkat Penanganan'],
        value: 'PRIORITY',
        normalizedText: 'PRIORITY'
      }
    ].filter((item) => item.attribute);

    for (const item of courierListingValues) {
      await prisma.listingAttributeValue.upsert({
        where: {
          assetId_categoryAttributeId: {
            assetId: item.assetId,
            categoryAttributeId: item.attribute.id
          }
        },
        update: {
          value: item.value,
          normalizedText: item.normalizedText || null,
          normalizedNumber: item.normalizedNumber || null,
          normalizedBoolean: null
        },
        create: {
          assetId: item.assetId,
          categoryAttributeId: item.attribute.id,
          value: item.value,
          normalizedText: item.normalizedText || null,
          normalizedNumber: item.normalizedNumber || null,
          normalizedBoolean: null
        }
      });
    }
  }
}

async function seedVerificationRequests() {
  const verificationDocument = createSeedVerificationPdf();
  const storedVerificationDocument = await objectStorage.putObject(
    'verifications/seed-buyer2-company-document.pdf',
    verificationDocument,
    {
      contentType: 'application/pdf',
      cacheControl: 'private, no-store'
    }
  );
  const verificationData = {
    userId: userId('buyer2'),
    status: 'PENDING',
    documentType: 'COMPANY_LEGAL_DOCUMENT',
    documentNumber: 'NIB-BUYER-0002',
    documentUrl: storedVerificationDocument.storageUrl,
    documentOriginalName: 'buyer2-company-document.pdf',
    documentMimeType: 'application/pdf',
    documentSizeBytes: verificationDocument.length,
    companyName: 'PT Buyer Demo 2',
    submittedNote: 'Dokumen legal perusahaan untuk pemeriksaan akun buyer perusahaan.',
    reviewNote: null,
    reviewerId: null,
    reviewedAt: null
  };

  await prisma.user.update({
    where: { id: userId('buyer2') },
    data: {
      verificationStatus: 'PENDING'
    }
  });

  await prisma.verificationRequest.upsert({
    where: { id: IDS.buyer2Verification },
    update: verificationData,
    create: {
      id: IDS.buyer2Verification,
      ...verificationData
    }
  });
}

async function seedOrdersAndAuctions() {
  await prisma.auction.upsert({
    where: { id: IDS.forwardAuction },
    update: {
      creatorId: userId('vendor1'),
      assetId: IDS.vendor1AssetWarehouse,
      availabilityId: IDS.auctionAvailability,
      serviceRequestId: null,
      title: 'Transit Dokumen Legal Korporat',
      description: 'Closed forward auction dengan pending payment order.',
      auctionType: 'FORWARD',
      status: 'CLOSED',
      startAt: hoursFromNow(-24),
      endAt: hoursFromNow(-2),
      startingPrice: 850000,
      reservePrice: null,
      bidStepAmount: 50000,
      currency: 'IDR',
      publishedAt: hoursFromNow(-25),
      closedAt: hoursFromNow(-1)
    },
    create: {
      id: IDS.forwardAuction,
      creatorId: userId('vendor1'),
      assetId: IDS.vendor1AssetWarehouse,
      availabilityId: IDS.auctionAvailability,
      serviceRequestId: null,
      title: 'Transit Dokumen Legal Korporat',
      description: 'Closed forward auction dengan pending payment order.',
      auctionType: 'FORWARD',
      status: 'CLOSED',
      startAt: hoursFromNow(-24),
      endAt: hoursFromNow(-2),
      startingPrice: 850000,
      reservePrice: null,
      bidStepAmount: 50000,
      currency: 'IDR',
      publishedAt: hoursFromNow(-25),
      closedAt: hoursFromNow(-1)
    }
  });

  await prisma.bid.upsert({
    where: { id: IDS.winningBid },
    update: {
      auctionId: IDS.forwardAuction,
      bidderId: userId('buyer1'),
      amount: 950000,
      currency: 'IDR',
      status: 'WINNING',
      notes: 'Winning bid seeded for payment testing'
    },
    create: {
      id: IDS.winningBid,
      auctionId: IDS.forwardAuction,
      bidderId: userId('buyer1'),
      amount: 950000,
      currency: 'IDR',
      status: 'WINNING',
      notes: 'Winning bid seeded for payment testing'
    }
  });

  const auctionOrderPaymentExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const [auctionOrderListing, auctionOrderAvailability] = await Promise.all([
    prisma.asset.findUnique({
      where: { id: IDS.vendor1AssetWarehouse },
      include: specificationListingInclude
    }),
    prisma.assetAvailability.findUnique({
      where: { id: IDS.auctionAvailability }
    })
  ]);
  const auctionOrderSpecificationSnapshot = buildOrderSpecificationSnapshot({
    listing: auctionOrderListing,
    availability: auctionOrderAvailability
  });

  if (!auctionOrderAvailability) {
    throw new Error('Auction order availability was not created before order seeding');
  }

  await prisma.order.upsert({
    where: { id: IDS.auctionOrder },
    update: {
      orderType: 'FORWARD_AUCTION',
      auctionId: IDS.forwardAuction,
      winningBidId: IDS.winningBid,
      buyerId: userId('buyer1'),
      vendorId: userId('vendor1'),
      assetId: IDS.vendor1AssetWarehouse,
      availabilityId: IDS.auctionAvailability,
      serviceRequestId: null,
      amount: 950000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      notes: 'Seeded pending auction order for wallet payment testing',
      paymentExpiresAt: auctionOrderPaymentExpiresAt,
      confirmedAt: null,
      cancelledAt: null,
      completedAt: null
    },
    create: {
      id: IDS.auctionOrder,
      orderType: 'FORWARD_AUCTION',
      auctionId: IDS.forwardAuction,
      winningBidId: IDS.winningBid,
      buyerId: userId('buyer1'),
      vendorId: userId('vendor1'),
      assetId: IDS.vendor1AssetWarehouse,
      availabilityId: IDS.auctionAvailability,
      serviceRequestId: null,
      amount: 950000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      notes: 'Seeded pending auction order for wallet payment testing',
      specificationSnapshot: auctionOrderSpecificationSnapshot,
      bookingStartAt: auctionOrderAvailability.startAt,
      bookingEndAt: auctionOrderAvailability.endAt,
      unitPriceAmount: 950000,
      durationUnit: 'auction',
      billableUnits: 1,
      paymentExpiresAt: auctionOrderPaymentExpiresAt
    }
  });

  const rentalPaymentExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
  const [rentalOrderListing, rentalOrderAvailability] = await Promise.all([
    prisma.asset.findUnique({
      where: { id: IDS.vendor1AssetCourier },
      include: specificationListingInclude
    }),
    prisma.assetAvailability.findUnique({
      where: { id: IDS.rentalAvailability }
    })
  ]);
  const rentalOrderSpecificationSnapshot = buildOrderSpecificationSnapshot({
    listing: rentalOrderListing,
    availability: rentalOrderAvailability
  });

  if (!rentalOrderAvailability) {
    throw new Error('Rental availability was not created before rental order seeding');
  }

  await prisma.rentalOrder.upsert({
    where: { id: IDS.rentalOrder },
    update: {
      buyerId: userId('buyer1'),
      vendorId: userId('vendor1'),
      assetId: IDS.vendor1AssetCourier,
      availabilityId: IDS.rentalAvailability,
      priceAmount: 450000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      notes: 'Seeded pending direct rental for wallet payment testing',
      paymentExpiresAt: rentalPaymentExpiresAt,
      confirmedAt: null,
      cancelledAt: null,
      completedAt: null
    },
    create: {
      id: IDS.rentalOrder,
      buyerId: userId('buyer1'),
      vendorId: userId('vendor1'),
      assetId: IDS.vendor1AssetCourier,
      availabilityId: IDS.rentalAvailability,
      priceAmount: 450000,
      currency: 'IDR',
      status: 'PENDING_PAYMENT',
      notes: 'Seeded pending direct rental for wallet payment testing',
      specificationSnapshot: rentalOrderSpecificationSnapshot,
      bookingStartAt: rentalOrderAvailability.startAt,
      bookingEndAt: rentalOrderAvailability.endAt,
      unitPriceAmount: 450000,
      durationUnit: 'booking',
      billableUnits: 1,
      paymentExpiresAt: rentalPaymentExpiresAt
    }
  });
}

async function seedOrderTimelineEvents() {
  await prisma.orderTimelineEvent.deleteMany({
    where: {
      OR: [{ orderId: IDS.auctionOrder }, { rentalOrderId: IDS.rentalOrder }]
    }
  });

  await prisma.orderTimelineEvent.create({
    data: {
      id: IDS.auctionOrderCreatedTimeline,
      targetType: 'AUCTION_ORDER',
      orderId: IDS.auctionOrder,
      eventType: 'CREATED',
      fromStatus: null,
      toStatus: 'PENDING_PAYMENT',
      title: 'Auction order dibuat',
      message: 'Auction order dibuat dari closed forward auction dan menunggu pembayaran.',
      metadata: {
        auctionId: IDS.forwardAuction,
        winningBidId: IDS.winningBid
      }
    }
  });

  await prisma.orderTimelineEvent.create({
    data: {
      id: IDS.rentalOrderCreatedTimeline,
      targetType: 'RENTAL_ORDER',
      rentalOrderId: IDS.rentalOrder,
      eventType: 'CREATED',
      fromStatus: null,
      toStatus: 'PENDING_PAYMENT',
      title: 'Rental order dibuat',
      message: 'Rental order dibuat dari direct rental dan menunggu pembayaran.',
      metadata: {
        availabilityId: IDS.rentalAvailability,
        assetId: IDS.vendor1AssetCourier
      }
    }
  });
}

async function seedReverseAuctionScenario() {
  const courierCategory = await prisma.category.findUnique({
    where: { slug: 'courier-service' },
    include: {
      attributes: true
    }
  });

  await prisma.serviceRequest.upsert({
    where: { id: IDS.reverseServiceRequest },
    update: {
      buyerId: userId('buyer2'),
      categoryId: courierCategory?.id || null,
      requestType: 'COURIER_SERVICE',
      title: 'Pickup Dokumen Harian - Reverse Auction',
      description: 'Buyer mencari vendor untuk pickup dokumen harian.',
      originLocation: 'Jakarta Selatan',
      destinationLocation: 'Jakarta Pusat',
      startAt: hoursFromNow(72),
      endAt: hoursFromNow(96),
      maxBudget: 500000,
      currency: 'IDR',
      status: 'ON_AUCTION',
      openedAt: hoursFromNow(-2),
      cancelledAt: null,
      closedAt: null
    },
    create: {
      id: IDS.reverseServiceRequest,
      buyerId: userId('buyer2'),
      categoryId: courierCategory?.id || null,
      requestType: 'COURIER_SERVICE',
      title: 'Pickup Dokumen Harian - Reverse Auction',
      description: 'Buyer mencari vendor untuk pickup dokumen harian.',
      originLocation: 'Jakarta Selatan',
      destinationLocation: 'Jakarta Pusat',
      startAt: hoursFromNow(72),
      endAt: hoursFromNow(96),
      maxBudget: 500000,
      currency: 'IDR',
      status: 'ON_AUCTION',
      openedAt: hoursFromNow(-2)
    }
  });

  await prisma.jobRequestAttributeValue.deleteMany({
    where: {
      serviceRequestId: IDS.reverseServiceRequest
    }
  });

  if (courierCategory) {
    const attributesByLabel = Object.fromEntries(
      courierCategory.attributes.map((attribute) => [attribute.label, attribute])
    );
    const requestedValues = [
      {
        attribute: attributesByLabel['Kapasitas Dokumen Harian'],
        value: 20,
        normalizedNumber: 20
      },
      {
        attribute: attributesByLabel['Area Layanan'],
        value: 'DKI Jakarta',
        normalizedText: 'DKI Jakarta'
      },
      {
        attribute: attributesByLabel['Tingkat Penanganan'],
        value: 'PRIORITY',
        normalizedText: 'PRIORITY'
      }
    ].filter((item) => item.attribute);

    for (const item of requestedValues) {
      await prisma.jobRequestAttributeValue.upsert({
        where: {
          serviceRequestId_categoryAttributeId: {
            serviceRequestId: IDS.reverseServiceRequest,
            categoryAttributeId: item.attribute.id
          }
        },
        update: {
          value: item.value,
          normalizedText: item.normalizedText || null,
          normalizedNumber: item.normalizedNumber || null,
          normalizedBoolean: null
        },
        create: {
          serviceRequestId: IDS.reverseServiceRequest,
          categoryAttributeId: item.attribute.id,
          value: item.value,
          normalizedText: item.normalizedText || null,
          normalizedNumber: item.normalizedNumber || null,
          normalizedBoolean: null
        }
      });
    }
  }

  await prisma.auction.upsert({
    where: { id: IDS.reverseAuction },
    update: {
      creatorId: userId('buyer2'),
      assetId: null,
      availabilityId: null,
      serviceRequestId: IDS.reverseServiceRequest,
      title: 'Reverse Auction Pickup Dokumen Harian',
      description: 'Reverse auction terbuka dengan satu vendor bid aktif.',
      auctionType: 'REVERSE',
      status: 'OPEN',
      startAt: hoursFromNow(-1),
      endAt: hoursFromNow(48),
      startingPrice: 500000,
      reservePrice: null,
      bidStepAmount: 10000,
      currency: 'IDR',
      publishedAt: hoursFromNow(-1),
      closedAt: null,
      cancelledAt: null
    },
    create: {
      id: IDS.reverseAuction,
      creatorId: userId('buyer2'),
      assetId: null,
      availabilityId: null,
      serviceRequestId: IDS.reverseServiceRequest,
      title: 'Reverse Auction Pickup Dokumen Harian',
      description: 'Reverse auction terbuka dengan satu vendor bid aktif.',
      auctionType: 'REVERSE',
      status: 'OPEN',
      startAt: hoursFromNow(-1),
      endAt: hoursFromNow(48),
      startingPrice: 500000,
      reservePrice: null,
      bidStepAmount: 10000,
      currency: 'IDR',
      publishedAt: hoursFromNow(-1)
    }
  });

  await prisma.bid.upsert({
    where: { id: IDS.reverseBid },
    update: {
      auctionId: IDS.reverseAuction,
      bidderId: userId('vendor2'),
      assetId: IDS.vendor2AssetCourier,
      amount: 430000,
      currency: 'IDR',
      status: 'ACTIVE',
      notes: 'Seeded reverse auction bid'
    },
    create: {
      id: IDS.reverseBid,
      auctionId: IDS.reverseAuction,
      bidderId: userId('vendor2'),
      assetId: IDS.vendor2AssetCourier,
      amount: 430000,
      currency: 'IDR',
      status: 'ACTIVE',
      notes: 'Seeded reverse auction bid'
    }
  });
}

async function seedShowcaseMarketplaceData() {
  const categories = await prisma.category.findMany({
    where: {
      slug: {
        in: ['venue-rental', 'equipment-rental', 'courier-service']
      }
    },
    include: {
      attributes: true
    }
  });
  const categoriesBySlug = Object.fromEntries(categories.map((category) => [category.slug, category]));
  const requiredCategorySlugs = ['venue-rental', 'equipment-rental', 'courier-service'];

  for (const slug of requiredCategorySlugs) {
    if (!categoriesBySlug[slug]) {
      throw new Error(`Showcase seed requires category: ${slug}`);
    }
  }

  const listings = [
    {
      id: '21000000-0000-4000-8000-000000000001',
      ownerKey: 'vendor1',
      categorySlug: 'venue-rental',
      name: 'Ruang Meeting Cendana - 12 Orang',
      description:
        'Ruang meeting privat dengan layar presentasi, konferensi video, Wi-Fi, dan dukungan resepsionis.',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Cilandak, Jakarta Selatan',
      serviceArea: 'Jakarta Selatan',
      capacityValue: 12,
      capacityUnit: 'orang',
      imageUrl: '/images/marketplace/venue-meeting-room.jpg',
      priceAmount: 650000,
      slotStartHours: 168,
      slotDurationHours: 4,
      attributes: [
        { label: 'Kapasitas Ruangan', value: 12, normalizedNumber: 12 },
        {
          label: 'Lokasi Venue',
          value: 'Cilandak, Jakarta Selatan',
          normalizedText: 'Cilandak, Jakarta Selatan'
        },
        {
          label: 'Catatan Fasilitas',
          value: 'Layar 65 inci, video conference, Wi-Fi 200 Mbps, resepsionis',
          normalizedText: 'Layar 65 inci, video conference, Wi-Fi 200 Mbps, resepsionis'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000002',
      ownerKey: 'vendor2',
      categorySlug: 'venue-rental',
      name: 'Auditorium Arunika - 80 Orang',
      description:
        'Auditorium untuk town hall dan pelatihan dengan panggung, sistem audio, serta area registrasi.',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Kuningan, Jakarta Selatan',
      serviceArea: 'DKI Jakarta',
      capacityValue: 80,
      capacityUnit: 'orang',
      imageUrl: '/images/marketplace/venue-auditorium.jpg',
      priceAmount: 2750000,
      slotStartHours: 168,
      slotDurationHours: 8,
      attributes: [
        { label: 'Kapasitas Ruangan', value: 80, normalizedNumber: 80 },
        {
          label: 'Lokasi Venue',
          value: 'Kuningan, Jakarta Selatan',
          normalizedText: 'Kuningan, Jakarta Selatan'
        },
        {
          label: 'Catatan Fasilitas',
          value: 'Panggung, sound system, dua proyektor, ruang tunggu pembicara',
          normalizedText: 'Panggung, sound system, dua proyektor, ruang tunggu pembicara'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000003',
      ownerKey: 'vendor1',
      categorySlug: 'venue-rental',
      name: 'Studio Workshop Harmoni - 30 Orang',
      description:
        'Ruang fleksibel untuk workshop, kelas, dan diskusi kelompok dengan susunan meja yang dapat diubah.',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Menteng, Jakarta Pusat',
      serviceArea: 'DKI Jakarta',
      capacityValue: 30,
      capacityUnit: 'orang',
      imageUrl: '/images/marketplace/venue-workshop.jpg',
      priceAmount: 1200000,
      slotStartHours: 168,
      slotDurationHours: 6,
      attributes: [
        { label: 'Kapasitas Ruangan', value: 30, normalizedNumber: 30 },
        {
          label: 'Lokasi Venue',
          value: 'Menteng, Jakarta Pusat',
          normalizedText: 'Menteng, Jakarta Pusat'
        },
        {
          label: 'Catatan Fasilitas',
          value: 'Meja modular, whiteboard, projector, pantry, dan Wi-Fi',
          normalizedText: 'Meja modular, whiteboard, projector, pantry, dan Wi-Fi'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000004',
      ownerKey: 'vendor2',
      categorySlug: 'equipment-rental',
      name: 'Paket Sound System 5.000W',
      description:
        'Paket audio untuk acara perusahaan termasuk mixer digital, speaker utama, monitor, dan operator.',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Kemayoran, Jakarta Pusat',
      serviceArea: 'Jabodetabek',
      capacityValue: 5000,
      capacityUnit: 'watt',
      imageUrl: '/images/marketplace/equipment-sound-system.jpg',
      priceAmount: 2750000,
      slotStartHours: 192,
      slotDurationHours: 8,
      attributes: [
        { label: 'Beban Maksimum', value: 5000, normalizedNumber: 5000 },
        {
          label: 'Lokasi Peralatan',
          value: 'Kemayoran, Jakarta Pusat',
          normalizedText: 'Kemayoran, Jakarta Pusat'
        },
        {
          label: 'Kondisi Peralatan',
          value: 'Sangat baik - termasuk teknisi',
          normalizedText: 'Sangat baik - termasuk teknisi'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000005',
      ownerKey: 'vendor1',
      categorySlug: 'equipment-rental',
      name: 'Proyektor Laser 7.000 Lumens',
      description:
        'Proyektor laser WUXGA untuk ballroom dan ruang besar, termasuk layar, kabel, dan instalasi.',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Tebet, Jakarta Selatan',
      serviceArea: 'DKI Jakarta dan Tangerang',
      capacityValue: 7000,
      capacityUnit: 'lumens',
      imageUrl: '/images/marketplace/equipment-projector.jpg',
      priceAmount: 1100000,
      slotStartHours: 192,
      slotDurationHours: 8,
      attributes: [
        { label: 'Beban Maksimum', value: 18, normalizedNumber: 18 },
        {
          label: 'Lokasi Peralatan',
          value: 'Tebet, Jakarta Selatan',
          normalizedText: 'Tebet, Jakarta Selatan'
        },
        {
          label: 'Kondisi Peralatan',
          value: 'Terawat - pemeriksaan sebelum pengiriman',
          normalizedText: 'Terawat - pemeriksaan sebelum pengiriman'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000006',
      ownerKey: 'vendor2',
      categorySlug: 'equipment-rental',
      name: 'Paket Hybrid Meeting Profesional',
      description:
        'Kamera PTZ, conference speaker, capture card, dan operator untuk rapat hybrid hingga 100 peserta.',
      assetType: 'OTHER',
      status: 'ACTIVE',
      baseLocation: 'Kelapa Gading, Jakarta Utara',
      serviceArea: 'Jabodetabek',
      capacityValue: 100,
      capacityUnit: 'peserta',
      imageUrl: '/images/marketplace/equipment-hybrid-meeting.jpg',
      priceAmount: 1850000,
      slotStartHours: 192,
      slotDurationHours: 8,
      attributes: [
        { label: 'Beban Maksimum', value: 35, normalizedNumber: 35 },
        {
          label: 'Lokasi Peralatan',
          value: 'Kelapa Gading, Jakarta Utara',
          normalizedText: 'Kelapa Gading, Jakarta Utara'
        },
        {
          label: 'Kondisi Peralatan',
          value: 'Sangat baik - unit cadangan tersedia',
          normalizedText: 'Sangat baik - unit cadangan tersedia'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000007',
      ownerKey: 'vendor1',
      categorySlug: 'courier-service',
      name: 'Armada Kurir Same Day Jakarta',
      description:
        'Pengiriman dokumen dan paket bisnis pada hari yang sama dengan pelacakan status dan bukti serah terima.',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Pancoran, Jakarta Selatan',
      serviceArea: 'DKI Jakarta',
      capacityValue: 60,
      capacityUnit: 'dokumen/hari',
      imageUrl: '/images/marketplace/courier-service.jpg',
      priceAmount: 520000,
      slotStartHours: 216,
      slotDurationHours: 8,
      attributes: [
        { label: 'Kapasitas Dokumen Harian', value: 60, normalizedNumber: 60 },
        {
          label: 'Area Layanan',
          value: 'DKI Jakarta',
          normalizedText: 'DKI Jakarta'
        },
        {
          label: 'Tingkat Penanganan',
          value: 'SAME_DAY',
          normalizedText: 'SAME_DAY'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000008',
      ownerKey: 'vendor2',
      categorySlug: 'courier-service',
      name: 'Layanan Antar Arsip Terjadwal',
      description:
        'Pickup berkala untuk arsip perusahaan dengan manifest digital, segel keamanan, dan penerima terverifikasi.',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Cakung, Jakarta Timur',
      serviceArea: 'Jabodetabek',
      capacityValue: 100,
      capacityUnit: 'box/hari',
      imageUrl: '/images/marketplace/secure-document-courier.jpg',
      priceAmount: 680000,
      slotStartHours: 216,
      slotDurationHours: 8,
      attributes: [
        { label: 'Kapasitas Dokumen Harian', value: 100, normalizedNumber: 100 },
        {
          label: 'Area Layanan',
          value: 'Jabodetabek',
          normalizedText: 'Jabodetabek'
        },
        {
          label: 'Tingkat Penanganan',
          value: 'SECURE_ARCHIVE',
          normalizedText: 'SECURE_ARCHIVE'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000009',
      ownerKey: 'vendor1',
      categorySlug: 'courier-service',
      name: 'Kurir Dokumen Antar Kota',
      description:
        'Pengiriman dokumen penting dari Jakarta ke Bandung dan kota satelit dengan serah terima berantai.',
      assetType: 'COURIER_SERVICE',
      status: 'ACTIVE',
      baseLocation: 'Jakarta Barat',
      serviceArea: 'Jakarta, Bekasi, Karawang, Bandung',
      capacityValue: 35,
      capacityUnit: 'dokumen/hari',
      imageUrl: '/images/marketplace/secure-document-courier.jpg',
      priceAmount: 1250000,
      slotStartHours: 216,
      slotDurationHours: 12,
      attributes: [
        { label: 'Kapasitas Dokumen Harian', value: 35, normalizedNumber: 35 },
        {
          label: 'Area Layanan',
          value: 'Jakarta, Bekasi, Karawang, Bandung',
          normalizedText: 'Jakarta, Bekasi, Karawang, Bandung'
        },
        {
          label: 'Tingkat Penanganan',
          value: 'INTERCITY_SECURE',
          normalizedText: 'INTERCITY_SECURE'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000010',
      ownerKey: 'vendor2',
      categorySlug: 'venue-rental',
      name: 'Ruang Pelatihan Samudra - 45 Orang',
      description: 'Ruang pelatihan dengan meja kelas, dua layar presentasi, dan area coffee break.',
      assetType: 'OTHER',
      status: 'PENDING_APPROVAL',
      baseLocation: 'Slipi, Jakarta Barat',
      serviceArea: 'DKI Jakarta',
      capacityValue: 45,
      capacityUnit: 'orang',
      imageUrl: '/images/marketplace/venue-workshop.jpg',
      priceAmount: 1600000,
      slotStartHours: 240,
      slotDurationHours: 8,
      attributes: [
        { label: 'Kapasitas Ruangan', value: 45, normalizedNumber: 45 },
        {
          label: 'Lokasi Venue',
          value: 'Slipi, Jakarta Barat',
          normalizedText: 'Slipi, Jakarta Barat'
        },
        {
          label: 'Catatan Fasilitas',
          value: 'Dua layar, meja kelas, Wi-Fi, dan area coffee break',
          normalizedText: 'Dua layar, meja kelas, Wi-Fi, dan area coffee break'
        }
      ]
    },
    {
      id: '21000000-0000-4000-8000-000000000011',
      ownerKey: 'vendor1',
      categorySlug: 'equipment-rental',
      name: 'Paket LED Wall Event 4 x 2 Meter',
      description: 'Paket layar LED indoor untuk presentasi dan visual acara perusahaan.',
      assetType: 'OTHER',
      status: 'REJECTED',
      baseLocation: 'Ciputat, Tangerang Selatan',
      serviceArea: 'Jabodetabek',
      capacityValue: 8,
      capacityUnit: 'meter persegi',
      imageUrl: '/images/marketplace/equipment-sound-system.jpg',
      priceAmount: 4500000,
      slotStartHours: 240,
      slotDurationHours: 10,
      attributes: [
        { label: 'Beban Maksimum', value: 320, normalizedNumber: 320 },
        {
          label: 'Lokasi Peralatan',
          value: 'Ciputat, Tangerang Selatan',
          normalizedText: 'Ciputat, Tangerang Selatan'
        },
        {
          label: 'Kondisi Peralatan',
          value: 'Perlu kelengkapan dokumen inspeksi',
          normalizedText: 'Perlu kelengkapan dokumen inspeksi'
        }
      ]
    }
  ];

  const activeListings = listings.filter((listing) => listing.status === 'ACTIVE');

  for (const [index, listing] of listings.entries()) {
    const category = categoriesBySlug[listing.categorySlug];
    const reviewed = listing.status === 'ACTIVE' || listing.status === 'REJECTED';
    const assetData = {
      ownerId: userId(listing.ownerKey),
      categoryId: category.id,
      name: listing.name,
      description: listing.description,
      assetType: listing.assetType,
      status: listing.status,
      baseLocation: listing.baseLocation,
      serviceArea: listing.serviceArea,
      capacityValue: listing.capacityValue,
      capacityUnit: listing.capacityUnit,
      metadata: {
        imageUrl: listing.imageUrl,
        seededShowcase: true,
        responseTimeMinutes: 12 + index * 3
      },
      submittedAt: hoursFromNow(-120 + index),
      reviewerId: reviewed ? userId('admin1') : null,
      reviewedAt: reviewed ? hoursFromNow(-96 + index) : null,
      reviewNote:
        listing.status === 'REJECTED'
          ? 'Lengkapi dokumen inspeksi dan foto kondisi peralatan sebelum diajukan kembali.'
          : reviewed
            ? 'Listing showcase telah ditinjau dan siap digunakan untuk demonstrasi.'
            : null
    };

    await prisma.asset.upsert({
      where: { id: listing.id },
      update: assetData,
      create: {
        id: listing.id,
        ...assetData
      }
    });

    await upsertListingAttributeValues(listing.id, category, listing.attributes);
  }

  for (const [index, listing] of activeListings.entries()) {
    const availabilityWindows = [
      {
        id: `31000000-0000-4000-8000-${String(index * 2 + 1).padStart(12, '0')}`,
        startAt: hoursFromNow(listing.slotStartHours),
        endAt: hoursFromNow(listing.slotStartHours + listing.slotDurationHours),
        priceAmount: listing.priceAmount,
        notes: 'Slot showcase terdekat untuk pemesanan langsung'
      },
      {
        id: `31000000-0000-4000-8000-${String(index * 2 + 2).padStart(12, '0')}`,
        startAt: hoursFromNow(listing.slotStartHours + 168),
        endAt: hoursFromNow(listing.slotStartHours + 168 + listing.slotDurationHours),
        priceAmount: Math.round(listing.priceAmount * 1.05),
        notes: 'Slot showcase pekan berikutnya'
      }
    ];

    for (const availability of availabilityWindows) {
      await prisma.assetAvailability.upsert({
        where: { id: availability.id },
        update: {
          assetId: listing.id,
          status: 'AVAILABLE',
          startAt: availability.startAt,
          endAt: availability.endAt,
          priceAmount: availability.priceAmount,
          currency: 'IDR',
          notes: availability.notes
        },
        create: {
          ...availability,
          assetId: listing.id,
          status: 'AVAILABLE',
          currency: 'IDR'
        }
      });
    }
  }

  const serviceRequests = [
    {
      id: '41000000-0000-4000-8000-000000000001',
      buyerKey: 'buyer1',
      categorySlug: 'venue-rental',
      requestType: 'OTHER',
      title: 'Venue Town Hall Kuartalan - 60 Orang',
      description:
        'Membutuhkan auditorium siap pakai untuk town hall, presentasi direksi, dan sesi tanya jawab.',
      originLocation: 'Jakarta Selatan',
      destinationLocation: null,
      startHours: 170,
      endHours: 174,
      maxBudget: 4000000,
      status: 'ON_AUCTION',
      attributes: [
        { label: 'Kapasitas Ruangan', value: 60, normalizedNumber: 60 },
        {
          label: 'Lokasi Venue',
          value: 'Jakarta Selatan',
          normalizedText: 'Jakarta Selatan'
        },
        {
          label: 'Catatan Fasilitas',
          value: 'Panggung, audio, dua layar, registrasi, dan coffee break',
          normalizedText: 'Panggung, audio, dua layar, registrasi, dan coffee break'
        }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000002',
      buyerKey: 'buyer2',
      categorySlug: 'equipment-rental',
      requestType: 'OTHER',
      title: 'Paket Audio dan Visual Seminar',
      description:
        'Mencari paket sound system, proyektor terang, instalasi, dan operator untuk seminar satu hari.',
      originLocation: 'Jakarta Pusat',
      destinationLocation: null,
      startHours: 194,
      endHours: 198,
      maxBudget: 3500000,
      status: 'ON_AUCTION',
      attributes: [
        { label: 'Beban Maksimum', value: 100, normalizedNumber: 100 },
        {
          label: 'Lokasi Peralatan',
          value: 'Jakarta Pusat',
          normalizedText: 'Jakarta Pusat'
        },
        {
          label: 'Kondisi Peralatan',
          value: 'Siap operasi dan termasuk teknisi',
          normalizedText: 'Siap operasi dan termasuk teknisi'
        }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000003',
      buyerKey: 'buyer1',
      categorySlug: 'courier-service',
      requestType: 'COURIER_SERVICE',
      title: 'Distribusi Dokumen ke 12 Kantor Cabang',
      description: 'Pickup terpusat dan pengantaran dokumen tersegel ke dua belas alamat Jabodetabek.',
      originLocation: 'Kebayoran Baru, Jakarta Selatan',
      destinationLocation: '12 lokasi Jabodetabek',
      startHours: 218,
      endHours: 222,
      maxBudget: 1400000,
      status: 'ON_AUCTION',
      attributes: [
        { label: 'Kapasitas Dokumen Harian', value: 50, normalizedNumber: 50 },
        {
          label: 'Area Layanan',
          value: 'Jabodetabek',
          normalizedText: 'Jabodetabek'
        },
        {
          label: 'Tingkat Penanganan',
          value: 'SEALED_CHAIN_OF_CUSTODY',
          normalizedText: 'SEALED_CHAIN_OF_CUSTODY'
        }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000004',
      buyerKey: 'buyer2',
      categorySlug: 'venue-rental',
      requestType: 'OTHER',
      title: 'Ruang Pelatihan Dua Hari - 25 Orang',
      description: 'Ruang kelas dengan meja modular, proyektor, whiteboard, dan konsumsi opsional.',
      originLocation: 'Jakarta Pusat',
      destinationLocation: null,
      startHours: 338,
      endHours: 342,
      maxBudget: 2500000,
      status: 'OPEN',
      attributes: [
        { label: 'Kapasitas Ruangan', value: 25, normalizedNumber: 25 },
        {
          label: 'Lokasi Venue',
          value: 'Jakarta Pusat',
          normalizedText: 'Jakarta Pusat'
        },
        {
          label: 'Catatan Fasilitas',
          value: 'Meja modular, projector, whiteboard, dan Wi-Fi',
          normalizedText: 'Meja modular, projector, whiteboard, dan Wi-Fi'
        }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000005',
      buyerKey: 'buyer1',
      categorySlug: 'equipment-rental',
      requestType: 'OTHER',
      title: 'Perangkat Hybrid Meeting untuk Rapat Direksi',
      description: 'Membutuhkan kamera PTZ, speaker conference, capture card, instalasi, dan operator.',
      originLocation: 'Tangerang',
      destinationLocation: null,
      startHours: 362,
      endHours: 366,
      maxBudget: 2800000,
      status: 'OPEN',
      attributes: [
        { label: 'Beban Maksimum', value: 40, normalizedNumber: 40 },
        {
          label: 'Lokasi Peralatan',
          value: 'Tangerang',
          normalizedText: 'Tangerang'
        },
        {
          label: 'Kondisi Peralatan',
          value: 'Siap operasi dan memiliki unit cadangan',
          normalizedText: 'Siap operasi dan memiliki unit cadangan'
        }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000006',
      buyerKey: 'buyer2',
      categorySlug: 'courier-service',
      requestType: 'COURIER_SERVICE',
      title: 'Pengiriman Kontrak ke Delapan Mitra Regional',
      description:
        'Dokumen kontrak harus dijemput, dikirim tersegel, dan dilengkapi bukti penerimaan per tujuan.',
      originLocation: 'Jakarta Selatan',
      destinationLocation: 'Jabodetabek dan Bandung',
      startHours: 246,
      endHours: 254,
      maxBudget: 1900000,
      status: 'ON_AUCTION',
      attributes: [
        { label: 'Kapasitas Dokumen Harian', value: 80, normalizedNumber: 80 },
        {
          label: 'Area Layanan',
          value: 'Jabodetabek dan Bandung',
          normalizedText: 'Jabodetabek dan Bandung'
        },
        { label: 'Tingkat Penanganan', value: 'SECURE', normalizedText: 'SECURE' }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000007',
      buyerKey: 'buyer1',
      categorySlug: 'venue-rental',
      requestType: 'OTHER',
      title: 'Draft Ruang Rapat Evaluasi Tahunan',
      description: 'Ruang privat untuk evaluasi tahunan dengan konferensi video dan konsumsi ringan.',
      originLocation: 'Jakarta Selatan',
      destinationLocation: null,
      startHours: 386,
      endHours: 394,
      maxBudget: 2200000,
      status: 'DRAFT',
      attributes: [
        { label: 'Kapasitas Ruangan', value: 18, normalizedNumber: 18 },
        { label: 'Lokasi Venue', value: 'Jakarta Selatan', normalizedText: 'Jakarta Selatan' },
        {
          label: 'Catatan Fasilitas',
          value: 'Konferensi video dan konsumsi ringan',
          normalizedText: 'Konferensi video dan konsumsi ringan'
        }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000008',
      buyerKey: 'buyer2',
      categorySlug: 'equipment-rental',
      requestType: 'OTHER',
      title: 'Draft Peralatan Presentasi Roadshow',
      description: 'Kebutuhan awal proyektor laser, layar portabel, audio, dan teknisi untuk roadshow.',
      originLocation: 'Bekasi',
      destinationLocation: null,
      startHours: 410,
      endHours: 418,
      maxBudget: 3100000,
      status: 'DRAFT',
      attributes: [
        { label: 'Beban Maksimum', value: 75, normalizedNumber: 75 },
        { label: 'Lokasi Peralatan', value: 'Bekasi', normalizedText: 'Bekasi' },
        {
          label: 'Kondisi Peralatan',
          value: 'Unit siap operasi dengan teknisi',
          normalizedText: 'Unit siap operasi dengan teknisi'
        }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000009',
      buyerKey: 'buyer1',
      categorySlug: 'equipment-rental',
      requestType: 'OTHER',
      title: 'Paket Kamera Dokumentasi Acara Internal',
      description:
        'Permintaan kamera, tripod, lighting, dan operator dibatalkan karena jadwal acara berubah.',
      originLocation: 'Jakarta Barat',
      destinationLocation: null,
      startHours: 434,
      endHours: 442,
      maxBudget: 2600000,
      status: 'CANCELLED',
      attributes: [
        { label: 'Beban Maksimum', value: 30, normalizedNumber: 30 },
        { label: 'Lokasi Peralatan', value: 'Jakarta Barat', normalizedText: 'Jakarta Barat' },
        {
          label: 'Kondisi Peralatan',
          value: 'Kamera dan lighting kondisi prima',
          normalizedText: 'Kamera dan lighting kondisi prima'
        }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000010',
      buyerKey: 'buyer2',
      categorySlug: 'venue-rental',
      requestType: 'OTHER',
      title: 'Ruang Interview Kandidat Management Trainee',
      description: 'Membutuhkan tiga ruang interview berdekatan dengan area tunggu kandidat.',
      originLocation: 'Jakarta Pusat',
      destinationLocation: null,
      startHours: 458,
      endHours: 466,
      maxBudget: 1800000,
      status: 'OPEN',
      attributes: [
        { label: 'Kapasitas Ruangan', value: 20, normalizedNumber: 20 },
        { label: 'Lokasi Venue', value: 'Jakarta Pusat', normalizedText: 'Jakarta Pusat' },
        {
          label: 'Catatan Fasilitas',
          value: 'Tiga ruang privat dan area tunggu',
          normalizedText: 'Tiga ruang privat dan area tunggu'
        }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000011',
      buyerKey: 'buyer1',
      categorySlug: 'courier-service',
      requestType: 'COURIER_SERVICE',
      title: 'Distribusi Sertifikat Pelatihan Nasional',
      description: 'Pengiriman sertifikat ke peserta dengan nomor resi dan bukti serah terima digital.',
      originLocation: 'Jakarta Timur',
      destinationLocation: 'Pulau Jawa',
      startHours: 290,
      endHours: 314,
      maxBudget: 2400000,
      status: 'ON_AUCTION',
      attributes: [
        { label: 'Kapasitas Dokumen Harian', value: 120, normalizedNumber: 120 },
        { label: 'Area Layanan', value: 'Pulau Jawa', normalizedText: 'Pulau Jawa' },
        { label: 'Tingkat Penanganan', value: 'PRIORITY', normalizedText: 'PRIORITY' }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000012',
      buyerKey: 'buyer2',
      categorySlug: 'courier-service',
      requestType: 'COURIER_SERVICE',
      title: 'Pengiriman Dokumen Tender Antar Kota',
      description: 'Kebutuhan dibatalkan setelah dokumen tender dialihkan ke mekanisme digital.',
      originLocation: 'Jakarta Pusat',
      destinationLocation: 'Semarang dan Surabaya',
      startHours: 482,
      endHours: 506,
      maxBudget: 1700000,
      status: 'CANCELLED',
      attributes: [
        { label: 'Kapasitas Dokumen Harian', value: 30, normalizedNumber: 30 },
        {
          label: 'Area Layanan',
          value: 'Jawa Tengah dan Jawa Timur',
          normalizedText: 'Jawa Tengah dan Jawa Timur'
        },
        { label: 'Tingkat Penanganan', value: 'STANDARD', normalizedText: 'STANDARD' }
      ]
    },
    {
      id: '41000000-0000-4000-8000-000000000013',
      buyerKey: 'buyer1',
      categorySlug: 'equipment-rental',
      requestType: 'OTHER',
      title: 'Paket Peralatan Hybrid Meeting Regional',
      description:
        'Membutuhkan proyektor, audio conference, kamera, dan teknisi untuk rapat hybrid regional.',
      originLocation: 'Tangerang Selatan',
      destinationLocation: null,
      startHours: 530,
      endHours: 542,
      maxBudget: 4200000,
      status: 'ON_AUCTION',
      attributes: [
        { label: 'Beban Maksimum', value: 90, normalizedNumber: 90 },
        {
          label: 'Lokasi Peralatan',
          value: 'Tangerang Selatan',
          normalizedText: 'Tangerang Selatan'
        },
        {
          label: 'Kondisi Peralatan',
          value: 'Paket hybrid meeting lengkap dengan teknisi',
          normalizedText: 'Paket hybrid meeting lengkap dengan teknisi'
        }
      ]
    }
  ];

  for (const [index, request] of serviceRequests.entries()) {
    const category = categoriesBySlug[request.categorySlug];
    const requestData = {
      buyerId: userId(request.buyerKey),
      categoryId: category.id,
      requestType: request.requestType,
      title: request.title,
      description: request.description,
      originLocation: request.originLocation,
      destinationLocation: request.destinationLocation,
      startAt: hoursFromNow(request.startHours),
      endAt: hoursFromNow(request.endHours),
      maxBudget: request.maxBudget,
      currency: 'IDR',
      status: request.status,
      metadata: {
        seededShowcase: true,
        procurementReference: `REQ-DEMO-${String(index + 1).padStart(3, '0')}`
      },
      openedAt: request.status === 'DRAFT' ? null : hoursFromNow(-24 + index),
      cancelledAt: request.status === 'CANCELLED' ? hoursFromNow(-8 + index) : null,
      closedAt: request.status === 'CLOSED' ? hoursFromNow(-8 + index) : null
    };

    await prisma.serviceRequest.upsert({
      where: { id: request.id },
      update: requestData,
      create: {
        id: request.id,
        ...requestData
      }
    });

    await upsertRequestAttributeValues(request.id, category, request.attributes);
  }

  const reverseAuctions = [
    {
      id: '51000000-0000-4000-8000-000000000001',
      requestId: serviceRequests[0].id,
      buyerKey: serviceRequests[0].buyerKey,
      title: 'Lelang Balik Venue Town Hall Kuartalan',
      description: 'Buyer membandingkan penawaran venue dan layanan pendukung dalam satu kebutuhan.',
      startingPrice: serviceRequests[0].maxBudget,
      bidStepAmount: 100000,
      endHours: 72
    },
    {
      id: '51000000-0000-4000-8000-000000000002',
      requestId: serviceRequests[1].id,
      buyerKey: serviceRequests[1].buyerKey,
      title: 'Lelang Balik Paket Audio Visual Seminar',
      description: 'Penawaran harus mencakup pengiriman, instalasi, operator, dan pembongkaran.',
      startingPrice: serviceRequests[1].maxBudget,
      bidStepAmount: 50000,
      endHours: 84
    },
    {
      id: '51000000-0000-4000-8000-000000000003',
      requestId: serviceRequests[2].id,
      buyerKey: serviceRequests[2].buyerKey,
      title: 'Lelang Balik Distribusi Dokumen Cabang',
      description: 'Penawaran dinilai dari harga, kapasitas armada, dan keamanan rantai serah terima.',
      startingPrice: serviceRequests[2].maxBudget,
      bidStepAmount: 25000,
      endHours: 60
    },
    {
      id: '51000000-0000-4000-8000-000000000004',
      requestId: serviceRequests[5].id,
      buyerKey: serviceRequests[5].buyerKey,
      title: 'Lelang Balik Pengiriman Kontrak Regional',
      description: 'Penawaran mencakup pickup, pengemasan tersegel, pelacakan, dan bukti penerimaan.',
      startingPrice: serviceRequests[5].maxBudget,
      bidStepAmount: 50000,
      endHours: 78
    },
    {
      id: '51000000-0000-4000-8000-000000000005',
      requestId: serviceRequests[10].id,
      buyerKey: serviceRequests[10].buyerKey,
      title: 'Lelang Balik Distribusi Sertifikat Nasional',
      description: 'Seller perlu menyediakan nomor resi dan bukti serah terima digital per penerima.',
      startingPrice: serviceRequests[10].maxBudget,
      bidStepAmount: 50000,
      endHours: 90
    },
    {
      id: '51000000-0000-4000-8000-000000000006',
      requestId: serviceRequests[12].id,
      buyerKey: serviceRequests[12].buyerKey,
      title: 'Lelang Balik Peralatan Hybrid Meeting Regional',
      description:
        'Penawaran mencakup perangkat konferensi, instalasi, pengujian, dan teknisi selama acara.',
      startingPrice: serviceRequests[12].maxBudget,
      bidStepAmount: 50000,
      endHours: 96
    }
  ];

  for (const [index, auction] of reverseAuctions.entries()) {
    const auctionData = {
      creatorId: userId(auction.buyerKey),
      assetId: null,
      availabilityId: null,
      serviceRequestId: auction.requestId,
      title: auction.title,
      description: auction.description,
      auctionType: 'REVERSE',
      status: 'OPEN',
      startAt: hoursFromNow(-3 - index),
      endAt: hoursFromNow(auction.endHours),
      startingPrice: auction.startingPrice,
      reservePrice: null,
      bidStepAmount: auction.bidStepAmount,
      currency: 'IDR',
      publishedAt: hoursFromNow(-3 - index),
      cancelledAt: null,
      closedAt: null
    };

    await prisma.auction.upsert({
      where: { id: auction.id },
      update: auctionData,
      create: {
        id: auction.id,
        ...auctionData
      }
    });
  }

  const bids = [
    {
      id: '61000000-0000-4000-8000-000000000001',
      auctionId: reverseAuctions[0].id,
      bidderKey: 'vendor1',
      assetId: listings[0].id,
      amount: 3200000,
      notes: 'Termasuk ruang, layar presentasi, konferensi video, dan dukungan teknis.'
    },
    {
      id: '61000000-0000-4000-8000-000000000002',
      auctionId: reverseAuctions[0].id,
      bidderKey: 'vendor2',
      assetId: listings[1].id,
      amount: 3650000,
      notes: 'Termasuk auditorium, panggung, sound system, dan area registrasi.'
    },
    {
      id: '61000000-0000-4000-8000-000000000003',
      auctionId: reverseAuctions[1].id,
      bidderKey: 'vendor2',
      assetId: listings[3].id,
      amount: 2950000,
      notes: 'Paket audio 5.000W, mixer digital, operator, instalasi, dan pembongkaran.'
    },
    {
      id: '61000000-0000-4000-8000-000000000004',
      auctionId: reverseAuctions[1].id,
      bidderKey: 'vendor1',
      assetId: listings[4].id,
      amount: 2700000,
      notes: 'Proyektor laser, layar, audio seminar, kabel, instalasi, dan satu teknisi.'
    },
    {
      id: '61000000-0000-4000-8000-000000000005',
      auctionId: reverseAuctions[2].id,
      bidderKey: 'vendor1',
      assetId: listings[6].id,
      amount: 1125000,
      notes: 'Enam kurir aktif, pelacakan status, manifest digital, dan bukti serah terima.'
    },
    {
      id: '61000000-0000-4000-8000-000000000006',
      auctionId: reverseAuctions[2].id,
      bidderKey: 'vendor2',
      assetId: listings[7].id,
      amount: 1050000,
      notes: 'Armada van tersegel, manifest per tujuan, dan penerima terverifikasi.'
    },
    {
      id: '61000000-0000-4000-8000-000000000007',
      auctionId: reverseAuctions[3].id,
      bidderKey: 'vendor1',
      assetId: listings[6].id,
      amount: 1650000,
      notes: 'Pickup terjadwal, kantong dokumen tersegel, pelacakan, dan POD digital.'
    },
    {
      id: '61000000-0000-4000-8000-000000000008',
      auctionId: reverseAuctions[3].id,
      bidderKey: 'vendor2',
      assetId: listings[7].id,
      amount: 1525000,
      notes: 'Armada khusus dokumen dengan manifest tujuan dan bukti penerimaan.'
    },
    {
      id: '61000000-0000-4000-8000-000000000009',
      auctionId: reverseAuctions[4].id,
      bidderKey: 'vendor1',
      assetId: listings[6].id,
      amount: 2150000,
      notes: 'Distribusi bertahap, nomor resi per penerima, dan rekap POD harian.'
    },
    {
      id: '61000000-0000-4000-8000-000000000010',
      auctionId: reverseAuctions[4].id,
      bidderKey: 'vendor2',
      assetId: listings[7].id,
      amount: 2050000,
      notes: 'Pengiriman prioritas Pulau Jawa dengan dashboard pelacakan dan POD digital.'
    }
  ];

  for (const [index, bid] of bids.entries()) {
    const bidData = {
      auctionId: bid.auctionId,
      bidderId: userId(bid.bidderKey),
      assetId: bid.assetId,
      amount: bid.amount,
      currency: 'IDR',
      status: 'ACTIVE',
      notes: bid.notes,
      submittedAt: hoursFromNow(-2 + index * 0.1),
      withdrawnAt: null
    };

    await prisma.bid.upsert({
      where: { id: bid.id },
      update: bidData,
      create: {
        id: bid.id,
        ...bidData
      }
    });
  }

  return {
    listings: listings.length,
    activeListings: activeListings.length,
    availabilities: activeListings.length * 2,
    serviceRequests: serviceRequests.length,
    reverseAuctions: reverseAuctions.length,
    bids: bids.length
  };
}

async function seedWallets() {
  await prisma.wallet.upsert({
    where: { userId: userId('buyer1') },
    update: {
      id: IDS.buyer1Wallet,
      balance: 2000000,
      currency: 'IDR'
    },
    create: {
      id: IDS.buyer1Wallet,
      userId: userId('buyer1'),
      balance: 2000000,
      currency: 'IDR'
    }
  });

  await prisma.wallet.upsert({
    where: { userId: userId('buyer2') },
    update: {
      id: IDS.buyer2Wallet,
      balance: 750000,
      currency: 'IDR'
    },
    create: {
      id: IDS.buyer2Wallet,
      userId: userId('buyer2'),
      balance: 750000,
      currency: 'IDR'
    }
  });

  await prisma.walletTransaction.create({
    data: {
      id: IDS.buyer1TopUp,
      walletId: IDS.buyer1Wallet,
      userId: userId('buyer1'),
      type: 'TOP_UP',
      status: 'SUCCEEDED',
      amount: 2000000,
      currency: 'IDR',
      balanceBefore: 0,
      balanceAfter: 2000000,
      description: 'Seeded initial top up for Buyer Demo 1',
      referenceType: 'TOP_UP',
      referenceId: null
    }
  });

  await prisma.walletTransaction.create({
    data: {
      id: IDS.buyer2TopUp,
      walletId: IDS.buyer2Wallet,
      userId: userId('buyer2'),
      type: 'TOP_UP',
      status: 'SUCCEEDED',
      amount: 750000,
      currency: 'IDR',
      balanceBefore: 0,
      balanceAfter: 750000,
      description: 'Seeded initial top up for Buyer Demo 2',
      referenceType: 'TOP_UP',
      referenceId: null
    }
  });
}

async function main() {
  const roles = await seedRoles();
  await seedUsers();
  await seedMarketplaceConfiguration();
  await resetScenarioPaymentsAndWalletLedger();
  await seedVerificationRequests();
  await seedAssetsAndAvailabilities();
  await seedOrdersAndAuctions();
  await seedOrderTimelineEvents();
  await seedReverseAuctionScenario();
  const showcase = await seedShowcaseMarketplaceData();
  await seedWallets();

  console.log(`Seeded roles: ${roles.join(', ')}`);
  console.log(`Seeded ${accounts.length} demo users. Password: ${PASSWORD}`);
  console.log('Seeded marketplace config, attribute type library, and validation categories.');
  console.log('Seeded pending verification for buyer2@imaniprima.local.');
  console.log('Seeded finance scenario for buyer1@imaniprima.local.');
  console.log(
    'Seeded open reverse auction scenario for buyer2@imaniprima.local and vendor2@imaniprima.local.'
  );
  console.log(
    `Seeded showcase marketplace data: ${showcase.listings} listings (${showcase.activeListings} active), ` +
      `${showcase.availabilities} availabilities, ${showcase.serviceRequests} requests, ` +
      `${showcase.reverseAuctions} reverse auctions, and ${showcase.bids} bids.`
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
