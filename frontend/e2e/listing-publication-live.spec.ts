import { resolve } from 'node:path';
import { APIResponse, expect, Page, test, TestInfo } from '@playwright/test';
import { fillDateTime } from './helpers/date-time';
import type {
  Asset,
  AuthData,
  Availability,
  Category,
  MarketplaceConfig,
  PageResult,
} from '../src/app/core/models';
import { environment } from '../src/environments/environment.e2e';

const API = environment.apiBaseUrl;
const PASSWORD = 'ImaniPrima@2026'; // Demo accounts declared in backend/prisma/seed.js.
const scenarios = [
  {
    category: 'Venue Rental',
    name: 'Ruang Workshop',
    rateLabel: 'Tarif per jam',
    fields: {
      'Venue Type': 'STUDIO',
      'Room Capacity': '24',
      Location: 'Jakarta Selatan',
      Dimension: '80 m2',
      Facilities: 'Meja, kursi, dan proyektor.',
    },
  },
  {
    category: 'Heavy Equipment Rental',
    name: 'Paket Peralatan Produksi',
    rateLabel: 'Tarif per hari',
    fields: {
      'Equipment Type': 'FORKLIFT',
      'Max Load (tons)': '25',
      Brand: 'Komatsu',
      Location: 'Jakarta Selatan',
      Specification: 'Unit terawat dengan operator bersertifikat.',
    },
  },
];

