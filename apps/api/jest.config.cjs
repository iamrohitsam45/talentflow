/** Integration tests run against a real MongoDB replica set, because transactions and unique indexes are part of the behaviour. */
module.exports = {
  testEnvironment: 'node',
  rootDir: '../..',
  roots: ['<rootDir>/apps/api', '<rootDir>/packages/server-core'],
  testMatch: ['<rootDir>/apps/api/test/*.test.ts'],
  transform: { '\\.[mc]?[jt]s$': '<rootDir>/apps/api/jest.transform.cjs' },
  transformIgnorePatterns: [],
  collectCoverageFrom: [
    '<rootDir>/apps/api/src/**/*.ts',
    '<rootDir>/packages/server-core/src/**/*.ts',
    '!**/main.ts',
    '!**/index.ts',
  ],
  coverageDirectory: '<rootDir>/coverage/api',
  coverageReporters: ['text-summary', 'lcov', 'json-summary'],
  coverageProvider: 'v8',
  testTimeout: 30_000,
};
