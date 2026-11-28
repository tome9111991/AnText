import { defineConfig, devices } from '@playwright/test';

// Tests for the CodeMirror editor page in Chromium, the engine behind Android's WebView.
// Jest covers the rest (see __tests__/); the two test folders are kept apart.
export default defineConfig({
    testDir: './tests/editor-web',
    outputDir: './test-results',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    reporter: process.env.CI ? 'github' : 'list',
    projects: [
        {
            name: 'android-chromium',
            // Phone-sized viewport with touch, like the app.
            use: { ...devices['Pixel 7'] },
        },
    ],
});
