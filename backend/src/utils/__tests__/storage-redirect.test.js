const { validateStorageRedirect } = require('../storage-redirect');
const config = {
  nodeEnv: 'production',
  deploymentProfile: 'public',
  s3PublicEndpoint: 'https://storage.example'
};
describe('Storage redirect allowlist', () => {
  it('preserves signed query strings on the exact configured origin', () => {
    const url = 'https://storage.example/bucket/image.webp?X-Amz-Signature=example';
    expect(validateStorageRedirect(url, config)).toBe(url);
  });
  it.each([
    'https://attacker.test/a',
    'https://storage.example.attacker.test/a',
    'https://storage.example@attacker.test/a',
    'https://user:password@storage.example/a',
    'javascript:alert(1)',
    'http://storage.example/a',
    '//storage.example/a',
    'https://storage.example/a#fragment'
  ])('rejects an untrusted destination %s', (url) => {
    expect(() => validateStorageRedirect(url, config)).toThrow();
  });
  it('permits explicit loopback HTTP for UAT but not public production', () => {
    const local = { ...config, s3PublicEndpoint: 'http://127.0.0.1:9100' };
    expect(() => validateStorageRedirect('http://127.0.0.1:9100/bucket/a', local)).toThrow();
    expect(
      validateStorageRedirect('http://127.0.0.1:9100/bucket/a', { ...local, deploymentProfile: 'local-uat' })
    ).toBe('http://127.0.0.1:9100/bucket/a');
  });
  it('supports AWS S3 regional endpoints without allowing other buckets', () => {
    const aws = {
      ...config,
      s3PublicEndpoint: null,
      s3Bucket: 'company-private',
      s3Region: 'ap-southeast-1'
    };
    expect(
      validateStorageRedirect('https://company-private.s3.ap-southeast-1.amazonaws.com/a', aws)
    ).toContain('company-private.s3');
    expect(() =>
      validateStorageRedirect('https://attacker.s3.ap-southeast-1.amazonaws.com/a', aws)
    ).toThrow();
  });
});
