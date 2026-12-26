import { expect, request, test, type APIRequestContext, type Page, type Response } from "@playwright/test";
import { createClient } from "@libsql/client";
import { ADMIN_SECRET, E2E_DATABASE_URL, newAdminApi, toAdminBaseURL } from "./admin-api";

const WORK_IMAGE = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='1400'%20height='1800'%3E%3Crect%20width='1400'%20height='1800'%20fill='%23101010'/%3E%3C/svg%3E";
const WORK_THUMB = "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='700'%20height='900'%3E%3Crect%20width='700'%20height='900'%20fill='%23334455'/%3E%3C/svg%3E";
const GALLERY_IMAGES = [
  { imageUrl: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='1400'%20height='1800'%3E%3Crect%20width='1400'%20height='1800'%20fill='%23101010'/%3E%3C/svg%3E", thumbUrl: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='700'%20height='900'%3E%3Crect%20width='700'%20height='900'%20fill='%23101010'/%3E%3C/svg%3E" },
  { imageUrl: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='1400'%20height='1800'%3E%3Crect%20width='1400'%20height='1800'%20fill='%231a2435'/%3E%3C/svg%3E", thumbUrl: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='700'%20height='900'%3E%3Crect%20width='700'%20height='900'%20fill='%231a2435'/%3E%3C/svg%3E" },
  { imageUrl: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='1400'%20height='1800'%3E%3Crect%20width='1400'%20height='1800'%20fill='%23352018'/%3E%3C/svg%3E", thumbUrl: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='700'%20height='900'%3E%3Crect%20width='700'%20height='900'%20fill='%23352018'/%3E%3C/svg%3E" },
];

let createdWorkId = "";
let createdWorkTitle = "";

test("重试同一次作品发布时返回已保存的作品", async ({ baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const ids = new Set<string>();
  const data = {
    requestId: crypto.randomUUID(),
    title: `发布重试 ${Date.now()}`,
    description: "请求响应丢失后重试",
    imageUrl: WORK_IMAGE,
    thumbUrl: WORK_THUMB,
    images: [{ imageUrl: WORK_IMAGE, thumbUrl: WORK_THUMB }],
  };
  try {
    const first = await api.post("/api/works", { data });
    expect(first.status(), await first.text()).toBe(201);
    const initial = await first.json();
    ids.add(initial.id);
    const retried = await api.post("/api/works", { data });
    expect(retried.ok(), await retried.text()).toBeTruthy();
    const replay = await retried.json();
    ids.add(replay.id);
    expect(replay.id).toBe(initial.id);
    const images = await api.get(`/api/works/${initial.id}/images`);
    expect(await images.json()).toHaveLength(1);
  } finally {
    for (const id of ids) await api.delete(`/api/works/${id}`);
    await api.dispose();
  }
});

async function loginAndCreateWork(baseURL: string) {
  const api = await newAdminApi(baseURL);

  createdWorkTitle = `e2e-${Date.now()}`;
  const created = await api.post("/api/works", {
    data: {
      title: createdWorkTitle,
      description: "e2e description",
      tags: ["e2e"],
      imageUrl: WORK_IMAGE,
      thumbUrl: WORK_THUMB,
      pinned: true,
      sortOrder: 999,
      workDate: "2026-05",
      imageSize: 1024,
      sizeWeight: 1.2,
    },
  });
  expect(created.status()).toBe(201);
  const createdBody = await created.json();
  createdWorkId = createdBody.id as string;

  const imagesRes = await api.post(`/api/works/${createdWorkId}/images`, {
    data: GALLERY_IMAGES.map((image, index) => ({
      imageUrl: image.imageUrl,
      thumbUrl: image.thumbUrl,
      imageSize: 1024 + index,
      sortOrder: index,
    })),
  });
  expect(imagesRes.status()).toBe(201);

  return api;
}

async function createApiWork(
  api: APIRequestContext,
  title: string,
  sortOrder: number,
  options: {
    cover?: { imageUrl: string; thumbUrl: string };
    pinned?: boolean;
  } = {}
) {
  const cover = options.cover ?? { imageUrl: WORK_IMAGE, thumbUrl: WORK_THUMB };
  const created = await api.post("/api/works", {
    data: {
      title,
      description: "e2e description",
      tags: ["e2e"],
      imageUrl: cover.imageUrl,
      thumbUrl: cover.thumbUrl,
      pinned: options.pinned ?? false,
      sortOrder,
      workDate: "2026-05",
      imageSize: 1024,
      sizeWeight: 1,
    },
  });
  expect(created.status()).toBe(201);
  const createdBody = await created.json();
  return createdBody.id as string;
}

test("本地 loopback origin 别名不会误拦管理登录", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await request.newContext({
    baseURL,
    extraHTTPHeaders: { origin: toAdminBaseURL(baseURL) },
  });

  try {
    const login = await api.post("/api/auth/login", { data: { key: ADMIN_SECRET } });
    expect(login.status(), await login.text()).toBe(200);
  } finally {
    await api.dispose();
  }
});

