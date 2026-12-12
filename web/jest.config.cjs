const path = require('node:path');

module.exports = {
  rootDir: '..',
  // A Windows checkout under .codex otherwise escapes the dot in <rootDir>.
  testMatch: ['**/client/**/*.test.ts'],
  testEnvironment: 'node',
  moduleDirectories: ['node_modules', path.join(__dirname, 'node_modules')],
  moduleFileExtensions: ['web.ts', 'web.tsx', 'ts', 'tsx', 'js', 'mjs', 'cjs', 'json', 'node'],
  transform: {
    '^.+\\.tsx?$': [require.resolve('ts-jest'), {
      tsconfig: { target: 'ES2022', module: 'CommonJS', jsx: 'react-jsx', isolatedModules: true, esModuleInterop: true },
    }],
  },
};
