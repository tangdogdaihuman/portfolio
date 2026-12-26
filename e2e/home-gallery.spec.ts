import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { newAdminApi } from "./admin-api";

const WORK_IMAGE = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='1400'%20height='1800'%3E%3Crect%20width='1400'%20height='1800'%20fill='%23101010'/%3E%3C/svg%3E";
const WORK_THUMB = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='700'%20height='900'%3E%3Crect%20width='700'%20height='900'%20fill='%23334455'/%3E%3C/svg%3E";

const runId = `${Date.now()}`;
const tagX = `gallery-x-${runId}`;
const tagY = `gallery-y-${runId}`;
const titleA = `gallery-a-${runId}`;
const titleB = `gallery-b-${runId}`;
const titleC = `gallery-c-${runId}`;
const ownTitles = [titleA, titleB, titleC];

const createdIds: string[] = [];

async function createGalleryWork(
  api: APIRequestContext,
  title: string,
  tags: string[],
  workDate: string,
  sortOrder: number
) {
  const created = await api.post("/api/works", {
    data: {
      title,
      description: "gallery e2e",
      tags,
      imageUrl: WORK_IMAGE,
      thumbUrl: WORK_THUMB,
      pinned: false,
      sortOrder,
      workDate,
      imageSize: 1024,
      sizeWeight: 1,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const body = await created.json();
  createdIds.push(body.id as string);
}

async function ownTitlesInOrder(page: Page) {
  const labels = await page
    .locator('#works a[href^="/work/"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute("aria-label") ?? ""));
  return labels.filter((label) => ownTitles.includes(label));
}

function tagButton(page: Page, tag: string) {
  return page.locator("#works").getByRole("button", { name: tag, exact: true });
}

function sortButton(page: Page, label: string) {
  return page.locator("#works").getByRole("button", { name: label, exact: true });
}

test.beforeAll(async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);
  await createGalleryWork(api, titleA, [tagX], "2026-01", 10);
  await createGalleryWork(api, titleB, [tagX, tagY], "2026-06", 20);
  await createGalleryWork(api, titleC, [tagX, tagY], "2026-03", 30);
  await api.dispose();
});

test.afterAll(async ({ baseURL }) => {
  if (!baseURL || createdIds.length === 0) return;
  const api = await newAdminApi(baseURL);
  for (const id of createdIds) {
    await api.delete(`/api/works/${id}`);
  }
  await api.dispose();
});

test("首页标签筛选只展示匹配作品且可还原", async ({ page }) => {
  await page.goto("/");

  await tagButton(page, tagX).click();
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleC, titleB, titleA]);

  await tagButton(page, tagY).click();
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleC, titleB]);

  await tagButton(page, "全部").click();
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleC, titleB, titleA]);
});

test("首页排序按作品日期重排列表", async ({ page }) => {
  await page.goto("/");

  await tagButton(page, tagX).click();
  await expect(sortButton(page, "精选")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleC, titleB, titleA]);

  await sortButton(page, "最新").click();
  await expect(sortButton(page, "最新")).toHaveAttribute("aria-pressed", "true");
  await expect(sortButton(page, "精选")).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleB, titleC, titleA]);

  await sortButton(page, "最早").click();
  await expect(sortButton(page, "最早")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleA, titleC, titleB]);
});

test("首页筛选与排序可以叠加生效", async ({ page }) => {
  await page.goto("/");

  await tagButton(page, tagY).click();
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleC, titleB]);

  await sortButton(page, "最新").click();
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleB, titleC]);

  await tagButton(page, "全部").click();
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleB, titleC, titleA]);
});

test("从筛选后的卡片连续浏览，返回作品集保留分类、排序、原卡片焦点和位置", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#works");
  await tagButton(page, tagY).click();
  await sortButton(page, "最新").click();
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleB, titleC]);
  const origin = page.getByRole("link", { name: titleB, exact: true });
  await origin.evaluate((item) => item.scrollIntoView({ block: "center", behavior: "instant" }));
  const top = await origin.evaluate((item) => item.getBoundingClientRect().top);
  await origin.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(titleB);
  await page.locator(".folio-next").filter({ hasText: titleC }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(titleC);
  await expect(page.locator(".folio-next")).toContainText(titleB);
  await page.locator(".folio-nav .folio-back").click();
  await expect(tagButton(page, tagY)).toHaveAttribute("aria-pressed", "true");
  await expect(sortButton(page, "最新")).toHaveAttribute("aria-pressed", "true");
  await expect(origin).toBeFocused();
  await expect.poll(() => origin.evaluate((item, y) => Math.abs(item.getBoundingClientRect().top - y), top)).toBeLessThan(10);
  await origin.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(titleB);
  await page.goBack();
  await expect.poll(() => ownTitlesInOrder(page)).toEqual([titleB, titleC]);
  await expect(sortButton(page, "最新")).toHaveAttribute("aria-pressed", "true");
});

test("后台标签暂停定时刷新，回到页面时栏目失败不影响个人介绍", async ({ page }) => {
  const now = Date.now();
  let requests = 0;
  await page.clock.install({ time: now });
  await page.route("**/api/works", (route) => {
    requests++;
    return route.fulfill({ status: 503 });
  });
  await page.route("**/api/intro", (route) => route.fulfill({ json: { content: "单独刷新的介绍" } }));
  await page.route("**/api/detail-sections", (route) => route.fulfill({ status: 503 }));
  await page.goto("/");
  await sortButton(page, "最新").click();
  await expect(sortButton(page, "最新")).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(11 * 60 * 1000);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
  expect(requests).toBe(0);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.getByText("单独刷新的介绍")).toBeVisible();
  await expect(page.getByText(/内容更新失败/)).toBeVisible();
  expect(requests).toBe(1);
  await expect(sortButton(page, "最新")).toHaveAttribute("aria-pressed", "true");
});

test("作品刷新失败时仍能更新首页介绍并保留栏目折叠状态", async ({ page }) => {
  const initialTime = Date.now();
  const refreshInterval = 11 * 60 * 1000;
  let revision = 1;
  await page.clock.setFixedTime(initialTime);
  await page.route("**/api/works", (route) => route.fulfill({ status: 503 }));
  await page.route("**/api/intro", (route) => route.fulfill({
    json: { content: "后台更新的介绍 " + revision },
  }));
  await page.route("**/api/detail-sections", (route) => route.fulfill({
    json: [{ id: "refresh-test-section", title: "刷新测试栏目", content: "栏目内容" }],
  }));

  await page.goto("/");
  await sortButton(page, "最新").click();
  await expect(sortButton(page, "最新")).toHaveAttribute("aria-pressed", "true");

  await page.clock.setFixedTime(initialTime + refreshInterval);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("后台更新的介绍 1")).toBeVisible();
  await expect(page.getByRole("link", { name: titleA, exact: true })).toBeVisible();

  const section = page.getByRole("button", { name: /刷新测试栏目/ });
  await expect(section).toHaveAttribute("aria-expanded", "true");
  await section.click();
  await expect(section).toHaveAttribute("aria-expanded", "false");

  revision = 2;
  await page.clock.setFixedTime(initialTime + 2 * refreshInterval);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("后台更新的介绍 2")).toBeVisible();
  await expect(section).toHaveAttribute("aria-expanded", "false");
});
