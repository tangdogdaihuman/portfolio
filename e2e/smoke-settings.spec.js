import { expect, test } from "@playwright/test";

test("production smoke defaults to public-only checks", async () => {
  const { resolveSmokeSettings } = await import("../scripts/smoke-settings.mjs");

  const settings = resolveSmokeSettings({
    argv: ["node", "scripts/smoke-check.mjs", "--prod"],
    env: {
      ADMIN_SECRET_KEY: "secret",
    },
  });

  expect(settings.baseUrl).toBe("https://tangzihang.top");
  expect(settings.adminKey).toBe("secret");
  expect(settings.allowAdminWrites).toBe(false);
});

test("local smoke allows admin CRUD when an admin key is configured", async () => {
  const { resolveSmokeSettings } = await import("../scripts/smoke-settings.mjs");

  const settings = resolveSmokeSettings({
    argv: ["node", "scripts/smoke-check.mjs"],
    env: {
      BASE_URL: "http://127.0.0.1:3000/",
      ADMIN_KEY: "secret",
    },
  });

  expect(settings.baseUrl).toBe("http://127.0.0.1:3000");
  expect(settings.adminKey).toBe("secret");
  expect(settings.allowAdminWrites).toBe(true);
});

test("重定向到其他站点或使用远程明文地址时不带入后台凭据", async () => {
  const { resolveSmokeSettings } = await import("../scripts/smoke-settings.mjs");
  const env = { ADMIN_SECRET_KEY: "test-only", SMOKE_ALLOW_WRITES: "1" };
  for (const baseUrl of ["https://preview.example.org", "http://tangzihang.top", "https://tangzihang.top:8443"]) {
    const settings = resolveSmokeSettings({ argv: ["--base-url=" + baseUrl], env });
    expect(settings.adminKey.length).toBe(0);
    expect(settings.allowAdminWrites).toBe(false);
  }
  const local = resolveSmokeSettings({ argv: ["--base-url=http://[::1]:3180"], env });
  expect(local.localTarget).toBe(true);
  expect(local.allowAdminWrites).toBe(true);
  expect(() => resolveSmokeSettings({ argv: ["--base-url=https://example.org/?x=1"], env })).toThrow();
});
