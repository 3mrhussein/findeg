import { defineConfig } from '@playwright/test';

const storefrontUrl = (process.env.STAGING_STOREFRONT_URL || 'http://127.0.0.1:3000').replace(
  /\/+$/,
  '',
);
const basicAuthPassword = process.env.STAGING_BASIC_AUTH_PASSWORD;
const basicAuthUser = process.env.STAGING_BASIC_AUTH_USER || 'staging';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: storefrontUrl,
    httpCredentials: basicAuthPassword
      ? {
          username: basicAuthUser,
          password: basicAuthPassword,
        }
      : undefined,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
      },
    },
  ],
});
