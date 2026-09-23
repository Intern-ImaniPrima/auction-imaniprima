import fs from 'node:fs/promises';
import path from 'node:path';

interface CaptureEntry {
  id: string;
  label: string;
  role: string;
  route: string;
  sourceUrl: string;
  viewport: string;
  image: string;
  width: number;
  height: number;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function galleryHtml(entries: CaptureEntry[]): string {
  const cards = entries
    .map(
      (entry) => `
        <article class="screen-card" data-role="${escapeHtml(entry.role)}" data-viewport="${escapeHtml(entry.viewport)}">
          <a class="preview" href="${escapeHtml(entry.image)}" target="_blank" rel="noreferrer">
            <img src="${escapeHtml(entry.image)}" alt="${escapeHtml(entry.label)}" loading="lazy">
          </a>
          <div class="meta">
            <span>${escapeHtml(entry.viewport)} · ${escapeHtml(entry.role)}</span>
            <h2>${escapeHtml(entry.label)}</h2>
            <code>${escapeHtml(entry.route)}</code>
            <small>${entry.width} × ${entry.height}px</small>
          </div>
        </article>`,
    )
    .join('');

  return `<!doctype html>
<html lang="id">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Imani Marketplace - Figma Capture Review</title>
    <style>
      :root { color-scheme: light; font-family: Inter, Arial, sans-serif; color: #17202a; background: #eef1f4; }
      * { box-sizing: border-box; }
      body { margin: 0; }
      header { position: sticky; top: 0; z-index: 2; padding: 20px 28px; background: #ffffff; border-bottom: 1px solid #d6dce2; }
      h1 { margin: 0; font-size: 22px; }
      header p { margin: 6px 0 0; color: #596573; }
      main { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 18px; padding: 24px; }
      .screen-card { min-width: 0; overflow: hidden; background: #ffffff; border: 1px solid #d6dce2; border-radius: 6px; }
      .preview { display: block; height: 320px; overflow: auto; background: #f6f7f8; border-bottom: 1px solid #d6dce2; }
      img { display: block; width: 100%; height: auto; }
      .meta { display: grid; gap: 7px; padding: 16px; }
      .meta span { color: #00796b; font-size: 12px; font-weight: 700; text-transform: uppercase; }
      h2 { margin: 0; font-size: 16px; }
      code { overflow-wrap: anywhere; color: #46515d; }
      small { color: #6c7680; }
    </style>
  </head>
  <body>
    <header>
      <h1>Imani Marketplace - Figma Capture Review</h1>
      <p>${entries.length} layar desktop dan mobile. Klik preview untuk membuka resolusi penuh.</p>
    </header>
    <main>${cards}</main>
  </body>
</html>
`;
}

export default async function globalTeardown(): Promise<void> {
  const outputRoot = path.resolve(process.cwd(), 'figma-captures');
  const manifestDirectory = path.join(outputRoot, 'manifests');
  let manifestFiles: string[] = [];

  try {
    manifestFiles = (await fs.readdir(manifestDirectory)).filter((name) => name.endsWith('.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  const entries = (
    await Promise.all(
      manifestFiles.map(async (name) => {
        const content = await fs.readFile(path.join(manifestDirectory, name), 'utf8');
        return JSON.parse(content) as CaptureEntry[];
      }),
    )
  )
    .flat()
    .sort((left, right) =>
      left.id === right.id
        ? left.viewport.localeCompare(right.viewport)
        : left.id.localeCompare(right.id),
    );

  await Promise.all([
    fs.writeFile(
      path.join(outputRoot, 'manifest.json'),
      `${JSON.stringify({ generatedAt: new Date().toISOString(), screens: entries }, null, 2)}\n`,
      'utf8',
    ),
    fs.writeFile(path.join(outputRoot, 'index.html'), galleryHtml(entries), 'utf8'),
  ]);
}
