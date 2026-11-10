const { createCjsPreset } = require('jest-preset-angular/presets');

module.exports = {
  ...createCjsPreset({ tsconfig: '<rootDir>/tsconfig.jest.json' }),
  roots: ['<rootDir>/src'],
  testMatch: ['**/src/**/*.spec.ts'],
  // OpenLayers and its geometry helpers ship ES modules only.
  transformIgnorePatterns: ['node_modules/(?!(ol|rbush|quickselect|earcut|pbf)/|.*\.mjs$)'],
  modulePathIgnorePatterns: ['<rootDir>/test-results/', '<rootDir>/dist/'],
  setupFilesAfterEnv: ['<rootDir>/quality-tests/jest-setup.ts'],
  restoreMocks: true,
  clearMocks: true,
  cacheDirectory: '<rootDir>/test-results/jest-cache',
  coverageDirectory: '<rootDir>/test-results/jest-coverage',
  collectCoverageFrom: ['src/app/**/*.ts', '!src/app/**/*.spec.ts', '!src/app/core/models.ts'],
  coverageReporters: ['text-summary', 'json-summary', 'lcov'],
};
