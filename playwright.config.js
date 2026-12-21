import { defineConfig, devices } from '@playwright/test';

// CHROME_PATH lets the suite use an already-installed Chrome instead of Playwright's download.
const launchOptions = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } : {};

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: { baseURL: 'http://localhost:4173/', trace: 'off', launchOptions },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions } },
    { name: 'phone', use: { ...devices['Pixel 7'], launchOptions }, testMatch: /(editor|drag|ui)\.spec\.js/ },
  ],
  webServer: { command: 'python3 -m http.server 4173', url: 'http://localhost:4173/', reuseExistingServer: !process.env.CI },
});