async function data<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${response.status()} ${response.url()}`).toBeTruthy();
  return (await response.json()).data as T;
}

async function login(page: Page, account: 'vendor1' | 'admin1' | 'buyer1'): Promise<AuthData> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill(`${account}@imaniprima.local`);
  await form.getByLabel('Password').fill(PASSWORD);
  const response = page.waitForResponse(
    (res) => res.url() === `${API}/auth/login` && res.request().method() === 'POST',
  );
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  const result = (await (await response).json()).data as AuthData;
  await expect(page).toHaveURL(
    account === 'vendor1' ? /\/assets$/ : account === 'admin1' ? /\/admin$/ : /\/rentals$/,
  );
  return result;
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
}

function localDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

// No route interception: forms, media, decisions and catalog all use Express/PostgreSQL.
for (const scenario of scenarios) {
  for (const approvalRequired of [true, false]) {
    test(`${scenario.category}: real publication with approval ${approvalRequired ? 'on' : 'off'}`, async ({
      page: seller,
      browser,
      baseURL,
    }, info) => {
      test.setTimeout(90_000);
      const admin = await browser.newPage({ baseURL, viewport: seller.viewportSize()! });
      const buyer = await browser.newPage({ baseURL, viewport: seller.viewportSize()! });
      let previousConfig: MarketplaceConfig | undefined;
      let adminHeaders: Record<string, string> = {};
      let sellerHeaders: Record<string, string> = {};
      let listingId: string | undefined;
      try {
        const adminSession = await login(admin, 'admin1');
        adminHeaders = { Authorization: `Bearer ${adminSession.tokens.accessToken}` };
        previousConfig = await data<MarketplaceConfig>(
          await admin.request.get(`${API}/marketplace-config`, { headers: adminHeaders }),
        );
        const config = await data<MarketplaceConfig>(
          await admin.request.patch(`${API}/marketplace-config`, {
            headers: adminHeaders,
            data: { listingApprovalRequired: approvalRequired },
          }),
        );
        expect(config.listingApprovalRequired).toBe(approvalRequired);
        expect(config.sellerKybRequired).toBe(previousConfig.sellerKybRequired);
        expect(config.buyerKycRequired).toBe(previousConfig.buyerKycRequired);

        const sellerSession = await login(seller, 'vendor1');
        sellerHeaders = { Authorization: `Bearer ${sellerSession.tokens.accessToken}` };
        const buyerSession = await login(buyer, 'buyer1');
        const buyerHeaders = { Authorization: `Bearer ${buyerSession.tokens.accessToken}` };
        const listingName = `${scenario.name} ${approvalRequired ? 'Review' : 'Langsung'} ${info.project.name}`;
        const categories = await data<PageResult<Category>>(
          await seller.request.get(`${API}/categories?includeAttributes=true&limit=100`, {
            headers: sellerHeaders,
          }),
        );
        const category = categories.items.find((item) => item.name === scenario.category)!;
        expect(category).toBeDefined();

        await seller.getByRole('button', { name: 'Tambah listing', exact: true }).click();
        const wizard = seller.getByRole('dialog', { name: 'Buat listing baru' });
        await wizard.getByRole('radio', { name: new RegExp(scenario.category) }).click();
        await wizard.getByRole('button', { name: 'Lanjut', exact: true }).click();
        await wizard.getByLabel('Nama listing').fill(listingName);
        await wizard
          .getByLabel('Deskripsi')
          .fill(
            'Layanan untuk kegiatan perusahaan, tersedia sesuai jadwal dan spesifikasi yang tercantum.',
          );
        await wizard.getByLabel('Lokasi utama').fill('Jakarta Selatan');
        await wizard.getByLabel('Area layanan').fill('Jabodetabek');
        await wizard.getByRole('button', { name: 'Lanjut', exact: true }).click();
        for (const [label, value] of Object.entries(scenario.fields)) {
          const field = wizard.getByLabel(label);
          if ((await field.evaluate((element) => element.tagName)) === 'SELECT')
            await field.selectOption(value);
          else await field.fill(value);
        }
        await wizard.getByRole('button', { name: 'Lanjut', exact: true }).click();
        const createdResponse = seller.waitForResponse(
          (res) => res.url() === `${API}/assets` && res.request().method() === 'POST',
        );
        await wizard.getByRole('button', { name: 'Simpan draft' }).click();
        const created = (await (await createdResponse).json()).data as Asset;
        listingId = created.id;
        expect(created.status).toBe('DRAFT');
        expect(created.categoryId).toBe(category.id);
        expect(created.attributeValues?.length).toBe(Object.keys(scenario.fields).length);
        await seller.getByRole('button', { name: 'Lengkapi listing', exact: true }).click();
        await expect(seller).toHaveURL(new RegExp(`/assets/${listingId}\\?setup=1$`));
        const guide = seller.locator('.setup-guide');
        await expect(guide).toContainText('0/4 langkah selesai');

        const catalog = async () =>
          data<PageResult<Asset>>(
            await buyer.request.get(`${API}/assets?categoryId=${category.id}&limit=100`, {
              headers: buyerHeaders,
            }),
          );
        expect((await catalog()).items.some((asset) => asset.id === listingId)).toBe(false);
        expect(
          (
            await buyer.request.get(`${API}/assets/${listingId}`, { headers: buyerHeaders })
          ).status(),
        ).toBe(403);
        await seller
          .locator('input[type="file"]')
          .setInputFiles(resolve(__dirname, '../public/images/marketplace/warehouse-transit.jpg'));
        await expect(guide).toContainText('1/4 langkah selesai');
        const mediaImage = seller.locator('.media-grid img').first();
        await expect
          .poll(() => mediaImage.evaluate((img: HTMLImageElement) => img.naturalWidth))
          .toBeGreaterThan(0);
        await guide.locator('footer').getByRole('button', { name: 'Atur jadwal & harga' }).click();
        await seller.getByRole('button', { name: 'Tambah jadwal', exact: true }).first().click();
        const schedule = seller.getByRole('dialog');
        const start = new Date();
        start.setDate(start.getDate() + 7);
        start.setHours(9, 0, 0, 0);
        const end = new Date(start.getTime() + 8 * 60 * 60 * 1000);
        await fillDateTime(schedule, 'Tersedia mulai', localDateTime(start));
        await fillDateTime(schedule, 'Tersedia sampai', localDateTime(end));
        await schedule.getByLabel(scenario.rateLabel).fill('350000');
        await schedule.getByRole('button', { name: 'Simpan jadwal' }).click();
        await expect(guide).toContainText('2/4 langkah selesai');
        await seller.reload();
        await expect(guide).toContainText('2/4 langkah selesai');
        const slots = await data<PageResult<Availability>>(
          await seller.request.get(`${API}/assets/${listingId}/availabilities`, {
            headers: sellerHeaders,
          }),
        );
        expect(slots.items).toHaveLength(1);
        expect(Number(slots.items[0].priceAmount)).toBe(350000);
        await guide
          .locator('footer')
          .getByRole('button', { name: 'Periksa kesiapan listing' })
          .click();
        await seller.getByRole('button', { name: 'Saya sudah memeriksa listing' }).click();
        await capture(seller, info, 'seller-ready');
        await seller.getByRole('button', { name: 'Lanjut ke pengiriman' }).click();
        await seller.getByRole('button', { name: 'Konfirmasi kirim', exact: true }).click();
        await expect(guide).toContainText('4/4 langkah selesai');
        const getSaved = () =>
          seller.request
            .get(`${API}/assets/${listingId}`, { headers: sellerHeaders })
            .then(data<Asset>);
        expect((await getSaved()).status).toBe(approvalRequired ? 'PENDING_APPROVAL' : 'ACTIVE');

        if (approvalRequired) {
          expect((await catalog()).items.some((asset) => asset.id === listingId)).toBe(false);
          expect(
            (
              await buyer.request.get(`${API}/assets/${listingId}`, { headers: buyerHeaders })
            ).status(),
          ).toBe(403);
          await admin.goto('/admin/listings');
          await admin
            .getByPlaceholder('Nama listing, seller, kategori, atau lokasi')
            .fill(listingName);
          await expect(
            admin.getByRole('heading', { name: listingName, exact: true }),
          ).toBeVisible();
          await expect(admin.locator('.information-grid')).toContainText(scenario.category);
          await expect(admin.locator('.information-grid')).not.toContainText('Jenis layanan');
          await expect(admin.locator('.information-grid')).not.toContainText('Kapasitas');
          await expect
            .poll(() =>
              admin
                .getByRole('img', { name: listingName, exact: true })
                .evaluate((img: HTMLImageElement) => img.naturalWidth),
            )
            .toBeGreaterThan(0);
          await capture(admin, info, 'admin-review');
          await admin
            .getByLabel('Catatan untuk seller')
            .fill('Media, spesifikasi, dan jadwal sudah diperiksa.');
          await admin.getByRole('button', { name: 'Setujui listing', exact: true }).click();
          await admin.getByRole('button', { name: 'Konfirmasi tayangkan' }).click();
          await expect(
            admin.getByText(`Listing ${listingName} telah disetujui dan sekarang aktif.`),
          ).toBeVisible();
          expect((await getSaved()).reviewerId).toBe(adminSession.user.id);
        }
        expect((await getSaved()).status).toBe('ACTIVE');
        expect((await catalog()).items.some((asset) => asset.id === listingId)).toBe(true);
        await buyer.goto('/rentals');
        await buyer
          .getByPlaceholder('Cari layanan, seller, lokasi, atau kategori...')
          .fill(listingName);
        await buyer.locator('input[type="search"]').first().press('Enter');
        const card = buyer.locator('.listing-card').filter({ hasText: listingName });
        await expect(card).toBeVisible();
        await expect(card).toContainText('350.000');
        await expect
          .poll(() => card.getByRole('img').evaluate((img: HTMLImageElement) => img.naturalWidth))
          .toBeGreaterThan(0);
        await capture(buyer, info, 'buyer-catalog');
        await card.getByRole('link', { name: 'Lihat detail' }).click();
        await expect(buyer.getByRole('heading', { name: listingName, exact: true })).toBeVisible();
        await expect(buyer.getByLabel('Mulai sewa')).toBeVisible();
        await capture(buyer, info, 'buyer-detail');

        type Audit = { action: string; actorId: string; entityId: string };
        const getAudit = () =>
          admin.request
            .get(`${API}/audit-logs?entityType=ASSET&entityId=${listingId}&limit=100`, {
              headers: adminHeaders,
            })
            .then(data<PageResult<Audit>>);
        await expect
          .poll(async () => (await getAudit()).items.map((event) => event.action))
          .toEqual(
            expect.arrayContaining([
              'ASSET_CREATE',
              'ASSET_SUBMIT',
              ...(approvalRequired ? ['ASSET_REVIEW'] : []),
            ]),
          );
        const audit = (await getAudit()).items;
        expect(audit.find((event) => event.action === 'ASSET_SUBMIT')?.actorId).toBe(
          sellerSession.user.id,
        );
        if (approvalRequired)
          expect(audit.find((event) => event.action === 'ASSET_REVIEW')?.actorId).toBe(
            adminSession.user.id,
          );
        else expect(audit.some((event) => event.action === 'ASSET_REVIEW')).toBe(false);
      } finally {
        try {
          if (listingId)
            await data(
              await seller.request.patch(`${API}/assets/${listingId}/archive`, {
                headers: sellerHeaders,
              }),
            );
        } finally {
          try {
            if (previousConfig)
              await data(
                await admin.request.patch(`${API}/marketplace-config`, {
                  headers: adminHeaders,
                  data: { listingApprovalRequired: previousConfig.listingApprovalRequired },
                }),
              );
          } finally {
            await admin.close();
            await buyer.close();
          }
        }
      }
    });
  }
}
