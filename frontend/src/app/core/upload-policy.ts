import { Injectable, signal } from '@angular/core';
import { environment } from '../../environments/environment';

interface UploadLimit {
  maxSizeBytes: number;
  maxFiles?: number;
}
interface UploadLimits {
  verification: UploadLimit;
  evidence: UploadLimit;
  listing: UploadLimit;
}

@Injectable({ providedIn: 'root' })
export class UploadPolicy {
  readonly limits = signal<UploadLimits>({
    verification: { maxSizeBytes: 5 * 1024 * 1024 },
    evidence: { maxSizeBytes: 10 * 1024 * 1024, maxFiles: 5 },
    listing: { maxSizeBytes: 5 * 1024 * 1024, maxFiles: 8 },
  });
  private loading: Promise<void> | null = null;

  load(): Promise<void> {
    return (this.loading ??= this.fetchLimits().then((loaded) => {
      if (!loaded) this.loading = null;
    }));
  }

  sizeLabel(kind: keyof UploadLimits): string {
    return `${Number((this.limits()[kind].maxSizeBytes / 1024 / 1024).toFixed(2))} MB`;
  }

  private async fetchLimits(): Promise<boolean> {
    try {
      const response = await fetch(`${environment.apiBaseUrl}/meta/upload-policy`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error('Upload policy unavailable');
      const { data } = await response.json();
      for (const kind of ['verification', 'evidence', 'listing'] as const) {
        if (
          !Number.isSafeInteger(data?.[kind]?.maxSizeBytes) ||
          data[kind].maxSizeBytes < 1 ||
          (kind !== 'verification' &&
            (!Number.isSafeInteger(data[kind].maxFiles) || data[kind].maxFiles < 1))
        ) {
          throw new Error('Invalid upload policy');
        }
      }
      this.limits.set(data);
      return true;
    } catch {
      // Keep the installation defaults offline; a later visit retries. The API enforces its limits.
      return false;
    }
  }
}
