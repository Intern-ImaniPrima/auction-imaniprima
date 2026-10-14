import { resolve } from 'node:path';
import { APIResponse, expect, Page, test, TestInfo } from '@playwright/test';
import { fillDateTime } from './helpers/date-time';
import type {
  Asset,
  AuthData,
  Availability,
  Category,
  CategoryAttribute,
  MarketplaceConfig,
  PageResult,
} from '../src/app/core/models';
import { environment } from '../src/environments/environment.e2e';

const API = environment.apiBaseUrl;
const PASSWORD = 'ImaniPrima@2026';
const ATTRIBUTE_TYPES = {
  number: 'b0000000-0000-4000-8000-000000000101',
  text: 'b0000000-0000-4000-8000-000000000102',
  singleSelect: 'b0000000-0000-4000-8000-000000000103',
} as const;

async function data<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `${response.status()} ${response.url()}`).toBeTruthy();
  return (await response.json()).data as T;
}

function authHeaders(session: AuthData): Record<string, string> {
  return { Authorization: `Bearer ${session.tokens.accessToken}` };
}

async function login(page: Page, account: 'admin1' | 'vendor1' | 'buyer1'): Promise<AuthData> {
  await page.goto('/auth');
  const form = page.locator('form.auth-form');
  await form.getByLabel('Email').fill(`${account}@imaniprima.local`);
  await form.getByLabel('Password').fill(PASSWORD);
  const response = page.waitForResponse(
    (candidate) =>
      candidate.url() === `${API}/auth/login` && candidate.request().method() === 'POST',
  );
  await form.getByRole('button', { name: 'Masuk', exact: true }).click();
  const session = await data<AuthData>(await response);
  await expect(page).toHaveURL(
    account === 'admin1' ? /\/admin$/ : account === 'vendor1' ? /\/assets$/ : /\/rentals$/,
  );
  return session;
}

