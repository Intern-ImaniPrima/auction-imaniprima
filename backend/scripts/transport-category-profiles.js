const {
  createCategorySchema,
  createCategoryAttributeSchema
} = require('../src/modules/categories/category.validation');
const { assertCategoryAttributeConfiguration } = require('../src/utils/category-attribute-rules');

const numeric = (label, required, min = 0) => ({
  typeCode: 'NUMERIC_SPEC',
  label,
  isRequired: required,
  isFilterable: true,
  validation: { min }
});
const boolean = (label) => ({ typeCode: 'BOOLEAN_SPEC', label, isRequired: true, isFilterable: true });
const choice = (label, labels) => ({
  typeCode: 'SINGLE_SELECT_SPEC',
  label,
  isRequired: true,
  isFilterable: true,
  options: { values: Object.keys(labels), labels }
});

// These are configuration examples, never category-name branches in the rental engine.
const profiles = [
  {
    name: 'Sewa Truk',
    slug: 'sewa-truk',
    durationUnit: 'day',
    // Trucks and boats move, so their example categories allow simulated tracking.
    trackingEnabled: true,
    description:
      'Sewa armada angkutan barang berdasarkan jadwal dan kapasitas kebutuhan. Tarif per unit per hari; pengemudi, BBM, tol, parkir, serta syarat penggunaan mengikuti rincian penawaran Seller.',
    attributes: [
      choice('Jenis truk', {
        CDE_BOX: 'Engkel box (CDE)',
        CDD_BOX: 'Double engkel box (CDD)',
        WINGBOX: 'Wing box',
        FLATBED: 'Bak terbuka / flatbed',
        TRAILER: 'Trailer',
        DUMP_TRUCK: 'Dump truck',
        REFRIGERATED: 'Truk berpendingin'
      }),
      numeric('Kapasitas muatan (ton)', true, 0.01),
      numeric('Volume ruang muat (m3)', false, 0.01),
      {
        typeCode: 'DIMENSION',
        label: 'Dimensi ruang muat (p x l x t, meter)',
        isRequired: false,
        isFilterable: false
      },
      boolean('Pengemudi termasuk'),
      boolean('BBM termasuk'),
      {
        typeCode: 'TEXT_SPEC',
        label: 'Ketentuan operasional dan biaya tambahan',
        isRequired: false,
        isFilterable: false
      }
    ]
  },
  {
    name: 'Sewa Kapal',
    slug: 'sewa-kapal',
    durationUnit: 'day',
    // Trucks and boats move, so their example categories allow simulated tracking.
    trackingEnabled: true,
    description:
      'Sewa kapal untuk kebutuhan operasional dan angkutan berdasarkan periode penggunaan. Jenis kapal, ukuran, daya angkut, awak, BBM, serta ketentuan charter dinyatakan oleh Seller; bukan penjualan kepemilikan kapal.',
    attributes: [
      choice('Jenis kapal', {
        CARGO: 'Kapal kargo',
        TUGBOAT: 'Kapal tunda / tugboat',
        BARGE: 'Tongkang / barge',
        LCT: 'Landing craft tank (LCT)',
        SUPPLY_VESSEL: 'Kapal pendukung / supply vessel'
      }),
      numeric('Panjang kapal (meter)', true, 0.01),
      numeric('Kapasitas muatan (ton)', false),
      numeric('Daya mesin (HP)', false),
      numeric('Sarat kapal (meter)', false),
      boolean('Awak kapal termasuk'),
      boolean('BBM termasuk'),
      {
        typeCode: 'TEXT_SPEC',
        label: 'Ketentuan charter dan biaya tambahan',
        isRequired: false,
        isFilterable: false
      }
    ]
  }
];

function resolveProfiles(attributeTypes) {
  const byCode = new Map(attributeTypes.map((type) => [type.code, type]));
  return profiles.map((profile) => ({
    category: createCategorySchema.parse(profile),
    attributes: profile.attributes.map(({ typeCode, ...slot }, sortOrder) => {
      const type = byCode.get(typeCode);
      if (!type?.isActive) throw new Error(`Active predefined attribute type is required: ${typeCode}`);
      assertCategoryAttributeConfiguration(type, slot.options, slot.validation);
      return createCategoryAttributeSchema.parse({ ...slot, sortOrder, attributeTypeId: type.id });
    })
  }));
}

module.exports = { profiles, resolveProfiles };
