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

test("卡片预览失败保留可读入口，打开作品仍可查看原图", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const thumbUrl = "https://example.com/unavailable/card.webp";
  const work = await createWork(api, [{ ...image, thumbUrl }]);
  try {
    await page.route(thumbUrl, (route) => route.abort());
    await page.goto("/#works");
    const card = page.locator(`[data-work-card="${work.id}"]`);
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByText("预览加载失败，点击查看作品")).toBeVisible();
    await card.click();
    await expect(page).toHaveURL(new RegExp(work.path + "$"));
    await page.getByRole("button", { name: /第 1 个媒体/ }).click();
    await expect(page.getByRole("dialog").locator("img").first()).toHaveAttribute("src", image.imageUrl);
  } finally {
    await api.delete(`/api/works/${work.id}`);
    await api.dispose();
  }
});

test("放大后连续拖动有边界，拖动时关闭重开不会继续移动", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const work = await createWork(api, [image]);
  try {
    await page.setViewportSize({ width: 1024, height: 720 });
    await page.goto(work.path);
    const opener = page.getByRole("button", { name: /第 1 个媒体/ });
    await opener.click();
    const viewer = page.getByRole("dialog");
    const photo = viewer.locator("img").first();
    await expect(photo).toBeVisible();
    await photo.dblclick();
    await expect(photo).toHaveAttribute("style", /scale\(2\)/);
    await page.mouse.move(510, 350);
    await page.mouse.down();
    await page.mouse.move(2100, 1150, { steps: 5 });
    await expect(photo).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    await expect(opener).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(photo).toHaveAttribute("style", /scale\(1\) translate\(0px, 0px\)/);
    await page.mouse.move(295, 280);
    await page.mouse.up();
    await expect(photo).toHaveAttribute("style", /scale\(1\) translate\(0px, 0px\)/);
  } finally {
    await page.mouse.up();
    await api.delete(`/api/works/${work.id}`);
    await api.dispose();
  }
});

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

