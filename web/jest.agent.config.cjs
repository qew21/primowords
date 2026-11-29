module.exports = {
  rootDir: '..',
  roots: ['<rootDir>/client/agent'],
  testMatch: ['**/__tests__/**/*.test.ts'],
  testEnvironment: 'node',
  transform: {
    '^.+\\.ts$': ['<rootDir>/web/node_modules/ts-jest', {
      tsconfig: {
        target: 'ES2022',
        strict: true,
        types: ['jest'],
        typeRoots: ['web/node_modules/@types'],
      },
    }],
  },
};
