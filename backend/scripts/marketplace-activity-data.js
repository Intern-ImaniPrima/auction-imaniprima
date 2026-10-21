const { buildCatalog, DAY } = require('./demo-catalog-data');

const BATCH = 'marketplace-activity-2026-10-20';
const OLD_BATCH = 'realistic-catalog-2026-10-20';
const sellers = [
  ['Arunika Ruang & Studio', 'arunika'],
  ['Ruang Kreasi Nusantara', 'ruangkreasi'],
  ['Sentra Sewa Teknik', 'sentrateknik'],
  ['Mitra Armada Mandiri', 'mitraarmada'],
  ['Nusa Audio Visual', 'nusavisual'],
  ['Media Sarana Acara', 'mediasarana']
].map(([name, slug]) => ({
  name: `${name} (Demo)`,
  brand: name,
  email: `${slug}.seller@demo.imaniprima.local`,
  role: 'VENDOR'
}));
const buyers = [
  ['Nadia Putri - Kreasi Nusa', 'nadia'],
  ['Raka Pratama - Pilar Karya', 'raka'],
  ['Dewi Anggraini - Temu Komunitas', 'dewi'],
  ['Fajar Mahendra - Gerak Niaga', 'fajar'],
  ['Intan Permata - Lentera Edukasi', 'intan'],
  ['Bagas Saputra - Saku Retail', 'bagas'],
  ['Sinta Maharani - Karsa Kreatif', 'sinta'],
  ['Andi Wicaksono - Reka Usaha', 'andi']
].map(([name, slug]) => ({
  name: `${name} (Demo)`,
  email: `${slug}.buyer@demo.imaniprima.local`,
  role: 'BUYER'
}));
const providerPairs = [
  [0, 1],
  [2, 3],
  [2, 3],
  [4, 5],
  [4, 5],
  [4, 5],
  [0, 1],
  [0, 1]
];

function buildActivityPlan(now = new Date()) {
  const catalog = buildCatalog(now);
  const listings = catalog.groups.flatMap((group, groupIndex) => {
    const items = catalog.listings.filter((item) => item.group.slug === group.slug);
    return [
      ...items,
      ...items.slice(0, 2).map((item) => ({
        ...item,
        key: `${item.key}-unit-b`,
        alternative: true,
        rate: Math.ceil((item.rate * 1.05) / 1000) * 1000
      }))
    ].map((item) => {
      const sellerIndex = providerPairs[groupIndex][(item.index + (item.alternative ? 1 : 0)) % 2];
      return {
        ...item,
        sellerIndex,
        name: `${item.name}${item.alternative ? ' - Unit B' : ''} | ${sellers[sellerIndex].brand}`
      };
    });
  });
  const requests = catalog.requests.map((item, index) => {
    const primary = listings.find((asset) => asset.key === `${item.group.slug}-${item.index + 1}`);
    const secondary = listings.find((asset) => asset.key === `${primary.key}-unit-b`);
    const offers = [primary, ...(secondary ? [secondary] : [])].map((asset, i) => ({
      assetKey: asset.key,
      sellerIndex: asset.sellerIndex,
      amount: Math.floor((asset.rate * item.units * (i === 0 ? 0.97 : 1.01)) / 1000) * 1000,
      note: `Harga total untuk seluruh jadwal. ${asset.detail} ${asset.group.included}`
    }));
    return {
      ...item,
      buyerIndex: index % buyers.length,
      offers,
      winnerIndex: item.index < 2 ? item.index : null
    };
  });
  const local = new Date(+now + 7 * 3600000);
  const base = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const bookings = catalog.groups.flatMap((group, groupIndex) =>
    [4, 5, 6].map((index, i) => {
      const listing = listings.find((item) => item.key === `${group.slug}-${index + 1}`);
      const day = new Date(base + (5 + groupIndex * 2 + i * 5) * DAY);
      while ([0, 6].includes(day.getUTCDay())) day.setUTCDate(day.getUTCDate() + 1);
      const startAt = new Date(+day + (groupIndex === 6 ? 3 : 2) * 3600000);
      const units = group.unit === 'hour' ? [3, 4, 2][i] : [1, 2, 3][i];
      return {
        key: `direct-${group.slug}-${i + 1}`,
        assetKey: listing.key,
        buyerIndex: (groupIndex * 3 + i) % buyers.length,
        sellerIndex: listing.sellerIndex,
        startAt,
        endAt: new Date(+startAt + units * (group.unit === 'hour' ? 3600000 : DAY)),
        units,
        amount: listing.rate * units,
        note: `Pemesanan untuk kegiatan operasional ${buyers[(groupIndex * 3 + i) % buyers.length].name}. Mohon siapkan kelengkapan sesuai listing dan lakukan serah terima pada jadwal yang dipilih.`
      };
    })
  );
  return { batch: BATCH, groups: catalog.groups, sellers, buyers, listings, requests, bookings };
}

module.exports = { BATCH, OLD_BATCH, sellers, buyers, buildActivityPlan };
