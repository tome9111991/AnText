// Jest: logic, storage and UI tests in __tests__/. The editor page itself is tested with
// Playwright in tests/editor-web/ (see playwright.config.ts).
const path = require('path');

// npm may install expo-modules-core nested inside expo/ instead of at the top level, where
// jest-expo's setup looks for it. Resolve it the way expo itself does.
const expoDir = path.dirname(require.resolve('expo/package.json'));
const expoModulesCore = path.dirname(require.resolve('expo-modules-core/package.json', { paths: [expoDir] }));

module.exports = {
    // The app is Android only, so Platform.OS is 'android' in tests.
    preset: 'jest-expo/android',
    testPathIgnorePatterns: ['/node_modules/', '<rootDir>/tests/editor-web/'],
    setupFiles: ['<rootDir>/jest.setup.js'],
    moduleNameMapper: {
        '^expo-modules-core$': expoModulesCore,
        '^expo-modules-core/(.*)$': `${expoModulesCore}/$1`,
    },
};
