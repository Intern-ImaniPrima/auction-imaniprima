const crypto = require('node:crypto');
const { createPasswordPolicy } = require('../password-policy.service');

const config = {
  nodeEnv: 'production',
  deploymentProfile: 'public',
  passwordBreachProvider: 'hibp',
  passwordBreachTimeoutMs: 100
};
const password = 'an unrelated long test passphrase';
const digest = crypto.createHash('sha1').update(password).digest('hex').toUpperCase();
describe('New-password security screening', () => {
  it.each(['passwordpassword', 'PASSWORD123456789', 'ImaniPrima@2026', 'a'.repeat(64)])(
    'rejects local common or demo passwords without an external request',
    async (value) => {
      const fetch = jest.fn();
      await expect(createPasswordPolicy(config, fetch).assertNewPassword(value)).rejects.toMatchObject({
        statusCode: 400
      });
      expect(fetch).not.toHaveBeenCalled();
    }
  );
  it('sends only the hash prefix and requests padding; compares the full suffix locally', async () => {
    const fetch = jest.fn().mockResolvedValue(new Response(`${digest.slice(5)}:12\r\n${'0'.repeat(35)}:0`));
    await expect(createPasswordPolicy(config, fetch).assertNewPassword(password)).rejects.toMatchObject({
      statusCode: 400
    });
    expect(fetch).toHaveBeenCalledWith(
      `https://api.pwnedpasswords.com/range/${digest.slice(0, 5)}`,
      expect.objectContaining({
        headers: expect.objectContaining({ 'Add-Padding': 'true' }),
        redirect: 'error'
      })
    );
    const [url, options] = fetch.mock.calls[0];
    expect(JSON.stringify({ url, options })).not.toContain(password);
    expect(JSON.stringify({ url, options })).not.toContain(digest);
  });
  it('ignores zero-count padded entries, and allows an absent suffix', async () => {
    for (const body of [`${digest.slice(5)}:0`, `${'0'.repeat(35)}:5`]) {
      await expect(
        createPasswordPolicy(config, jest.fn().mockResolvedValue(new Response(body))).assertNewPassword(
          password
        )
      ).resolves.toBeUndefined();
    }
  });
  it.each([
    '',
    'invalid response',
    `${'a'.repeat(35)}:1`,
    `${'A'.repeat(35)}:-1`,
    'A'.repeat(512 * 1024 + 1)
  ])('fails closed for malformed or excessive responses', async (body) => {
    await expect(
      createPasswordPolicy(config, jest.fn().mockResolvedValue(new Response(body))).assertNewPassword(
        password
      )
    ).rejects.toMatchObject({ statusCode: 503 });
  });
  it('fails closed for HTTP failure or network errors', async () => {
    for (const fetch of [
      jest.fn().mockResolvedValue(new Response('failure', { status: 503 })),
      jest.fn().mockRejectedValue(new Error('TLS failure'))
    ]) {
      await expect(createPasswordPolicy(config, fetch).assertNewPassword(password)).rejects.toMatchObject({
        statusCode: 503
      });
    }
  });
  it('aborts a hung request and releases concurrency capacity', async () => {
    const fetch = jest.fn(
      (url, { signal }) =>
        new Promise((resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true })
        )
    );
    const policy = createPasswordPolicy(config, fetch);
    const pending = Array.from({ length: 4 }, () =>
      expect(policy.assertNewPassword(password)).rejects.toMatchObject({ statusCode: 503 })
    );
    await expect(policy.assertNewPassword(password)).rejects.toMatchObject({ statusCode: 503 });
    await Promise.all(pending);
    await expect(policy.assertNewPassword(password)).rejects.toMatchObject({ statusCode: 503 });
    expect(fetch).toHaveBeenCalledTimes(5);
  });
  it('local screening is not a public-production bypass', async () => {
    await expect(
      createPasswordPolicy({ ...config, passwordBreachProvider: 'local' }).assertNewPassword(password)
    ).rejects.toMatchObject({ statusCode: 503 });
    await expect(
      createPasswordPolicy({ ...config, nodeEnv: 'test', passwordBreachProvider: 'local' }).assertNewPassword(
        password
      )
    ).resolves.toBeUndefined();
  });
});
