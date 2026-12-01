import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { TestBed } from '@angular/core/testing';
import { UploadPolicy } from './upload-policy';

describe('UploadPolicy', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    TestBed.resetTestingModule();
  });
  it('loads configured limits once and retries after an unavailable response', async () => {
    const data = {
      verification: { maxSizeBytes: 1024 * 1024 },
      evidence: { maxFiles: 2, maxSizeBytes: 2097152 },
      listing: { maxFiles: 12, maxSizeBytes: 8388608 },
    };
    const original = globalThis.fetch;
    const fetchMock = jest
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ ok: true, json: async () => ({ data }) } as Response);
    globalThis.fetch = fetchMock;
    try {
      const policy = TestBed.inject(UploadPolicy);
      await policy.load();
      expect(policy.limits().listing.maxFiles).toBe(8);
      await policy.load();
      expect(policy.limits()).toEqual(data);
      expect(policy.sizeLabel('listing')).toBe('8 MB');
      await policy.load();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      globalThis.fetch = original;
    }
  });
});
