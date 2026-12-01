const { z } = require('zod');
const HttpError = require('../../utils/http-error');

const levels = {
  provinces: null,
  regencies: /^\d{2}$/,
  districts: /^\d{2}\.\d{2}$/,
  villages: /^\d{2}\.\d{2}\.\d{2}$/
};
const cache = new Map();
const pending = new Map();
const TTL = 24 * 60 * 60 * 1000;
const NEGATIVE_TTL = 60 * 1000;
const addressSchema = z.object({
  provinceCode: z.string().regex(/^\d{2}$/),
  regencyCode: z.string().regex(/^\d{2}\.\d{2}$/),
  districtCode: z.string().regex(/^\d{2}\.\d{2}\.\d{2}$/),
  villageCode: z.string().regex(/^\d{2}\.\d{2}\.\d{2}\.\d{4}$/),
  street: z.string().trim().min(5).max(300)
});

async function listRegions(level, parent = '') {
  if (
    typeof parent !== 'string' ||
    !Object.hasOwn(levels, level) ||
    (levels[level] ? !levels[level].test(parent) : parent)
  ) {
    throw new HttpError(400, 'Pilihan wilayah tidak valid.');
  }
  const key = `${level}/${parent}`;
  const existing = cache.get(key);
  if (existing && existing.expires > Date.now()) {
    if (existing.notFound) {
      throw new HttpError(503, 'Daftar wilayah belum dapat dimuat. Silakan coba lagi.');
    }
    return existing.data;
  }
  if (pending.has(key)) return pending.get(key);
  const request = (async () => {
    try {
      const path = parent ? `${level}/${parent}` : level;
      const response = await fetch(`https://wilayah.id/api/${path}.json`, {
        signal: AbortSignal.timeout(8000),
        redirect: 'error'
      });
      if (response.status === 404) {
        if (!existing || existing.notFound) {
          if (cache.size >= 1000) cache.delete(cache.keys().next().value);
          cache.set(key, { notFound: true, expires: Date.now() + NEGATIVE_TTL });
        }
        throw new Error('Region source not found');
      }
      if (!response.ok) throw new Error('Region source unavailable');
      const body = await response.json();
      const parsed = z
        .array(z.object({ code: z.string().max(20), name: z.string().min(1).max(120) }))
        .max(2000)
        .parse(body.data);
      const data = parsed.filter((item) => !parent || item.code.startsWith(`${parent}.`));
      if (!data.length) {
        if (!existing || existing.notFound) {
          if (cache.size >= 1000) cache.delete(cache.keys().next().value);
          cache.set(key, { notFound: true, expires: Date.now() + NEGATIVE_TTL });
        }
        throw new Error('Empty region response');
      }
      if (cache.size >= 1000) cache.delete(cache.keys().next().value);
      cache.set(key, { data, expires: Date.now() + TTL });
      return data;
    } catch {
      if (existing && !existing.notFound) return existing.data;
      throw new HttpError(503, 'Daftar wilayah belum dapat dimuat. Silakan coba lagi.');
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, request);
  return request;
}

async function validateAddress(input) {
  const parsed = addressSchema.safeParse(input);
  if (!parsed.success) throw new HttpError(400, 'Lengkapi wilayah dan alamat jalan.');
  const address = parsed.data;
  const selections = [
    ['provinces', '', address.provinceCode, 'province'],
    ['regencies', address.provinceCode, address.regencyCode, 'regency'],
    ['districts', address.regencyCode, address.districtCode, 'district'],
    ['villages', address.districtCode, address.villageCode, 'village']
  ];
  for (const [level, parent, code, name] of selections) {
    const item = (await listRegions(level, parent)).find((region) => region.code === code);
    if (!item) throw new HttpError(400, 'Wilayah tidak sesuai pilihan sebelumnya. Pilih ulang alamat.');
    address[name] = item.name;
  }
  return address;
}

function addressLabel(address) {
  return `${address.village}, ${address.district}, ${address.regency}`.slice(0, 180);
}

module.exports = { addressLabel, addressSchema, listRegions, validateAddress };
