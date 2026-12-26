import { expect, test, type Page } from "@playwright/test";
import { ADMIN_SECRET, toAdminBaseURL } from "./admin-api";

const pixel = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const works = ["甲作品", "乙作品"].map((title, index) => ({
  id: String(index + 1),
  title,
  description: "作品简介",
  tags: [],
  software: [],
  image_url: pixel,
  thumb_url: pixel,
  pinned: false,
  sort_order: 2 - index,
  updated_at: "2026-01-01 00:00:00.000",
}));

async function openAdmin(page: Page, baseURL: string) {
  await page.addInitScript(() => localStorage.setItem("admin:last-maintenance", String(Date.now())));
  const adminUrl = toAdminBaseURL(baseURL);
  const login = await page.request.post(`${adminUrl}/api/auth/login`, {
    headers: { origin: adminUrl },
    data: { key: ADMIN_SECRET },
  });
  expect(login.ok(), await login.text()).toBeTruthy();
  await page.goto(`${adminUrl}/admin`);
}

function workRow(page: Page, title: string) {
  return page.getByRole("heading", { name: title, exact: true }).locator("../../..");
}

test("作品列表请求失败后提供重试入口", async ({ page, baseURL }) => {
  let fail = true;
  await page.route("**/api/works", (route) => fail ? route.fulfill({ status: 503 }) : route.fulfill({ json: works }));
  await openAdmin(page, baseURL!);

  await expect(page.getByText("作品列表加载失败")).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "重试加载作品" }).click();
  await expect(page.getByRole("heading", { name: "甲作品" })).toBeVisible();
});

test("作品排序和恢复读取都失败时保留原顺序", async ({ page, baseURL }) => {
  let fail = false;
  await page.route("**/api/works", (route) => fail ? route.fulfill({ status: 503 }) : route.fulfill({ json: works }));
  await page.route("**/api/works/reorder", (route) => route.fulfill({ status: 409 }));
  await openAdmin(page, baseURL!);

  const headings = page.getByRole("heading", { name: /[甲乙]作品/ });
  await expect(headings).toHaveText(["甲作品", "乙作品"]);
  fail = true;
  await workRow(page, "甲作品").getByRole("button", { name: "下移排序" }).click();
  await expect(page.getByText("作品列表加载失败")).toBeVisible();
  await expect(headings).toHaveText(["甲作品", "乙作品"]);
});

test("置顶作品后个人介绍仍保留未保存的内容", async ({ page, baseURL }) => {
  let pinned = false;
  await page.route("**/api/works", (route) => route.fulfill({ json: [{ ...works[0], pinned }, works[1]] }));
  await page.route("**/api/works/1", (route) => {
    pinned = true;
    return route.fulfill({ json: { updated: true, updatedAt: "2026-01-01 00:00:00.001" } });
  });
  await page.route("**/api/intro", (route) => route.fulfill({ json: { content: "已保存的介绍", tagline: "副标题" } }));
  await openAdmin(page, baseURL!);

  await page.getByRole("tab", { name: "个人介绍" }).click();
  const intro = page.locator("#intro-content");
  await expect(intro).toHaveValue("已保存的介绍");
  await intro.fill("还没有保存的草稿");
  await page.getByRole("tab", { name: "作品列表" }).click();
  const work = workRow(page, "甲作品");
  await work.getByRole("button", { name: "置顶", exact: true }).click();
  await expect(work.getByRole("button", { name: "取消置顶" })).toBeEnabled();
  await page.getByRole("tab", { name: "个人介绍" }).click();
  await expect(intro).toHaveValue("还没有保存的草稿");
});

test("作品图片加载失败时必须重试再进入编辑表单", async ({ page, baseURL }) => {
  let fail = true;
  await page.route("**/api/works", (route) => route.fulfill({ json: works }));
  await page.route("**/api/works/1", (route) => route.fulfill({ json: works[0] }));
  await page.route("**/api/works/1/images", (route) => fail
    ? route.fulfill({ status: 503 })
    : route.fulfill({ json: [{ id: "cover", image_url: pixel, thumb_url: pixel, media_type: "image" }] }));
  await openAdmin(page, baseURL!);

  await workRow(page, "甲作品").getByRole("button", { name: "编辑" }).click();
  await expect(page.getByText("加载作品失败，请重试")).toBeVisible();
  await expect(page.getByLabel("标题", { exact: true })).toHaveCount(0);
  fail = false;
  await page.getByRole("button", { name: "重试加载作品" }).click();
  await expect(page.getByLabel("标题", { exact: true })).toHaveValue("甲作品");
});