test("新增作品可在单个请求内同时写入图片列表", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);
  let workId = "";

  try {
    const created = await api.post("/api/works", {
      data: {
        title: `atomic-create-e2e-${Date.now()}`,
        description: "atomic create description",
        tags: ["atomic", "e2e"],
        imageUrl: GALLERY_IMAGES[1].imageUrl,
        thumbUrl: GALLERY_IMAGES[1].thumbUrl,
        pinned: false,
        sortOrder: 350,
        workDate: "2026-07",
        imageSize: 2049,
        sizeWeight: 1,
        images: GALLERY_IMAGES.map((image, index) => ({
          imageUrl: image.imageUrl,
          thumbUrl: image.thumbUrl,
          imageSize: 2048 + index,
          sortOrder: index,
        })),
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const createdBody = await created.json();
    workId = createdBody.id as string;

    const images = await api.get(`/api/works/${workId}/images`);
    expect(images.status()).toBe(200);
    const imageBody = await images.json();
    expect(imageBody.map((image: { image_url: string }) => image.image_url)).toEqual(GALLERY_IMAGES.map((image) => image.imageUrl));
  } finally {
    if (workId) await api.delete(`/api/works/${workId}`);
    await api.dispose();
  }
});

test("清空图片列表不会删除仍被封面引用的 R2 文件", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);
  const stamp = Date.now();
  const cover = {
    imageUrl: `https://example.com/originals/keep-${stamp}.png`,
    thumbUrl: `https://example.com/thumbnails/keep-${stamp}.webp`,
  };
  const extra = {
    imageUrl: `https://example.com/originals/drop-${stamp}.png`,
    thumbUrl: `https://example.com/thumbnails/drop-${stamp}.webp`,
  };
  const workId = await createApiWork(api, `clear-images-e2e-${stamp}`, 400, { cover });

  try {
    const added = await api.post(`/api/works/${workId}/images`, {
      data: [
        { ...cover, imageSize: 1024, sortOrder: 0 },
        { ...extra, imageSize: 1025, sortOrder: 1 },
      ],
    });
    expect(added.status(), await added.text()).toBe(201);

    const cleared = await api.delete(`/api/works/${workId}/images`);
    expect(cleared.status(), await cleared.text()).toBe(200);

    const keepJob = await findR2DeleteJobContaining(cover.imageUrl);
    const dropJob = await findR2DeleteJobContaining(extra.imageUrl);
    expect(keepJob.rows.length).toBe(0);
    expect(dropJob.rows.length).toBeGreaterThan(0);
  } finally {
    await api.delete(`/api/works/${workId}`);
    await api.dispose();
  }
});

