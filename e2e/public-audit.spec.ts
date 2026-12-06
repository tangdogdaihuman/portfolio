import { expect, test, type APIRequestContext } from "@playwright/test";
import { newAdminApi } from "./admin-api";

const image = {
  imageUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  thumbUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  mediaType: "image",
};

const video = {
  imageUrl: "https://example.com/originals/audit-video.mp4",
  thumbUrl: "https://example.com/originals/audit-video.mp4",
  mediaType: "video",
};

async function createWork(api: APIRequestContext, images: Array<typeof image>) {
  const title = `公开页测试 ${Date.now()}`;
  const response = await api.post("/api/works", {
    data: { title, description: "作品测试", imageUrl: images[0].imageUrl, thumbUrl: images[0].thumbUrl, images },
  });
  expect(response.status(), await response.text()).toBe(201);
  const { id } = await response.json();
  return { title, id: id as string, path: `/work/${id}` };
}

test("桌面站内导航更新地址并将焦点移到目标区块", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation").getByRole("link", { name: "联系", exact: true }).click();
  await expect(page).toHaveURL(/#contact$/);
  await expect(page.locator("#contact")).toBeFocused();
  await page.goBack();
  await expect(page).not.toHaveURL(/#contact$/);
});

test("联系区下载链接读取后台发布的简历与作品集", async ({ page }) => {
  await page.goto("/#contact");
  await expect(page.getByRole("link", { name: "下载简历" })).toHaveAttribute("href", "/api/documents/resume");
  await expect(page.getByRole("link", { name: "作品集 PDF" })).toHaveAttribute("href", "/api/documents/portfolio");
});

test("后台更新作品标题后子集外的字仍能显示", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  let id = "";
  try {
    const work = await createWork(api, [image]);
    id = work.id;
    const title = "作品集 · 𠮷";
    const response = await api.put(`/api/works/${id}`, { data: { title } });
    expect(response.ok(), await response.text()).toBe(true);

    const fontStylesheet = "https://fonts.googleapis.com/css2?*";
    await page.route(fontStylesheet, (route) => route.abort());
    const fontRequest = page.waitForRequest(fontStylesheet);
    await page.goto(work.path);
    await fontRequest;
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  } finally {
    if (id) await api.delete(`/api/works/${id}`);
    await api.dispose();
  }
});

test("移动端灯箱可通过按钮切换，视频仅显示播放控制", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  let id = "";
  try {
    const work = await createWork(api, [image, video]);
    id = work.id;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("https://example.com/originals/**", (route) => route.abort());
    await page.goto(work.path);
    const opener = page.getByRole("button", { name: /第 1 个媒体/ });
    await opener.click();
    const viewer = page.getByRole("dialog");
    await viewer.getByRole("button", { name: "下一张" }).click();
    await expect(viewer.locator("video[controls]")).toHaveCount(1);
    await expect(viewer.getByRole("button", { name: "放大" })).toHaveCount(0);
    await viewer.getByRole("button", { name: "关闭大图" }).click();
    await expect(opener).toBeFocused();
  } finally {
    if (id) await api.delete(`/api/works/${id}`);
    await api.dispose();
  }
});

test("详情页远处图片滑到附近后才请求且可点开", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const fixtureUrl = "https://example.com/gallery-fixture";
  const images = Array.from({ length: 8 }, (_, index) => ({
    imageUrl: `${fixtureUrl}/full-${index}.png`,
    thumbUrl: `${fixtureUrl}/thumb-${index}.png`,
    mediaType: "image",
  }));
  let id = "";
  try {
    const work = await createWork(api, images);
    id = work.id;
    await page.setViewportSize({ width: 390, height: 844 });
    const requests: string[] = [];
    await page.route(`${fixtureUrl}/**`, (route) => {
      requests.push(route.request().url());
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450"/></svg>',
      });
    });
    await page.goto(work.path);
    const firstImage = page.getByRole("button", { name: /第 1 个媒体/ }).locator("img");
    const lastTrigger = page.getByRole("button", { name: /第 8 个媒体/ });
    await expect(firstImage).toHaveJSProperty("naturalWidth", 800);
    await expect(lastTrigger.locator("img")).toHaveCount(0);
    expect(requests).not.toContain(images[7].thumbUrl);

    const thumbnailRequest = page.waitForRequest(images[7].thumbUrl);
    await lastTrigger.scrollIntoViewIfNeeded();
    await thumbnailRequest;
    await expect(lastTrigger.locator("img")).toHaveJSProperty("naturalWidth", 800);
    await lastTrigger.click();
    await expect(page.getByRole("dialog").locator("[data-gallery-slide='7'] img")).toHaveAttribute("src", images[7].imageUrl);
  } finally {
    if (id) await api.delete(`/api/works/${id}`);
    await api.dispose();
  }
});

test("仅含视频的作品分享卡使用有效封面及详情页地址", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  let id = "";
  try {
    const work = await createWork(api, [video]);
    id = work.id;
    await page.route("https://example.com/originals/**", (route) => route.abort());
    await page.goto(work.path);
    await expect(page.locator('meta[property="og:url"]')).toHaveAttribute("content", `${baseURL}${work.path}`);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", `${baseURL}/og-default.jpg`);
    await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute("content", work.title);
  } finally {
    if (id) await api.delete(`/api/works/${id}`);
    await api.dispose();
  }
});

test("关闭会话储存时访客统计不会触发前台脚本错误", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, "sessionStorage", {
      get() { throw new DOMException("storage blocked", "SecurityError"); },
    });
  });
  await page.route("**/api/visits", (route) => route.fulfill({ status: 200, json: { ok: true } }));
  const visit = page.waitForRequest((request) => request.url().endsWith("/api/visits"));
  await page.goto("/");
  expect((await visit).postDataJSON()).toMatchObject({ path: "/" });
  expect(errors).toEqual([]);
});
