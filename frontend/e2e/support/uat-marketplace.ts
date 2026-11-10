import { APIRequestContext, APIResponse, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Asset, AuthData, Category } from '../../src/app/core/models';

export const UAT_API = process.env['E2E_API_BASE_URL'] || 'http://127.0.0.1:4402/api/v1';
const target = new URL(UAT_API);
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.port !== '4402') {
  throw new Error('Live marketplace writes require the isolated UAT container on port 4402.');
}
const PASSWORD = 'ImaniPrima@2026';
export const headers = (session: AuthData) => ({
  Authorization: `Bearer ${session.tokens.accessToken}`,
});

export async function data<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), `HTTP ${response.status()} ${response.url()}`).toBeTruthy();
  return (await response.json()).data as T;
}

export async function login(request: APIRequestContext, account: string): Promise<AuthData> {
  return data<AuthData>(
    await request.post(`${UAT_API}/auth/login`, {
      data: { email: `${account}@imaniprima.local`, password: PASSWORD },
    }),
  );
}

export async function buyerLogin(page: Page): Promise<AuthData> {
  await page.goto('/auth');
  await page.getByLabel('Email', { exact: true }).fill('buyer1@imaniprima.local');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  const response = page.waitForResponse(
    (item) => item.url() === `${UAT_API}/auth/login` && item.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Masuk', exact: true }).click();
  const session = await data<AuthData>(await response);
  await expect(page).toHaveURL(/\/beranda$/);
  return session;
}

export async function createActiveListing(
  request: APIRequestContext,
  seller: AuthData,
  admin: AuthData,
  category: Category,
  marker: string,
  values: Record<string, string | number>,
  photo: string,
): Promise<Asset> {
  const listing = await data<Asset>(
    await request.post(`${UAT_API}/assets`, {
      headers: headers(seller),
      data: {
        categoryId: category.id,
        assetType: 'OTHER',
        name: marker,
        baseLocation: 'Jakarta',
        description: 'Fixture UAT sintetis; bukan layanan komersial.',
        attributeValues: category
          .attributes!.filter((item) => item.isActive !== false && item.isRequired)
          .map((item) => ({ categoryAttributeId: item.id, value: values[item.label] })),
      },
    }),
  );
  await data(
    await request.post(`${UAT_API}/assets/${listing.id}/media`, {
      headers: headers(seller),
      multipart: {
        image: {
          name: photo,
          mimeType: 'image/jpeg',
          buffer: readFileSync(resolve('public/images/marketplace', photo)),
        },
      },
    }),
  );
  const submitted = await data<Asset>(
    await request.patch(`${UAT_API}/assets/${listing.id}/submit`, { headers: headers(seller) }),
  );
  if (submitted.status === 'ACTIVE') return submitted;
  expect(submitted.status).toBe('PENDING_APPROVAL');
  const approved = await data<Asset>(
    await request.patch(`${UAT_API}/assets/${listing.id}/review`, {
      headers: headers(admin),
      data: {
        decision: 'APPROVE',
        reviewNote: 'Listing sintetis untuk acceptance lintas kategori.',
      },
    }),
  );
  expect(approved.status).toBe('ACTIVE');
  return approved;
}
