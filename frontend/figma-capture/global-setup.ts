import fs from 'node:fs/promises';
import path from 'node:path';

export default async function globalSetup(): Promise<void> {
  const outputRoot = path.resolve(process.cwd(), 'figma-captures');

  await fs.rm(outputRoot, { recursive: true, force: true });
  await Promise.all([
    fs.mkdir(path.join(outputRoot, 'desktop'), { recursive: true }),
    fs.mkdir(path.join(outputRoot, 'mobile'), { recursive: true }),
    fs.mkdir(path.join(outputRoot, 'manifests'), { recursive: true }),
    fs.mkdir(path.join(outputRoot, 'test-artifacts'), { recursive: true }),
  ]);
}
