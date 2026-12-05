import { expect, test, type Page } from "@playwright/test";
import { newAdminApi } from "./admin-api";

async function measureWorkerFrames(page: Page, scroll: boolean) {
  return page.locator("canvas[data-aurora-transferred]").evaluate(async (node, scroll) => {
    const canvas = node as HTMLCanvasElement;
    const start = Number(canvas.dataset.auroraFrame);
    let offset = 0;
    const interval = scroll ? window.setInterval(() => {
      offset = offset === 0 ? 240 : 0;
      window.scrollTo({ top: offset, behavior: "instant" });
    }, 64) : undefined;
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 1800));
      return Number(canvas.dataset.auroraFrame) - start;
    } finally {
      window.clearInterval(interval);
    }
  }, scroll);
}

async function expectSteadyWorkerDuringScroll(page: Page) {
  await page.goto("/");
  await expect(page.locator("canvas[data-aurora-transferred]")).toHaveAttribute("data-aurora-frame", /\d+/);
  const idleFrames = await measureWorkerFrames(page, false);
  const scrollingFrames = await measureWorkerFrames(page, true);
  expect(idleFrames).toBeGreaterThan(0);
  expect(scrollingFrames).toBeGreaterThan(idleFrames * 0.67);
}

test.describe("手机端首屏背景", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  async function sampleAurora(page: Page) {
    const canvas = page.locator("canvas.fixed.inset-0");
    if ((await canvas.count()) > 0) {
      return canvas.evaluate((node) => {
        const el = node as HTMLCanvasElement;
        if (el.dataset.auroraFrame !== undefined) return `f${el.dataset.auroraFrame}`;
        let ctx: CanvasRenderingContext2D | null = null;
        try {
          ctx = el.getContext("2d");
        } catch {
          return "static";
        }
        if (!ctx || el.width === 0 || el.height === 0) return "static";
        const rows = Math.min(el.height, 200);
        const data = ctx.getImageData(0, 0, el.width, rows).data;
        let sum = 0;
        for (let i = 0; i < data.length; i += 401) {
          sum += data[i] + data[i + 1] + data[i + 2];
        }
        return `p${sum}`;
      });
    }
    const ribbon = page.locator(".aurora-ribbon").first();
    return ribbon.evaluate((el) => getComputedStyle(el).transform);
  }

  test("极光背景已挂载且持续动态", async ({ page, baseURL }) => {
    await page.goto(`${baseURL}/`);

    const canvas = page.locator("canvas.fixed.inset-0");
    const fallback = page.locator(".aurora-shell");
    await expect(canvas.or(fallback)).toBeVisible();
    if (await fallback.isVisible()) {
      await expect(page.locator(".aurora-ribbon").first()).toBeVisible();
    }

    const before = await sampleAurora(page);
    await expect.poll(() => sampleAurora(page)).not.toBe(before);
  });

  test("手机端滚动期间极光维持后台刷新节奏", async ({ page }) => {
    await expectSteadyWorkerDuringScroll(page);
  });
});

test("桌面端滚动期间极光维持后台刷新节奏", async ({ page }) => {
  await expectSteadyWorkerDuringScroll(page);
});

test("极光后台加载失败后仍可在作品集与详情之间导航", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const imageUrl = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const title = `极光后台回退-${Date.now()}`;
  let workId = "";
  try {
    const created = await api.post("/api/works", {
      data: { title, description: "极光画布回退测试", imageUrl, thumbUrl: imageUrl },
    });
    expect(created.status(), await created.text()).toBe(201);
    workId = (await created.json()).id as string;
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.route("**/aurora-worker.js", (route) => route.abort());
    const workerRequested = page.waitForRequest("**/aurora-worker.js");
    await page.goto("/");
    await workerRequested;
    const canvas = page.locator("canvas.fixed.inset-0");
    await expect(canvas).not.toHaveAttribute("data-aurora-transferred");
    await expect.poll(() => canvas.evaluate((node) => (node as HTMLCanvasElement).width)).toBeGreaterThan(300);

    await page.getByRole("link", { name: title }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await page.getByRole("link", { name: "返回作品集" }).first().click();
    await expect(page.locator("#works")).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    if (workId) await api.delete(`/api/works/${workId}`);
    await api.dispose();
  }
});
