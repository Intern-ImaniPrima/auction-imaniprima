const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

function templates(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? templates(file) : file.endsWith('.html') ? [file] : [];
  });
}

test('monetary templates do not silently round valid fractional amounts to whole units', () => {
  const root = path.resolve(__dirname, '../src/app');
  const violations = [];
  for (const file of templates(root)) {
    const content = fs.readFileSync(file, 'utf8');
    for (const expression of content.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
      if (
        /amount|price|budget|balance/i.test(expression[1]) &&
        /\|\s*(?:number|currency)\s*:/.test(expression[1]) &&
        /'1\.0-0'/.test(expression[1])
      )
        violations.push(path.relative(root, file) + ': ' + expression[1].trim());
    }
  }
  assert.deepEqual(violations, []);
});