function localDateTime(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function capture(page: Page, info: TestInfo, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
}

interface AttributeInput {
  typeId: string;
  label: string;
  required: boolean;
  filterable: boolean;
  options?: string;
  minimum?: string;
  maximum?: string;
}

async function createAttribute(
  admin: Page,
  categoryId: string,
  input: AttributeInput,
): Promise<CategoryAttribute> {
  await admin.getByRole('button', { name: 'Tambah atribut' }).click();
  const dialog = admin.getByRole('dialog');
  await dialog.getByLabel('Tipe atribut').selectOption(input.typeId);
  await dialog.getByLabel('Label untuk pengguna').fill(input.label);
  if (input.required) await dialog.getByLabel('Wajib diisi').check();
  if (input.filterable) await dialog.getByLabel('Dapat difilter').check();
  if (input.options) await dialog.getByLabel('Pilihan nilai').fill(input.options);
  if (input.minimum) await dialog.getByLabel('Nilai minimum').fill(input.minimum);
  if (input.maximum) await dialog.getByLabel('Nilai maksimum').fill(input.maximum);

  const response = admin.waitForResponse(
    (candidate) =>
      candidate.url() === `${API}/categories/${categoryId}/attributes` &&
      candidate.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Simpan atribut' }).click();
  const attribute = await data<CategoryAttribute>(await response);
  await expect(admin.getByText(`Atribut ${input.label} berhasil ditambahkan.`)).toBeVisible();
  return attribute;
}

// No route interception: Admin configuration, Seller publication and Buyer catalog use the real API/database.
test('admin onboards a new category and seller publishes it without code changes', async ({
  page: seller,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(150_000);

  const viewport = seller.viewportSize()!;
  const admin = await browser.newPage({ baseURL, viewport });
  const buyer = await browser.newPage({ baseURL, viewport });
  const suffix = testInfo.project.name.includes('mobile') ? 'mobile' : 'desktop';
  const categoryName = `Studio Production Rental ${suffix}`;
  const categorySlug = `studio-production-rental-${suffix}`;
  const listingName = `Studio Kreasi Nusantara ${suffix}`;
  let listingId: string | undefined;
  let sellerAuthorization: string | undefined;

  try {
    const adminSession = await login(admin, 'admin1');
    const adminHeaders = authHeaders(adminSession);
    const originalConfig = await data<MarketplaceConfig>(
      await admin.request.get(`${API}/marketplace-config`, { headers: adminHeaders }),
    );
    await data<MarketplaceConfig>(
      await admin.request.patch(`${API}/marketplace-config`, {
        headers: adminHeaders,
        data: { listingApprovalRequired: false },
      }),
    );

    await admin.goto('/admin/configuration');
    await admin.getByRole('tab', { name: 'Kategori & atribut' }).click();
    await admin.getByRole('button', { name: 'Kategori baru' }).click();
    const categoryDialog = admin.getByRole('dialog', {
      name: 'Tambahkan kategori marketplace',
    });
    await categoryDialog.getByLabel('Nama kategori').fill(categoryName);
    await categoryDialog.getByLabel('Slug').fill(categorySlug);
    await categoryDialog
      .getByLabel('Deskripsi')
      .fill('Penyewaan studio foto, video, dan podcast berdasarkan jadwal produksi.');
    await categoryDialog.getByLabel('Satuan durasi').selectOption('hour');
    const categoryResponse = admin.waitForResponse(
      (candidate) =>
        candidate.url() === `${API}/categories` && candidate.request().method() === 'POST',
    );
    await categoryDialog.getByRole('button', { name: 'Simpan kategori' }).click();
    const category = await data<Category>(await categoryResponse);
    expect(category.status).toBe('ACTIVE');
    expect(category.durationUnit).toBe('hour');
    await expect(admin.getByText(`Kategori ${categoryName} berhasil dibuat.`)).toBeVisible();

    const studioType = await createAttribute(admin, category.id, {
      typeId: ATTRIBUTE_TYPES.singleSelect,
      label: 'Tipe Studio',
      required: true,
      filterable: true,
      options: 'PHOTO_STUDIO, VIDEO_STUDIO, PODCAST_STUDIO',
    });
    const teamCapacity = await createAttribute(admin, category.id, {
      typeId: ATTRIBUTE_TYPES.number,
      label: 'Kapasitas Tim',
      required: true,
      filterable: true,
      minimum: '1',
      maximum: '50',
    });
    const facilities = await createAttribute(admin, category.id, {
      typeId: ATTRIBUTE_TYPES.text,
      label: 'Fasilitas Utama',
      required: true,
      filterable: true,
    });
    await expect(admin.locator('.attribute-row')).toHaveCount(3);
    await capture(admin, testInfo, 'admin-category-configured');

    const sellerSession = await login(seller, 'vendor1');
    sellerAuthorization = `Bearer ${sellerSession.tokens.accessToken}`;
    const sellerHeaders = authHeaders(sellerSession);
    await seller.getByRole('button', { name: 'Tambah listing', exact: true }).click();
    const wizard = seller.getByRole('dialog', { name: 'Buat listing baru' });
    await wizard.getByRole('radio', { name: new RegExp(categoryName) }).click();
    await wizard.getByRole('button', { name: 'Lanjut', exact: true }).click();
    await wizard.getByLabel('Nama listing').fill(listingName);
    await wizard
      .getByLabel('Deskripsi')
      .fill(
        'Studio produksi lengkap untuk sesi foto produk, video pendek, dan podcast perusahaan.',
      );
    await wizard
      .getByLabel('Ketentuan layanan')
      .fill(
        'Perubahan jadwal dikonfirmasi paling lambat H-1.\nPeralatan digunakan di area studio.',
      );
    await wizard.getByLabel('Lokasi utama').fill('Jakarta Selatan');
    await wizard.getByLabel('Area layanan').fill('DKI Jakarta');
    await wizard.getByRole('button', { name: 'Lanjut', exact: true }).click();
    await wizard.getByLabel('Tipe Studio').selectOption('PHOTO_STUDIO');
    await wizard.getByLabel('Kapasitas Tim').fill('12');
    await wizard.getByLabel('Fasilitas Utama').fill('Lighting, backdrop, ruang rias, dan Wi-Fi');
    await wizard.getByRole('button', { name: 'Lanjut', exact: true }).click();
    await expect(wizard.getByText('3/3 terisi')).toBeVisible();
    await capture(seller, testInfo, 'seller-dynamic-listing-review');

    const listingResponse = seller.waitForResponse(
      (candidate) => candidate.url() === `${API}/assets` && candidate.request().method() === 'POST',
    );
    await wizard.getByRole('button', { name: 'Simpan draft' }).click();
    const listing = await data<Asset>(await listingResponse);
    listingId = listing.id;
    expect(listing.categoryId).toBe(category.id);
    expect(listing.attributeValues).toHaveLength(3);
    await seller.getByRole('button', { name: 'Lengkapi listing' }).click();
    await expect(seller).toHaveURL(new RegExp(`/assets/${listing.id}\\?setup=1$`));

    const guide = seller.locator('.setup-guide');
    await seller
      .locator('input[type="file"]')
      .setInputFiles(resolve(__dirname, '../public/images/marketplace/venue-workshop.jpg'));
    await expect(guide).toContainText('1/4 langkah selesai');
    await guide.locator('footer').getByRole('button', { name: 'Atur jadwal & harga' }).click();
    await seller.getByRole('button', { name: 'Tambah jadwal', exact: true }).first().click();
    const scheduleDialog = seller.getByRole('dialog');
    const scheduleStart = new Date(Date.now() + (suffix === 'mobile' ? 18 : 10) * 24 * 3_600_000);
    scheduleStart.setHours(9, 0, 0, 0);
    const scheduleEnd = new Date(scheduleStart.getTime() + 8 * 3_600_000);
    await fillDateTime(scheduleDialog, 'Tersedia mulai', localDateTime(scheduleStart));
    await fillDateTime(scheduleDialog, 'Tersedia sampai', localDateTime(scheduleEnd));
    await scheduleDialog.getByLabel('Tarif per jam').fill('275000');
    await scheduleDialog.getByRole('button', { name: 'Simpan jadwal' }).click();
    await expect(guide).toContainText('2/4 langkah selesai');
    await guide.locator('footer').getByRole('button', { name: 'Periksa kesiapan listing' }).click();
    await seller.getByRole('button', { name: 'Saya sudah memeriksa listing' }).click();
    await seller.getByRole('button', { name: 'Lanjut ke pengiriman' }).click();

    const submitResponse = seller.waitForResponse(
      (candidate) =>
        candidate.url() === `${API}/assets/${listing.id}/submit` &&
        candidate.request().method() === 'PATCH',
    );
    await seller.getByRole('button', { name: 'Konfirmasi kirim', exact: true }).click();
    const published = await data<Asset>(await submitResponse);
    expect(published.status).toBe('ACTIVE');
    await expect(guide).toContainText('4/4 langkah selesai');

    const buyerSession = await login(buyer, 'buyer1');
    const buyerHeaders = authHeaders(buyerSession);
    await buyer.goto('/rentals');
    const categoryCard = buyer.getByRole('button', { name: new RegExp(categoryName) });
    await expect(categoryCard).toBeVisible();
    await categoryCard.click();
    await buyer
      .getByPlaceholder('Cari layanan, seller, lokasi, atau kategori...')
      .fill(listingName);
    await buyer.locator('input[type="search"]').first().press('Enter');
    const listingCard = buyer.locator('article.listing-card').filter({ hasText: listingName });
    await expect(listingCard).toBeVisible();
    await expect(listingCard).toContainText('275.000');
    await capture(buyer, testInfo, 'buyer-new-category-catalog');
    await listingCard.getByRole('link', { name: 'Lihat detail' }).click();
    await expect(buyer.getByRole('heading', { name: listingName, exact: true })).toBeVisible();
    await buyer.getByRole('tab', { name: 'Spesifikasi' }).click();
    await expect(buyer.getByText('Tipe Studio', { exact: true })).toBeVisible();
    await expect(buyer.getByText('Kapasitas Tim', { exact: true })).toBeVisible();
    await expect(buyer.getByText('Fasilitas Utama', { exact: true })).toBeVisible();
    await capture(buyer, testInfo, 'buyer-new-category-detail');

    const [savedCategory, savedListing, slots, catalog] = await Promise.all([
      data<Category>(
        await admin.request.get(`${API}/categories/${category.id}`, { headers: adminHeaders }),
      ),
      data<Asset>(
        await seller.request.get(`${API}/assets/${listing.id}`, { headers: sellerHeaders }),
      ),
      data<PageResult<Availability>>(
        await seller.request.get(`${API}/assets/${listing.id}/availabilities?limit=100`, {
          headers: sellerHeaders,
        }),
      ),
      data<PageResult<Asset>>(
        await buyer.request.get(`${API}/assets?categoryId=${category.id}&limit=100`, {
          headers: buyerHeaders,
        }),
      ),
    ]);
    expect(savedCategory.attributes).toHaveLength(3);
    expect(savedCategory.attributes?.map((attribute) => attribute.id)).toEqual(
      expect.arrayContaining([studioType.id, teamCapacity.id, facilities.id]),
    );
    expect(savedListing.status).toBe('ACTIVE');
    expect(savedListing.attributeValues).toHaveLength(3);
    expect(slots.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'AVAILABLE', priceAmount: 275000 }),
      ]),
    );
    expect(catalog.items.some((asset) => asset.id === listing.id)).toBe(true);

    await data<MarketplaceConfig>(
      await admin.request.patch(`${API}/marketplace-config`, {
        headers: adminHeaders,
        data: { listingApprovalRequired: originalConfig.listingApprovalRequired },
      }),
    );
  } finally {
    if (listingId) {
      if (sellerAuthorization) {
        await seller.request.patch(`${API}/assets/${listingId}/archive`, {
          headers: { Authorization: sellerAuthorization },
        });
      }
    }
    await admin.close();
    await buyer.close();
  }
});
