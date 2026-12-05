import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'lab.browser.spec.js',
  workers: 1,
  use: { browserName: 'chromium' },
});