test("详细介绍富文本会过滤危险 HTML", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);
  let sectionId = "";
  const title = `xss-e2e-${Date.now()}`;

  try {
    const created = await api.post("/api/detail-sections", {
      data: {
        title,
        content: `<img src=x onerror="window.__xss=1"><strong>safe-bold</strong><script>window.__xss=1</script>`,
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const createdBody = await created.json();
    sectionId = createdBody.id as string;

    await page.goto("/");
    const toggle = page.locator("#about").getByRole("button").filter({ hasText: title });
    if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByText("safe-bold")).toBeVisible();
    const flagged = await page.evaluate(() => Boolean((window as unknown as { __xss?: boolean }).__xss));
    expect(flagged).toBe(false);
    const aboutHtml = await page.locator("#about").innerHTML();
    expect(aboutHtml).not.toContain("<script");
    expect(aboutHtml).not.toContain("onerror");
  } finally {
    if (sectionId) await api.delete(`/api/detail-sections/${sectionId}`);
    await api.dispose();
  }
});

async function findR2DeleteJobContaining(value: string) {
  const client = createClient({ url: E2E_DATABASE_URL });
  try {
    return await client.execute({
      sql: "SELECT urls_json FROM r2_delete_jobs WHERE urls_json LIKE ?",
      args: [`%${value}%`],
    });
  } finally {
    client.close();
  }
}

async function clearR2DeleteJobs() {
  const client = createClient({ url: E2E_DATABASE_URL });
  try {
    await client.execute("DELETE FROM r2_delete_jobs");
  } finally {
    client.close();
  }
}

function workRow(page: Page, title: string) {
  return page
    .getByRole("heading", { name: title, exact: true })
    .locator("xpath=ancestor::div[contains(concat(' ', normalize-space(@class), ' '), ' items-start ')][1]");
}

async function waitForReorderResponse(page: Page, action: () => Promise<void>) {
  let resolve!: (response: Response) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<Response>((res, rej) => {
    resolve = res;
    reject = rej;
  });

  const timeout = setTimeout(() => {
    page.off("response", onResponse);
    reject(new Error("Timed out waiting for reorder"));
  }, 5000);

  const onResponse = (response: Response) => {
    if (response.request().method() !== "PUT") return;
    if (!response.url().endsWith("/api/works/reorder")) return;
    clearTimeout(timeout);
    page.off("response", onResponse);
    resolve(response);
  };

  page.on("response", onResponse);
  await action();
  return promise;
}

test.beforeAll(async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await loginAndCreateWork(baseURL);
  await api.dispose();
});

test.afterAll(async ({ baseURL }) => {
  if (!baseURL || !createdWorkId) return;
  const api = await newAdminApi(baseURL);
  await api.delete(`/api/works/${createdWorkId}`);
  await api.dispose();
});

test("作品卡片可直接进入详情并可返回首页作品区", async ({ page, baseURL }) => {
  await page.goto("/");
  await page.getByRole("link", { name: createdWorkTitle }).click();
  await expect(page).toHaveURL(new RegExp(`/work/${createdWorkId}$`), { timeout: 15000 });

  const backLink = page.getByRole("link", { name: "返回作品集" }).first();
  await backLink.click();
  await expect(page).toHaveURL(/\/#works$/);
  await expect(page.locator("#works")).toBeVisible();

  await page.goto(`${baseURL}/work/${createdWorkId}`);
  await expect(page.getByRole("heading", { name: createdWorkTitle })).toBeVisible();
});

test("详情页支持放大和拖拽大图", async ({ page, baseURL }) => {
  await page.goto(`${baseURL}/work/${createdWorkId}`);

  await page.getByRole("button", { name: /第 1 个媒体/ }).click();
  const viewerImage = page.locator('[data-gallery-slide="0"] img').first();
  await expect(viewerImage).toBeVisible();

  await viewerImage.dblclick();
  await expect(viewerImage).toHaveAttribute("style", /scale\(2\)/);

  const box = await viewerImage.boundingBox();
  if (!box) throw new Error("viewer image box not found");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60);
  await page.mouse.up();

  const style = (await viewerImage.getAttribute("style")) || "";
  expect(style).toContain("translate(");
  expect(style).not.toContain("translate(0px, 0px)");

  const shrink = page.getByRole("button", { name: "缩小" });
  for (let step = 0; step < 4; step += 1) {
    await shrink.click();
  }
  await expect(viewerImage).toHaveAttribute("style", /scale\(1\) translate\(0px, 0px\)/);
});