test("切换后台标签后详细介绍保留未保存的草稿", async ({ page, baseURL }) => {
  await page.route("**/api/detail-sections", (route) => route.fulfill({
    json: [{ id: "section-1", title: "栏目一", content: "保存过的内容" }],
  }));
  await openAdmin(page, baseURL!);

  const detail = page.getByRole("tab", { name: "详细介绍" });
  await detail.click();
  const editor = page.getByRole("textbox", { name: "栏目一 内容" });
  await editor.fill("还没有保存的草稿");
  await page.getByRole("tab", { name: "作品列表" }).click();
  await detail.click();
  await expect(editor).toHaveText("还没有保存的草稿");
});

test("后台标签可使用方向键移动焦点并用回车打开", async ({ page, baseURL }) => {
  await page.route("**/api/works", (route) => route.fulfill({ json: works }));
  await openAdmin(page, baseURL!);
  await expect(page.getByRole("heading", { name: "甲作品" })).toBeVisible();

  const worksTab = page.getByRole("tab", { name: "作品列表" });
  const addTab = page.getByRole("tab", { name: "新增作品" });
  await worksTab.press("ArrowRight");
  await expect(addTab).toBeFocused();
  await expect(worksTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(addTab).toHaveAttribute("aria-selected", "true");
  const fileInput = page.locator("#add-work-files");
  await fileInput.focus();
  await expect(fileInput).toBeFocused();
});

test("编辑冲突后重载失败仍保留本地草稿", async ({ page, baseURL }) => {
  let failReload = false;
  await page.route("**/api/works", (route) => route.fulfill({ json: works }));
  await page.route("**/api/works/1", (route) => route.fulfill({ json: works[0] }));
  await page.route("**/api/works/1/images", (route) => failReload
    ? route.fulfill({ status: 503 })
    : route.fulfill({ json: [{ id: "cover", image_url: pixel, thumb_url: pixel, media_type: "image" }] }));
  await page.route("**/api/works/1/save", (route) => route.fulfill({ status: 409 }));
  await page.route("**/api/work-drafts/1", (route) => route.fulfill({
    json: route.request().method() === "GET" ? null : { revision: crypto.randomUUID(), updatedAt: new Date().toISOString() },
  }));
  await openAdmin(page, baseURL!);

  await expect(page.getByRole("link", { name: "回前台" })).toHaveCount(1);
  await workRow(page, "甲作品").getByRole("button", { name: "编辑" }).click();
  const title = page.getByLabel("标题", { exact: true });
  await title.fill("草稿标题");
  await page.getByRole("button", { name: "发布更新" }).click();
  await expect(page.getByText("检测到他人已修改该作品，当前编辑内容已过期。")).toBeVisible();

  const reload = page.getByRole("button", { name: "放弃本地修改并重新加载" });
  failReload = true;
  await reload.click();
  await expect(page.getByText("加载最新作品失败，草稿仍保留在此页。")).toBeVisible();
  await expect(title).toHaveValue("草稿标题");

  failReload = false;
  await reload.click();
  await expect(title).toHaveValue("甲作品");
});

test("窄屏编辑可使用键盘预览和排序媒体", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const secondImage = `${pixel}#second`;
  await page.route("**/api/works", (route) => route.fulfill({ json: works }));
  await page.route("**/api/works/1", (route) => route.fulfill({ json: works[0] }));
  await page.route("**/api/works/1/images", (route) => route.fulfill({
    json: [
      { id: "cover", image_url: pixel, thumb_url: pixel, media_type: "image" },
      { id: "second", image_url: secondImage, thumb_url: secondImage, media_type: "image" },
    ],
  }));
  await openAdmin(page, baseURL!);

  await workRow(page, "甲作品").getByRole("button", { name: "编辑" }).click();
  await page.getByRole("button", { name: "预览第 2 项媒体" }).press("Enter");
  await expect(page.getByRole("img", { name: "原图预览" })).toBeVisible();
  await expect(page.getByRole("img", { name: "原图预览" })).toHaveAttribute("src", secondImage);
  await page.getByRole("button", { name: "前移第 2 项媒体" }).press("Enter");
  await expect(page.getByRole("button", { name: "预览第 1 项媒体" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "将第 2 项媒体设为封面" })).toHaveAttribute("aria-pressed", "true");
});
