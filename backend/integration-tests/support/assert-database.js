const { assertFixtureDatabase } = require('./fixture-roles');

// Fail before test files can create or clean up fixtures.
assertFixtureDatabase();
