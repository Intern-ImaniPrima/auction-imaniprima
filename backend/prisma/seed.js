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
  await seedWallets();

  console.log(`Seeded roles: ${roles.join(', ')}`);
  console.log(`Seeded ${accounts.length} demo users. Password: ${PASSWORD}`);
  console.log('Seeded marketplace config, attribute type library, and validation categories.');
  console.log('Seeded pending verification for buyer2@imaniprima.local.');
  console.log('Seeded finance scenario for buyer1@imaniprima.local.');
  console.log(
    'Seeded open reverse auction scenario for buyer2@imaniprima.local and vendor2@imaniprima.local.'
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
