import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { newAdminApi } from "./admin-api";
import { makeSource } from "./work-draft-helpers";

test("首次外部来源只属于落地页，站内浏览不会重复归给外站", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const work = await makeSource(api, 1);
  const records: { path: string; referrer: string }[] = [];
  try {
    await page.route("**/api/visits", (route) => {
      records.push(route.request().postDataJSON());
      return route.fulfill({ status: 201, json: { tracked: true } });
    });
    await page.goto("/", { referer: "https://portfolio.example.test/search?q=private" });
    await expect.poll(() => records.length).toBe(1);
    expect(records[0]).toMatchObject({ path: "/", referrer: "https://portfolio.example.test" });
    const path = `/work/${work.id}`;
    await page.locator(`a[data-work-id="${work.id}"]`).click();
    await expect.poll(() => records.length).toBe(2);
    expect(records[1]).toMatchObject({ path, referrer: baseURL });
    await page.goBack();
    await expect(page.locator(`a[data-work-id="${work.id}"]`)).toBeVisible();
    await page.reload();
    await expect(page.locator(`a[data-work-id="${work.id}"]`)).toBeVisible();
    expect(records.map((visit) => visit.path)).toEqual(["/", path]);
  } finally {
    await api.delete(`/api/works/${work.id}`);
    await api.dispose();
  }
});

test("上报失败后下次打开可重试，复用同一个访问编号", async ({ page }) => {
  const ids: string[] = [];
  await page.route("**/api/visits", (route) => {
    ids.push(route.request().postDataJSON().eventId);
    return route.fulfill({ status: ids.length === 1 ? 503 : 201, json: { tracked: ids.length > 1 } });
  });
  const failed = page.waitForResponse("**/api/visits");
  await page.goto("/");
  await (await failed).finished();
  await page.reload();
  await expect.poll(() => ids.length).toBe(2);
  expect(ids[0]).toBeTruthy();
  expect(ids[1]).toBe(ids[0]);
});

test("后台标签页首次可见时才计入，切回标签页不会再报一次", async ({ page }) => {
  let visits = 0;
  await page.addInitScript(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
  });
  await page.route("**/api/visits", (route) => {
    visits += 1;
    return route.fulfill({ status: 201, json: { tracked: true } });
  });
  await page.goto("/");
  const theme = page.locator("[data-theme-toggle]:visible");
  await theme.click();
  await expect(theme).toHaveAttribute("aria-pressed", "false");
  expect(visits).toBe(0);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(() => visits).toBe(1);
});

test("上报重放、已登录管理员、工具和不存在的作品均不增加访问", async ({ baseURL, request }) => {
  const api = await newAdminApi(baseURL!);
  const url = "/api/visits";
  const headers = { origin: baseURL!, "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0" };
  const data = { eventId: randomUUID(), path: "/" };
  try {
    expect((await request.get(url)).status()).toBe(401);
    const before = (await (await api.get(url)).json()).totalVisits;
    const first = await request.post(url, { headers, data });
    expect(first.status()).toBe(201);
    expect((await (await request.post(url, { headers, data })).json()).tracked).toBe(false);
    expect((await (await api.post(url, { data: { path: "/" } })).json()).tracked).toBe(false);
    for (const agent of ["node", "Googlebot/2.1", "curl/8.1", "HeadlessChrome/140.0"]) {
      const ignored = await request.post(url, { headers: { ...headers, "user-agent": agent }, data: { path: "/" } });
      expect((await ignored.json()).tracked).toBe(false);
    }
    const missing = await request.post(url, { headers, data: { path: "/work/does-not-exist" } });
    expect((await missing.json()).tracked).toBe(false);
    const response = await api.get(url);
    expect(response.headers()["cache-control"]).toContain("no-store");
    const after = await response.json();
    expect(after.totalVisits).toBe(before + 1);
    expect(after.recent[0]).not.toHaveProperty("ip_hash");
  } finally {
    await api.dispose();
  }
});