test("作品更新冲突会返回 409 CONFLICT", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  const current = await api.get(`/api/works/${createdWorkId}`);
  expect(current.status()).toBe(200);
  const currentBody = await current.json();
  const staleUpdatedAt = currentBody.updated_at as string;

  await new Promise((resolve) => setTimeout(resolve, 1200));

  const firstUpdate = await api.put(`/api/works/${createdWorkId}`, {
    data: { title: `${createdWorkTitle}-fresh`, expectedUpdatedAt: staleUpdatedAt },
  });
  expect(firstUpdate.status()).toBe(200);

  const staleUpdate = await api.put(`/api/works/${createdWorkId}`, {
    data: { title: `${createdWorkTitle}-stale`, expectedUpdatedAt: staleUpdatedAt },
  });
  expect(staleUpdate.status()).toBe(409);
  const staleBody = await staleUpdate.json();
  expect(staleBody.code).toBe("CONFLICT");

  await api.dispose();
});

test("图片列表同步不会覆盖已选择的封面", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  const selectedCover = GALLERY_IMAGES[1];
  const workId = await createApiWork(api, `cover-e2e-${Date.now()}`, 100, { cover: selectedCover });

  try {
    const replaced = await api.put(`/api/works/${workId}/images`, {
      data: GALLERY_IMAGES.map((image, index) => ({
        imageUrl: image.imageUrl,
        thumbUrl: image.thumbUrl,
        imageSize: 1024 + index,
        sortOrder: index,
      })),
    });
    expect(replaced.status()).toBe(200);

    const current = await api.get(`/api/works/${workId}`);
    expect(current.status()).toBe(200);
    const currentBody = await current.json();
    expect(currentBody.image_url).toBe(selectedCover.imageUrl);
    expect(currentBody.thumb_url).toBe(selectedCover.thumbUrl);
  } finally {
    await api.delete(`/api/works/${workId}`);
    await api.dispose();
  }
});

test("给不存在的作品添加图片会返回 404", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  try {
    const response = await api.post(`/api/works/missing-${Date.now()}/images`, {
      data: {
        imageUrl: GALLERY_IMAGES[0].imageUrl,
        thumbUrl: GALLERY_IMAGES[0].thumbUrl,
        imageSize: 1024,
      },
    });

    expect(response.status()).toBe(404);
  } finally {
    await api.dispose();
  }
});

test("只有封面的旧作品会把视频显示为可播放媒体", async ({ baseURL, request }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);
  const videoUrl = "https://example.com/originals/legacy-video.mp4";
  let workId = "";

  try {
    workId = await createApiWork(api, `legacy-video-e2e-${Date.now()}`, 200, {
      cover: { imageUrl: videoUrl, thumbUrl: videoUrl },
    });

    const images = await api.get(`/api/works/${workId}/images`);
    expect(images.status()).toBe(200);
    expect(await images.json()).toMatchObject([{ image_url: videoUrl, media_type: "video" }]);

    const detail = await request.get(`/work/${workId}`);
    expect(detail.status()).toBe(200);
    const html = await detail.text();
    expect(html).toContain("动态演示");
    expect(html).toContain("/og-default.jpg");
    expect(html).not.toContain("<video");
  } finally {
    if (workId) await api.delete(`/api/works/${workId}`);
    await api.dispose();
  }
});

