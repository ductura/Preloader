// „Uskoro!” (ULAZ-USKORO): izgradnja uz `DUCTURA_ULAZ=uskoro` (`next build`), `next start` na :3102, Chromium, Firefox i WebKit.
import { defineConfig, devices } from '@playwright/test';

export const USKORO_PORT = 3102;
export const USKORO_ORIGIN = `http://localhost:${USKORO_PORT}`;

export default defineConfig({
  testDir: '.',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report-uskoro' }]] : 'list',
  outputDir: '../../test-results/uskoro',
  use: { baseURL: USKORO_ORIGIN, trace: 'off' },
  webServer: {
    command: `pnpm exec next start -p ${USKORO_PORT}`,
    cwd: '../..',
    url: `${USKORO_ORIGIN}/`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
  projects: [
    { name: 'chromium-1440', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'chromium-400', use: { ...devices['Desktop Chrome'], viewport: { width: 400, height: 800 } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
