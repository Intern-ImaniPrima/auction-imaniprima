const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const app = path.resolve(__dirname, '../src/app');
const USE = /<svg\b[^>]*?\sicon([A-Z][A-Za-z0-9]*)\b/g;
// The always-loaded shell draws its icons through ShellIcon instead of AppIcon, so the data of
// every icon in the app stays out of the initial bundle.
const SHELL = [
  ['app.html', 'app.ts'],
  [
    'shared/mobile-navigation/mobile-navigation.html',
    'shared/mobile-navigation/mobile-navigation.ts',
  ],
  ['shared/category-menu/category-menu.html', 'shared/category-menu/category-menu.ts'],
  ['shared/feedback/toast-host.ts', 'shared/feedback/toast-host.ts'],
];

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.(html|ts)$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name) ? [file] : [];
  });
}

const read = (file) => fs.readFileSync(file, 'utf8');
const usedIcons = (text) => [...text.matchAll(USE)].map(([, name]) => name);
const generated = (data, name) =>
  data.includes(`svg[icon${name}]`) && data.includes(`  ${name.toLowerCase()}: {`);

test('every shell icon is generated, so none renders empty', () => {
  const data = read(path.join(app, 'shared/shell-icon/shell-icon-data.ts'));
  const missing = SHELL.flatMap(([template]) =>
    usedIcons(read(path.join(app, template)))
      .filter((name) => !generated(data, name))
      .map((name) => `${template}: icon${name}`),
  );
  assert.deepEqual(missing, [], 'Run `npm run icons` again for these icons.');
});

test('shell components do not import AppIcon', () => {
  for (const [, component] of SHELL) {
    const text = read(path.join(app, component));
    assert.ok(!text.includes('/icon/icon'), `${component} imports AppIcon`);
  }
});

test('every page icon is generated and its component imports AppIcon', () => {
  const data = read(path.join(app, 'shared/icon/icon-data.ts'));
  const shell = new Set(SHELL.map(([template]) => path.join(app, template)));
  const problems = [];
  for (const file of sources(app)) {
    if (shell.has(file)) continue;
    const names = usedIcons(read(file));
    if (!names.length) continue;
    const component = file.endsWith('.html') ? file.replace(/\.html$/, '.ts') : file;
    const relative = path.relative(app, file);
    if (!fs.existsSync(component) || !/\bAppIcon\b/.test(read(component))) {
      problems.push(`${relative}: component does not import AppIcon`);
    }
    for (const name of names.filter((icon) => !generated(data, icon))) {
      problems.push(`${relative}: icon${name} is not generated`);
    }
  }
  assert.deepEqual(problems, []);
});

test('no source imports the replaced lucide package', () => {
  const offenders = sources(app).filter((file) => read(file).includes('@lucide/angular'));
  assert.deepEqual(offenders, []);
});
