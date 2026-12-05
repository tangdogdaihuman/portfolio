import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";

const port = Number(process.env.PLAYWRIGHT_PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PLAYWRIGHT_PORT must be a valid TCP port");
}
const baseURL = `http://127.0.0.1:${port}`;
const databaseUrl = process.env.PLAYWRIGHT_DATABASE_URL ?? `file:./tmp-e2e-${randomUUID()}.db`;
if (!/^file:\.\/tmp-e2e-[a-f0-9-]{36}\.db$/i.test(databaseUrl)) {
  throw new Error("Playwright requires an isolated local SQLite database");
}
process.env.PLAYWRIGHT_DATABASE_URL = databaseUrl;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL,
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  webServer: {
    command: `npm run dev -- --hostname 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120000,
    env: {
      DATABASE_URL: databaseUrl,
      DATABASE_AUTH_TOKEN: "",
      UPSTASH_REDIS_REST_URL: "",
      UPSTASH_REDIS_REST_TOKEN: "",
      MONITORING_WEBHOOK_URL: "",
      EMAIL_USER: "",
      EMAIL_PASS: "",
      ADMIN_SECRET_KEY: "e2e-admin-secret",
      CRON_SECRET: "e2e-cron-secret",
      R2_ACCOUNT_ID: "local",
      R2_ACCESS_KEY_ID: "local",
      R2_SECRET_ACCESS_KEY: "local",
      R2_BUCKET_NAME: "local",
      R2_PUBLIC_URL: "https://r2.local",
      NEXT_PUBLIC_BASE_URL: baseURL,
      ADMIN_LOGIN_RATE_LIMIT: "1000",
      NEXT_IMAGES_UNOPTIMIZED: "1",
    },
  },
});
