const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const { ESLint } = require('eslint');

const root = path.resolve(__dirname, '..');
const eslint = new ESLint({ cwd: root });
const filename = path.join(root, 'src/main.ts');

test('Production TypeScript enables typed promise rules as errors', async () => {
  const config = await eslint.calculateConfigForFile(filename);
  assert.equal(config.languageOptions.parserOptions.projectService, true);
  assert.equal(config.rules['@typescript-eslint/no-floating-promises'][0], 2);
  assert.equal(config.rules['@typescript-eslint/no-misused-promises'][0], 2);
});

test('Unit and E2E tests keep their existing syntax-only lint scope', async () => {
  for (const name of ['src/app/app.spec.ts', 'e2e/auth-recovery.spec.ts']) {
    const config = await eslint.calculateConfigForFile(path.join(root, name));
    assert.ok(!config.languageOptions.parserOptions.projectService);
    assert.ok(!config.rules['@typescript-eslint/no-floating-promises']);
  }
});

test('Floating promises are rejected using actual TypeScript type information', async () => {
  const [result] = await eslint.lintText('export function probe(): void { Promise.resolve(1); }', {
    filePath: filename,
  });
  assert.ok(
    result.messages.some(
      (message) =>
        message.ruleId === '@typescript-eslint/no-floating-promises' && message.severity === 2,
    ),
  );
});

test('Async callback passed to a void-returning API is rejected', async () => {
  const [result] = await eslint.lintText(
    'export function probe(): void { [1].forEach(async () => { await Promise.resolve(1); }); }',
    { filePath: filename },
  );
  assert.ok(
    result.messages.some(
      (message) =>
        message.ruleId === '@typescript-eslint/no-misused-promises' && message.severity === 2,
    ),
  );
});

test('Awaited promises and explicit rejection handlers pass', async () => {
  for (const source of [
    'export async function probe(): Promise<void> { await Promise.resolve(1); }',
    'export function probe(): void { Promise.resolve(1).catch(() => undefined); }',
    'export function probe(): void { Promise.resolve(1).then(() => undefined, () => undefined); }',
  ]) {
    const [result] = await eslint.lintText(source, { filePath: filename });
    assert.equal(result.errorCount, 0, JSON.stringify(result.messages));
  }
});

test('Explicit void remains permitted but is not a rejection handler', async () => {
  const [result] = await eslint.lintText(
    'export function probe(): void { void Promise.resolve(1); }',
    { filePath: filename },
  );
  assert.equal(result.errorCount, 0, JSON.stringify(result.messages));
});
