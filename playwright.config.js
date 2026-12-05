import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

const ci = Boolean(process.env.CI);
const basePath = `/${(process.env.SITE_BASE || '/rostov-radio-lab/').split('/').filter(Boolean).join('/')}`;
const port = Number(process.env.E2E_PORT || 4173);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid E2E_PORT');
const baseURL = `http://127.0.0.1:${port}${basePath === '/' ? '/' : `${basePath}/`}`;
const chromePath = 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const localChrome = !ci && process.platform === 'darwin'
  ? [join('/', chromePath), join(homedir(), chromePath)].find(existsSync)
  : undefined;

export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: ci,
  // The WebGL2 journey uses CPU rasterization. Give it the same CPU budget
  // locally and on the hosted runner instead of competing with a second browser.
  workers: 1,
  retries: 0,
  use: {
    baseURL,
    browserName: 'chromium',
    launchOptions: localChrome ? { executablePath: localChrome } : {},
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npm run preview -- --port ${port} --strictPort${ci ? '' : ' --bypass-lock'}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
