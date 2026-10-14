const assert = require('node:assert/strict');
const sharp = require('sharp');

const env = require('../src/config/env');
const scanner = require('../src/utils/upload-scanner');
const files = require('../src/utils/file-storage');
const storage = require('../src/utils/storage/object-storage');

async function main() {
  assert.equal(env.nodeEnv, 'production');
  assert.equal(env.deploymentProfile, 'local-uat', 'Smoke writes are restricted to local UAT');
  assert.equal(env.uploadScanProvider, 'clamav', 'Real antivirus is required; no test bypass');
  assert.equal(env.s3Bucket, 'auction-imaniprima-uat');
  assert.equal((await scanner.checkHealth()).status, 'ok');
  const cleanup = [];
  try {
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF');
    for (const method of ['saveVerificationDocument', 'saveFulfillmentEvidence']) {
      const saved = await files[method]({
        originalname: 'security-smoke.pdf',
        mimetype: 'application/pdf',
        buffer: pdf,
        size: pdf.length
      });
      cleanup.push(saved.storageUrl);
      assert.deepEqual(await storage.readObject(saved.storageUrl), pdf);
    }
    const image = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#248477' } })
      .png()
      .toBuffer();
    const savedImage = await files.saveListingImage({
      originalname: 'security-smoke.png',
      mimetype: 'image/png',
      buffer: image,
      size: image.length
    });
    cleanup.push(savedImage.storageUrl, savedImage.thumbnailStorageUrl);
    assert.equal((await sharp(await storage.readObject(savedImage.storageUrl)).metadata()).format, 'webp');
    // EICAR is a benign, standard antivirus test signature, not executable malware.
    const eicar = Buffer.from(
      'WDVPIVAlQEFQWzRcUFpYNTQoUF4pN0NDKTd9JEVJQ0FSLVNUQU5EQVJELUFOVElWSVJVUy1URVNULUZJTEUhJEgrSCo=',
      'base64'
    );
    await assert.rejects(scanner.scan(eicar), {
      statusCode: 400,
      message: 'Uploaded file did not pass security scanning'
    });
    process.stdout.write(
      'UPLOAD_SECURITY=PASS (real ClamAV detects standard EICAR; clean verification, fulfillment and listing files round-trip)\n'
    );
  } finally {
    for (const url of cleanup) await storage.deleteObject(url);
    for (const url of cleanup) assert.equal(await storage.statObject(url), null);
    process.stdout.write('SMOKE_FILES_CLEANED=PASS\n');
  }
}
main().catch(() => {
  process.stderr.write('UPLOAD_SECURITY=FAIL. Do not approve production.\n');
  process.exitCode = 1;
});
