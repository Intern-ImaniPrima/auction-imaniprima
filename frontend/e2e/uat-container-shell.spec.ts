import { expect, test } from '@playwright/test';

test('production container serves Angular routes, assets, and API proxy', async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const health = await request.get('/healthz');
  expect(health.status()).toBe(200);
  expect((await health.text()).trim()).toBe('ok');
  const ready = await request.get('/api/v1/health/ready');
  expect(ready.status()).toBe(200);
  expect((await ready.json()).data.status).toBe('ready');
  const unknown = await request.get('/api/v1/uat-nonexistent-endpoint');
  expect(unknown.status()).toBe(404);
  expect((await unknown.json()).success).toBe(false);
  const response = await page.goto('/auth');
  expect(response?.status()).toBe(200);
  const headers = response!.headers();
  expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['x-frame-options']).toBe('DENY');
  expect(headers['referrer-policy']).toBe('no-referrer');
  expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(headers['content-security-policy']).toContain("object-src 'none'");
  expect(headers['content-security-policy']).not.toContain('unsafe-eval');
  expect(headers['server']).not.toMatch(/nginx\//);
  const form = page.locator('form.auth-form');
  await expect(form.getByLabel('Email')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Masuk', exact: true })).toBeVisible();
  const assets = await page
    .locator('script[src], link[rel="stylesheet"]')
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute('src') || node.getAttribute('href')!),
    );
  expect(assets.length).toBeGreaterThan(1);
  for (const asset of assets) {
    const resource = await request.get(asset);
    expect(resource.status()).toBe(200);
    expect(resource.headers()['content-type']).not.toContain('text/html');
  }
  const route = await request.get('/buyer/rentals');
  expect(route.status()).toBe(200);
  expect(await route.text()).toContain('<app-root');
  expect(errors).toEqual([]);
});
