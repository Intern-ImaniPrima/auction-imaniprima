module.exports = {
  testEnvironment: 'node',
  setupFiles: ['<rootDir>/integration-tests/support/assert-database.js'],
  testMatch: ['**/integration-tests/**/*.test.js'],
  testTimeout: 30_000
};
