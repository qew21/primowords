const path = require('node:path');

module.exports = {
  rootDir: '..',
  testMatch: ['<rootDir>/client/**/*.test.ts'],
  testEnvironment: 'node',
  moduleDirectories: ['node_modules', path.join(__dirname, 'node_modules')],
  moduleFileExtensions: ['web.ts', 'web.tsx', 'ts', 'tsx', 'js', 'mjs', 'cjs', 'json', 'node'],
  transform: {
    '^.+\\.tsx?$': [require.resolve('ts-jest'), {
      tsconfig: { target: 'ES2022', module: 'CommonJS', isolatedModules: true, esModuleInterop: true },
    }],
  },
};
