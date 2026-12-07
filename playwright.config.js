import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  timeout: 90000,
  use: {
    baseURL: process.env.PW_BASE_URL || 'http://localhost:5173',
    headless: true,
    viewport: { width: 412, height: 915 }, // Mobile-first viewport
  },
  reporter: [['list']],
});
