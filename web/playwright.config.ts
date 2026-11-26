import { defineConfig, devices } from "@playwright/test";

// End-to-end tests drive the real web app (Vite dev server) against the
// linked Supabase project, signed in as the dedicated e2e accounts
// (scripts/e2e-accounts.sh -> .env.e2e). Every spec resets those accounts'
// data first (supabase/e2e_reset.sql), so specs are independent — but they
// share accounts, so they run one at a time.
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: "http://localhost:5174",
    // Slot dates/times are Singapore wall-clock time; run the browser there
    // so "today", the 24h window and day chips match the server.
    timezoneId: "Asia/Singapore",
    locale: "en-SG",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev -- --port 5174 --strictPort",
    url: "http://localhost:5174",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