test("替换只有封面旧数据的作品时会排队清理旧 R2 文件", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  const stamp = Date.now();
  const legacyCover = {
    imageUrl: `https://example.com/originals/legacy-${stamp}.png`,
    thumbUrl: `https://example.com/thumbnails/legacy-${stamp}.webp`,
  };
  const nextCover = {
    imageUrl: `https://example.com/originals/next-${stamp}.png`,
    thumbUrl: `https://example.com/thumbnails/next-${stamp}.webp`,
  };
  const workId = await createApiWork(api, `legacy-cover-e2e-${stamp}`, 200, { cover: legacyCover });

  try {
    const current = await api.get(`/api/works/${workId}`);
    expect(current.status()).toBe(200);
    const currentBody = await current.json();
    await new Promise((resolve) => setTimeout(resolve, 1200));

    const saved = await api.put(`/api/works/${workId}/save`, {
      data: {
        title: `legacy-cover-e2e-${stamp}-updated`,
        description: "updated description",
        tags: ["legacy", "e2e"],
        software: [],
        workDate: "2026-06",
        imageUrl: nextCover.imageUrl,
        thumbUrl: nextCover.thumbUrl,
        imageSize: 2048,
        sizeWeight: 1,
        expectedUpdatedAt: currentBody.updated_at,
        images: [{ ...nextCover, imageSize: 2048, sortOrder: 0 }],
      },
    });
    expect(saved.status()).toBe(200);

    const imageJob = await findR2DeleteJobContaining(legacyCover.imageUrl);
    const thumbJob = await findR2DeleteJobContaining(legacyCover.thumbUrl);
    expect(imageJob.rows.length).toBeGreaterThan(0);
    expect(thumbJob.rows.length).toBeGreaterThan(0);
  } finally {
    await api.delete(`/api/works/${workId}`);
    await api.dispose();
  }
});

test("后台容量页提供立即清理入口", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  await clearR2DeleteJobs();
  const adminBaseURL = toAdminBaseURL(baseURL);
  await page.goto(`${adminBaseURL}/admin?key=${ADMIN_SECRET}`);
  await page.goto(`${adminBaseURL}/admin?tab=storage`);

  const cleanupButton = page.getByRole("button", { name: "立即清理" });
  await expect(cleanupButton).toBeVisible();
  await cleanupButton.click();
  await expect(page.getByText(/已清理|没有需要清理的内容/)).toBeVisible();
});

test("后台连续排序不会因为本地版本号过期而冲突", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  const titleA = `sort-a-e2e-${Date.now()}`;
  const titleB = `sort-b-e2e-${Date.now()}`;
  const baseSortOrder = Date.now();
  const workAId = await createApiWork(api, titleA, baseSortOrder);
  const workBId = await createApiWork(api, titleB, baseSortOrder - 1);

  try {
    const adminBaseURL = toAdminBaseURL(baseURL);
    await page.goto(`${adminBaseURL}/admin?key=${ADMIN_SECRET}`);
    await page.goto(`${adminBaseURL}/admin?tab=works`);
    await expect(workRow(page, titleA)).toBeVisible();
    await expect(workRow(page, titleB)).toBeVisible();
    await page.waitForTimeout(1200);

    const firstReorder = await waitForReorderResponse(page, () =>
      workRow(page, titleA).getByRole("button", { name: "下移排序" }).click()
    );
    expect(firstReorder.status()).toBe(200);

    const moveBackButton = workRow(page, titleB).getByRole("button", { name: "下移排序" });
    await expect(moveBackButton).toBeEnabled();
    const secondReorder = await waitForReorderResponse(page, () => moveBackButton.click());
    expect(secondReorder.status()).toBe(200);

    await expect(page.getByText("排序冲突，已刷新，请重试")).toHaveCount(0);
  } finally {
    await api.delete(`/api/works/${workAId}`);
    await api.delete(`/api/works/${workBId}`);
    await api.dispose();
  }
});

