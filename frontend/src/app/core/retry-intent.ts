/** Keep an uncertain write's identity until success or an explicit change of its payload. */
export class RetryIntent {
  private signature: string | null = null;
  private key: string | null = null;

  forPayload(payload: unknown): string {
    const signature = JSON.stringify(payload);
    if (!this.key || this.signature !== signature) {
      this.key = crypto.randomUUID();
      this.signature = signature;
    }
    return this.key;
  }

  clear(): void {
    this.key = null;
    this.signature = null;
  }
}
