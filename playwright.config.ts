import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  timeout: 60000,
  expect: { timeout: 12000 },
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:4318",
    viewport: { width: 1440, height: 960 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "npm run build && npm run server",
    url: "http://127.0.0.1:4318/api/health",
    env: { TAGGER_DATABASE: ":memory:", TAGGER_PORT: "4318" },
    reuseExistingServer: false,
    timeout: 120000,
  },
});
