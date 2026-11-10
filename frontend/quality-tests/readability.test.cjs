const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

test('shared screen typography keeps body/controls at 16px and captions at least 14px', () => {
  const source = fs.readFileSync(path.join(root, 'src/app/shared/styles/_tokens.scss'), 'utf8');
  const scale = Object.fromEntries(
    [...source.matchAll(/--text-([a-z0-9]+):\s*(\d+)px/g)].map((match) => [
      match[1],
      Number(match[2]),
    ]),
  );
  for (const name of ['sm', 'md', 'base']) assert.equal(scale[name], 16, name);
  assert.ok(scale.xs >= 14);
  assert.equal(scale['3xl'], 28);
  assert.equal(scale['4xl'], 32);
});

test('interface font sizes do not change continuously with viewport width', () => {
  function inspect(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) inspect(file);
      else if (/\.(scss|ts)$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)) {
        const source = fs.readFileSync(file, 'utf8');
        assert.doesNotMatch(source, /font-size\s*:[^;]*(?:vw|vh|vmin|vmax)\b/, file);
      }
    }
  }
  inspect(path.join(root, 'src'));
});
