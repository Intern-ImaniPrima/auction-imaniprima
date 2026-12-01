import { expect, Page, Route, test } from '@playwright/test';

// Automatic captures stay off; policy screenshots explicitly mask password inputs.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const user = {
  id: 'fixture-security-buyer',
  name: 'Buyer Security Fixture',
  email: 'security-buyer@example.test',
  roles: ['BUYER'],
  status: 'ACTIVE',
  verificationStatus: 'VERIFIED',
  mfaEnabled: true,
};
const dataResponse = (data: unknown) => ({ success: true, message: 'Fixture', data });

async function accountFixture(
  page: Page,
  handlers: Record<string, (route: Route) => Promise<void>>,
) {
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    if (handlers[path]) return handlers[path](route);
    let data: unknown;
    if (path === '/auth/session')
      data = { user, tokens: { accessToken: 'nonsecret-account-fixture', tokenType: 'Bearer' } };
    else if (path === '/chat/unread-count') data = { unread: 0 };
    else if (path === '/health') data = { status: 'ok' };
    else if (path === '/wallet/me')
      data = { id: 'fixture-wallet', userId: user.id, balance: 100000, currency: 'IDR' };
    else if (
      path === '/notifications/me' ||
      path === '/categories' ||
      path === '/public/categories'
    )
      data = { items: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } };
    else if (path === '/rentals/catalog' || path === '/public/catalog')
      data = {
        items: [],
        meta: { page: 1, limit: 1, total: 0, totalPages: 0 },
        facets: { categoryCounts: {} },
      };
    else if (path === '/auth/email-verification/request') data = { sent: true };
    else throw new Error(`Unexpected account fixture request: ${path}`);
    await route.fulfill({ json: dataResponse(data) });
  });
  await page.routeWebSocket(/\/socket\.io\//, (socket) => {
    socket.onMessage((message) => {
      if (typeof message === 'string' && message.startsWith('40'))
        socket.send('40{"sid":"fixture-security-session"}');
    });
    socket.send(
      '0{"sid":"fixture-security-engine","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}',
    );
  });
}