test("页面脚本尚未加载时，首图和主演示仍能直接打开对应文件", async ({ browser, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const poster = {
    imageUrl: "https://example.com/originals/early-full.jpg",
    thumbUrl: "https://example.com/thumbnails/early-thumb.webp",
    mediaType: "image",
  };
  const work = await createWork(api, [poster, video]);
  const context = await browser.newContext({ javaScriptEnabled: false });
  const originals: string[] = [];
  try {
    await context.route("https://example.com/**", (route) => {
      const url = route.request().url();
      if (url.includes("/originals/")) {
        originals.push(url);
        return route.fulfill({ contentType: "text/plain", body: "original" });
      }
      return route.fulfill({ contentType: "image/gif", body: Buffer.from(image.imageUrl.split(",")[1], "base64") });
    });
    const page = await context.newPage();
    await page.goto(new URL(work.path, baseURL).href);
    const trigger = page.getByRole("button", { name: "动态演示", exact: true });
    const hero = page.locator(".folio-open");
    await expect(trigger).toHaveAttribute("href", video.imageUrl);
    await expect(hero).toHaveAttribute("href", poster.imageUrl);
    await expect(page.locator(".folio-thumb img")).toHaveCount(2);
    expect(originals).toEqual([]);
    for (const action of [trigger, hero, page.locator(".folio-thumb").last()]) {
      const opened = context.waitForEvent("page");
      await action.click();
      const media = await opened;
      await media.waitForLoadState();
      await media.close();
    }
    expect(originals).toEqual([video.imageUrl, poster.imageUrl, video.imageUrl]);
    await expect(page).toHaveURL(new URL(work.path, baseURL).href);
  } finally {
    await context.close();
    await api.delete(`/api/works/${work.id}`);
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

test("缩略条滑到远处才加载，选中后点主图打开原件", async ({ page, baseURL }) => {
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
    const lastTrigger = page.getByRole("button", { name: /选择第 8 项图片/ });
    await expect(firstImage).toHaveJSProperty("naturalWidth", 800);
    await page.locator(".folio-thumb").first().press("ArrowRight");
    await expect(page.locator(".folio-thumb").nth(1)).toBeFocused();
    await expect(page.locator(".folio-open img")).toHaveAttribute("src", images[1].thumbUrl);
    await page.locator(".folio-thumb").first().press("Space");
    await expect(firstImage).toHaveAttribute("src", images[0].thumbUrl);
    await expect(lastTrigger.locator("img")).toHaveCount(0);
    expect(requests).not.toContain(images[7].thumbUrl);

    const thumbnailRequest = page.waitForRequest(images[7].thumbUrl);
    await lastTrigger.scrollIntoViewIfNeeded();
    await thumbnailRequest;
    await expect(lastTrigger.locator("img")).toHaveJSProperty("naturalWidth", 800);
    await lastTrigger.click();
    const active = page.getByRole("button", { name: /第 8 个媒体/ });
    await expect(active.locator("img")).toHaveAttribute("src", images[7].thumbUrl);
    expect(requests.filter((url) => url.includes("/full-"))).toHaveLength(0);
    await active.press("Space");
    await expect(page.getByRole("dialog").locator("[data-gallery-slide='7'] img")).toHaveAttribute("src", images[7].imageUrl);
  } finally {
    if (id) await api.delete(`/api/works/${id}`);
    await api.dispose();
  }
});

test("主图悬停显示箭头，切换后可移出隐藏，键盘操作不丢焦点", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const work = await createWork(api, [image, image, image]);
  try {
    await page.setViewportSize({ width: 1400, height: 840 });
    await page.goto(work.path);
    const stage = page.locator("[data-work-hero]");
    const prev = stage.getByRole("button", { name: "上一张主图" });
    const next = stage.getByRole("button", { name: "下一张主图" });
    const active = page.locator('.folio-thumb[aria-pressed="true"]');
    await expect(next).toHaveCSS("opacity", "0");
    await stage.hover();
    await expect(prev).toHaveCSS("opacity", "1");
    await expect(next).toHaveCSS("opacity", "1");
    await next.click();
    await expect(active).toHaveAccessibleName(/选择第 2 项图片/);
    await expect(stage.locator(".folio-open")).toHaveAccessibleName(/第 2 个媒体/);
    await expect(page.locator(".folio-gallery figcaption")).toContainText("02 / 03");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await prev.click();
    await expect(active).toHaveAccessibleName(/选择第 1 项图片/);
    await page.mouse.move(3, 3);
    await expect(prev).toHaveCSS("opacity", "0");
    await expect(next).toHaveCSS("opacity", "0");
    await stage.locator(".folio-open").focus();
    await page.keyboard.press("Tab");
    await expect(prev).toBeFocused();
    await expect(prev).toHaveCSS("opacity", "1");
    await page.keyboard.press("Enter");
    await expect(active).toHaveAccessibleName(/选择第 3 项图片/);
    await expect(prev).toBeFocused();
    await next.press("Space");
    await expect(active).toHaveAccessibleName(/选择第 1 项图片/);
    await expect(page.locator(".folio-rail button")).toHaveCount(0);
  } finally {
    await api.delete(`/api/works/${work.id}`);
    await api.dispose();
  }
});

test("触屏可直接点主图箭头，缩略栏溢出时可独立翻动且保留原图", async ({ browser, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const work = await createWork(api, Array.from({ length: 14 }, () => image));
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: "reduce" });
  try {
    await page.goto(new URL(work.path, baseURL).href);
    const rail = page.locator(".folio-thumbs");
    const left = page.getByRole("button", { name: "向左滚动缩略图" });
    const right = page.getByRole("button", { name: "向右滚动缩略图" });
    const next = page.getByRole("button", { name: "下一张主图" });
    const active = page.locator('.folio-thumb[aria-pressed="true"]');
    await expect(next).toHaveCSS("opacity", "1");
    await expect(left).toBeDisabled();
    await expect(right).toBeEnabled();
    await right.tap();
    await expect.poll(() => rail.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await expect(left).toBeEnabled();
    await expect(active).toHaveAccessibleName(/选择第 1 项图片/);
    await left.tap();
    await expect(left).toBeDisabled();
    await rail.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await expect(right).toBeDisabled();
    await expect(left).toBeEnabled();
    await next.tap();
    await expect(active).toHaveAccessibleName(/选择第 2 项图片/);
    await expect(active).toBeInViewport();
    await expect(right).toBeEnabled();
    await page.setViewportSize({ width: 320, height: 690 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    await page.getByRole("button", { name: "上一张主图" }).tap();
    await expect(active).toHaveAccessibleName(/选择第 1 项图片/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  } finally {
    await page.close();
    await api.delete(`/api/works/${work.id}`);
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
    await expect(page.locator(".folio-step, .folio-rail")).toHaveCount(0);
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

test("演示只在点击后请求，慢网和失败可重试，Esc 关闭后恢复焦点", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const work = await createWork(api, [image, video]);
  let requests = 0;
  let resume: () => void = () => {};
  const pending = new Promise<void>((resolve) => { resume = resolve; });
  await page.route(video.imageUrl, async (route) => {
    requests++;
    await pending;
    await route.fulfill({ status: 503 });
  });
  try {
    await page.goto(work.path);
    const trigger = page.getByRole("button", { name: "动态演示", exact: true });
    await expect(trigger).toBeInViewport();
    await expect(page.locator("video")).toHaveCount(0);
    expect(requests).toBe(0);
    await trigger.click();
    await expect(page.getByText("正在加载视频…")).toBeVisible();
    resume();
    await expect(page.getByText("视频加载失败")).toBeVisible();
    const failed = requests;
    await page.getByRole("button", { name: "重新播放" }).click();
    await expect.poll(() => requests).toBeGreaterThan(failed);
    await page.keyboard.press("Escape");
    await expect(page.locator("video")).toHaveCount(0);
    await expect(trigger).toBeFocused();
  } finally {
    resume();
    await api.delete(`/api/works/${work.id}`);
    await api.dispose();
  }
});

test("预览图与原件请求失败时可分别重试，画廊不丢失", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const media = {
    imageUrl: "https://example.test/error-original.png",
    thumbUrl: "https://example.test/error-thumb.webp", mediaType: "image",
  };
  const work = await createWork(api, [media]);
  const attempted = new Set<string>();
  const recovered = new Set<string>();
  await page.route("https://example.test/error-*", (route) => {
    const url = route.request().url();
    attempted.add(url);
    if (!recovered.has(url)) return route.abort();
    return route.fulfill({ contentType: "image/gif", body: Buffer.from(image.imageUrl.split(",")[1], "base64") });
  });
  try {
    await page.goto(work.path);
    await expect(page.getByText("预览加载失败，点击查看原图")).toBeVisible();
    recovered.add(media.thumbUrl);
    await page.getByRole("button", { name: "重试加载", exact: true }).click();
    const hero = page.locator("[data-work-hero] img");
    await expect.poll(() => hero.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    expect(attempted.has(media.imageUrl)).toBe(false);
    const trigger = page.locator(".folio-open");
    await trigger.click();
    await expect(page.getByText("原图加载失败")).toBeVisible();
    recovered.add(media.imageUrl);
    await page.getByRole("button", { name: "重新加载原图" }).click();
    const full = page.getByRole("dialog").locator("img");
    await expect(full).toHaveAttribute("src", media.imageUrl);
    await expect.poll(() => full.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  } finally {
    await api.delete(`/api/works/${work.id}`);
    await api.dispose();
  }
});

test("长中文与连续英文在窄屏和双主题下不溢出，简介可完整展开", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const work = await createWork(api, [image, image]);
  const title = "服装结构与角色造型".repeat(5) + "MaterialStudy".repeat(8);
  const description = "第一段\n第二段\n第三段\n" + "完整保留所有说明".repeat(30);
  try {
    expect((await api.put(`/api/works/${work.id}`, {
      data: { title, description, tags: ["x".repeat(40)], software: ["LONG".repeat(10)] },
    })).status()).toBe(200);
    await page.goto(work.path);
    await expect(page.locator("h1")).toHaveText(title);
    await expect(page.locator(".folio-intro p")).not.toHaveText(description);
    await page.getByRole("button", { name: "展开完整简介" }).click();
    await expect(page.locator(".folio-intro p")).toHaveText(description);
    for (const width of [320, 390, 820, 1400]) {
      await page.setViewportSize({ width, height: 844 });
      await page.locator("[data-theme-toggle]").click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(await page.locator(".folio").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    }
  } finally {
    await api.delete(`/api/works/${work.id}`);
    await api.dispose();
  }
});