test("作品编辑保存用单个接口同步基础信息和图片列表", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  const title = `atomic-save-e2e-${Date.now()}`;
  const workId = await createApiWork(api, title, 300);
  const selectedCover = GALLERY_IMAGES[2];

  try {
    const current = await api.get(`/api/works/${workId}`);
    expect(current.status()).toBe(200);
    const currentBody = await current.json();
    const updatedTitle = `${title}-updated`;
    await new Promise((resolve) => setTimeout(resolve, 1200));

    const saved = await api.put(`/api/works/${workId}/save`, {
      data: {
        title: updatedTitle,
        description: "updated description",
        tags: ["atomic", "e2e"],
        software: ["Blender"],
        workDate: "2026-06",
        imageUrl: selectedCover.imageUrl,
        thumbUrl: selectedCover.thumbUrl,
        imageSize: 2048,
        sizeWeight: 1.4,
        expectedUpdatedAt: currentBody.updated_at,
        images: GALLERY_IMAGES.map((image, index) => ({
          imageUrl: image.imageUrl,
          thumbUrl: image.thumbUrl,
          imageSize: 2048 + index,
          sortOrder: index,
        })),
      },
    });
    expect(saved.status()).toBe(200);

    const [updated, images] = await Promise.all([
      api.get(`/api/works/${workId}`),
      api.get(`/api/works/${workId}/images`),
    ]);
    expect(updated.status()).toBe(200);
    expect(images.status()).toBe(200);

    const updatedBody = await updated.json();
    expect(updatedBody.title).toBe(updatedTitle);
    expect(updatedBody.image_url).toBe(selectedCover.imageUrl);
    expect(updatedBody.thumb_url).toBe(selectedCover.thumbUrl);

    const imageBody = await images.json();
    expect(imageBody.map((image: { image_url: string }) => image.image_url)).toEqual(GALLERY_IMAGES.map((image) => image.imageUrl));

    const staleSave = await api.put(`/api/works/${workId}/save`, {
      data: {
        title: "stale update",
        description: "stale",
        tags: [],
        software: [],
        workDate: "",
        imageUrl: GALLERY_IMAGES[0].imageUrl,
        thumbUrl: GALLERY_IMAGES[0].thumbUrl,
        imageSize: 1,
        sizeWeight: 1,
        expectedUpdatedAt: currentBody.updated_at,
        images: [GALLERY_IMAGES[0]],
      },
    });
    expect(staleSave.status()).toBe(409);
  } finally {
    await api.delete(`/api/works/${workId}`);
    await api.dispose();
  }
});

test.describe("手机端相册式滑动预览", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("横向拖拽到中途时会同时露出当前图和下一张", async ({ page, baseURL }) => {
    await page.goto(`${baseURL}/work/${createdWorkId}`);
    await page.getByRole("button", { name: /第 1 个媒体/ }).click();

    const viewer = page.locator("[data-gallery-viewer]");
    const track = page.locator("[data-gallery-track]");
    const currentSlide = page.locator('[data-gallery-slide="0"]');
    const nextSlide = page.locator('[data-gallery-slide="1"]');

    await expect(track).toBeVisible();

    const box = await viewer.boundingBox();
    if (!box) throw new Error("viewer box not found");

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - box.width * 0.42, box.y + box.height / 2, { steps: 12 });

    const currentBox = await currentSlide.boundingBox();
    const nextBox = await nextSlide.boundingBox();
    if (!currentBox || !nextBox) throw new Error("gallery slide boxes not found");

    expect(currentBox.x).toBeLessThan(box.x);
    expect(nextBox.x).toBeLessThan(box.x + box.width);
    expect(nextBox.x + nextBox.width).toBeGreaterThan(box.x + box.width * 0.55);

    await page.mouse.up();
    await expect(page.getByRole("dialog").locator("text=02 / 03")).toBeVisible();
  });
});