test.describe('Account security browser boundaries', () => {
  for (const role of ['BUYER', 'VENDOR']) {
    test(`${role} registration uses eight characters, digits and symbols without displaying technical limits`, async ({
      page,
    }, testInfo) => {
      let registrations = 0;
      await accountFixture(page, {
        '/auth/session': async (route) => {
          await route.fulfill({ status: 401, json: { success: false, message: 'Guest fixture' } });
        },
        '/auth/register': async (route) => {
          registrations++;
          expect(route.request().postDataJSON()).toEqual({
            name: 'Policy Fixture',
            email: 'policy-fixture@example.test',
            password: 'Abcd12!?',
            role,
          });
          await route.fulfill({
            json: dataResponse({
              user: { ...user, name: 'Policy Fixture', roles: [role], mfaEnabled: false },
              tokens: { accessToken: 'nonsecret-policy-fixture', tokenType: 'Bearer' },
            }),
          });
        },
      });
      await page.goto('/auth');
      await page.getByRole('tab', { name: 'Daftar akun', exact: true }).click();
      await page.locator('#register-name').fill('Policy Fixture');
      await page.locator('#register-email').fill('policy-fixture@example.test');
      const option = page.locator('.role-options label').filter({
        has: page.locator(`input[type="radio"][value="${role}"]`),
      });
      await option.click();
      await expect(option.locator('input')).toBeChecked();
      const input = page.locator('#register-password');
      await expect(input).toHaveAttribute('placeholder', 'Minimal 8 karakter');
      const checklist = page.getByRole('list', { name: 'Syarat password' });
      await expect(checklist.locator('[data-met="false"]')).toHaveCount(3);
      for (const password of ['Abcd1!?', 'abcdefgh', 'abcdef12', 'abcdef!?', 'abcdef1 ']) {
        await input.fill(password);
        await page.getByRole('button', { name: 'Buat akun', exact: true }).click();
        await expect(checklist).toBeVisible();
        expect(await checklist.locator('[data-met="false"]').count()).toBeGreaterThan(0);
        expect(registrations).toBe(0);
      }
      await input.fill('a'.repeat(71) + '1!');
      await page.getByRole('button', { name: 'Buat akun', exact: true }).click();
      await expect(
        page.getByText('Password tidak dapat digunakan. Gunakan password lain.', { exact: true }),
      ).toBeVisible();
      expect(await page.locator('.auth-form').innerText()).not.toMatch(/72|maksimal|byte/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({
        path: testInfo.outputPath('password-policy-registration.png'),
        mask: [input],
        fullPage: true,
      });
      await input.fill('Abcd12!?');
      await expect(checklist.locator('[data-met="true"]')).toHaveCount(3);
      await expect(input).toBeFocused();
      await page.screenshot({
        path: testInfo.outputPath('password-checklist-registration.png'),
        mask: [input],
        fullPage: true,
      });
      await page.getByRole('button', { name: 'Buat akun', exact: true }).click();
      await expect(page).toHaveURL(/\/account\/email-verification$/);
      expect(registrations).toBe(1);
    });
  }

  test('reset form rejects invalid composition and accepts an eight-character password', async ({
    page,
  }, testInfo) => {
    let resets = 0;
    await accountFixture(page, {
      '/auth/password/reset': async (route) => {
        resets++;
        expect(route.request().postDataJSON()).toEqual({
          token: 't'.repeat(64),
          password: 'Abcd12!?',
        });
        await route.fulfill({ json: dataResponse({ reset: true }) });
      },
    });
    await page.goto(`/auth/reset-password?token=${'t'.repeat(64)}`);
    const input = page.getByLabel('Password baru', { exact: true });
    const confirmation = page.getByLabel('Konfirmasi password', { exact: true });
    await expect(input).toHaveAttribute('placeholder', 'Minimal 8 karakter');
    const checklist = page.getByRole('list', { name: 'Syarat password' });
    await expect(checklist.locator('[data-met="false"]')).toHaveCount(3);
    for (const password of ['Abcd1!?', 'abcdefgh', 'abcdef12', 'abcdef!?', 'abcdef1 ']) {
      await input.fill(password);
      await confirmation.fill(password);
      await page.getByRole('button', { name: 'Perbarui password', exact: true }).click();
      await expect(checklist).toBeVisible();
      expect(await checklist.locator('[data-met="false"]').count()).toBeGreaterThan(0);
      expect(resets).toBe(0);
    }
    await input.fill('a'.repeat(71) + '1!');
    await confirmation.fill('a'.repeat(71) + '1!');
    await page.getByRole('button', { name: 'Perbarui password', exact: true }).click();
    await expect(
      page.getByText('Password tidak dapat digunakan. Gunakan password lain.', { exact: true }),
    ).toBeVisible();
    expect(await page.locator('.access-form').innerText()).not.toMatch(/72|maksimal|byte/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: testInfo.outputPath('password-policy-reset.png'),
      mask: [input, confirmation],
      fullPage: true,
    });
    await input.fill('Abcd12!?');
    await expect(checklist.locator('[data-met="true"]')).toHaveCount(3);
    await expect(input).toBeFocused();
    await page.screenshot({
      path: testInfo.outputPath('password-checklist-reset.png'),
      mask: [input, confirmation],
      fullPage: true,
    });
    await confirmation.fill('Abcd12!?');
    await page.getByRole('button', { name: 'Perbarui password', exact: true }).click();
    await expect(page.getByText(/^Password berhasil diperbarui\./)).toBeVisible();
    expect(resets).toBe(1);
  });

  for (const status of [401, 503]) {
    test(`confirmed password reset ends the local session when logout returns ${status}`, async ({
      page,
    }) => {
      let resets = 0;
      let logouts = 0;
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const password = 'public-reset-passphrase1!';
      const token = 't'.repeat(64);
      await accountFixture(page, {
        '/auth/password/reset': async (route) => {
          resets++;
          expect(route.request().postDataJSON()).toEqual({ token, password });
          await route.fulfill({ json: dataResponse({ reset: true }) });
        },
        '/auth/logout': async (route) => {
          logouts++;
          await route.fulfill({
            status,
            json: { success: false, message: 'private-logout-fixture' },
          });
        },
      });
      await page.goto('/notifications');
      await expect(
        page.getByRole('heading', { name: 'Pusat Notifikasi', exact: true }),
      ).toBeVisible();
      const header = page.locator(
        (page.viewportSize()?.width ?? 1280) <= 760 ? '.mobile-app-bar' : '.marketplace-header',
      );
      await expect(header).toBeVisible();
      // Keep the authenticated in-memory session while exercising a public recovery route.
      await page.evaluate((path) => {
        history.pushState(null, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, `/auth/reset-password?token=${token}`);
      await page.getByLabel('Password baru', { exact: true }).fill(password);
      await page.getByLabel('Konfirmasi password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Perbarui password', exact: true }).click();
      await expect.poll(() => resets).toBe(1);
      await expect.poll(() => logouts).toBe(1);
      await expect(page.getByText('Sesi lokal telah ditutup', { exact: false })).toBeVisible();
      await expect(page.getByText('Password berhasil diperbarui.', { exact: false })).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Perbarui password', exact: true }),
      ).toHaveCount(0);
      expect(
        await page.evaluate(() =>
          [
            'auction_access_token',
            'auction_refresh_token',
            'auction_session_user',
            'auction_session_mode',
          ].map((key) => localStorage.getItem(key)),
        ),
      ).toEqual([null, null, null, null]);
      await expect(page.locator('body')).not.toContainText('private-logout-fixture');
      await page.getByRole('link', { name: 'Masuk dengan password baru' }).click();
      await expect(page).toHaveURL(/\/auth$/);
      await expect(page.locator('#login-email')).toBeVisible();
      await expect(page.locator('.buyer-shell')).toHaveCount(0);
      expect(resets).toBe(1);
      expect(logouts).toBe(1);
      expect(errors).toEqual([]);
    });
  }

  test('downloads recovery codes with a real Blob and revokes its object URL', async ({ page }) => {
    const codes = ['11111111-22222222-33333333-44444444', '55555555-66666666-77777777-88888888'];
    let changes = 0;
    await page.addInitScript(() => {
      const create = URL.createObjectURL.bind(URL);
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = (object) => {
        const url = create(object);
        if (object instanceof Blob && object.type === 'text/plain;charset=utf-8')
          document.documentElement.setAttribute('data-qa-recovery-url', url);
        return url;
      };
      URL.revokeObjectURL = (url) => {
        revoke(url);
        if (url === document.documentElement.getAttribute('data-qa-recovery-url'))
          document.documentElement.setAttribute('data-qa-recovery-revoked', 'true');
      };
    });
    await accountFixture(page, {
      '/auth/mfa': async (route) => {
        await route.fulfill({
          json: dataResponse({ enabled: true, required: false, recoveryCodesRemaining: 2 }),
        });
      },
      '/auth/mfa/recovery-codes': async (route) => {
        changes++;
        expect(route.request().postDataJSON()).toEqual({
          password: 'public-unit-passphrase',
          code: '123456',
        });
        await route.fulfill({ json: dataResponse({ enabled: true, user, recoveryCodes: codes }) });
      },
    });
    await page.goto('/account/security');
    await page.getByRole('button', { name: 'Ganti kode pemulihan', exact: true }).click();
    await page.locator('#mfa-change-password').fill('public-unit-passphrase');
    await page.locator('#mfa-change-code').fill('123456');
    await page.getByRole('button', { name: 'Konfirmasi', exact: true }).click();
    await expect(page.locator('.recovery-codes code')).toHaveCount(2);
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Unduh kode', exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('imani-marketplace-recovery-codes.txt');
    const stream = await download.createReadStream();
    expect(stream).not.toBeNull();
    const chunks: Buffer[] = [];
    for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString('utf8')).toBe(codes.join('\n') + '\n');
    await expect(page.locator('html')).toHaveAttribute('data-qa-recovery-revoked', 'true');
    await expect(page.locator('.recovery-codes code')).toHaveCount(2);
    expect(
      await page.evaluate(
        (values) =>
          Object.values(localStorage).some((value) => values.some((code) => value.includes(code))),
        codes,
      ),
    ).toBe(false);
    await page.getByRole('button', { name: 'Saya sudah menyimpan kode', exact: true }).click();
    await expect(page.locator('.recovery-codes')).toHaveCount(0);
    await expect(
      page.getByRole('link', { name: 'Kembali ke aktivitas', exact: false }),
    ).toBeVisible();
    expect(changes).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });
});
