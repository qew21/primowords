module.exports = {
  rootDir: '..',
  roots: ['<rootDir>/client'],
  testMatch: ['**/*.test.ts'],
  testEnvironment: 'node',
  // The private host may have its own React installation above this checkout.
  // Components and the Web test renderer must share the same dispatcher.
  moduleNameMapper: {
    '^react$': require.resolve('react'),
    '^react/jsx-runtime$': require.resolve('react/jsx-runtime'),
  },
  moduleDirectories: ['node_modules', `${__dirname}/node_modules`],
  moduleFileExtensions: ['web.ts', 'web.tsx', 'ts', 'tsx', 'js', 'mjs', 'cjs', 'json', 'node'],
  transform: {
    '^.+\\.tsx?$': [require.resolve('ts-jest'), {
      tsconfig: { target: 'ES2022', module: 'CommonJS', jsx: 'react-jsx', isolatedModules: true, esModuleInterop: true },
    }],
  },
};
