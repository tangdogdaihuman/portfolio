import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@libsql/client";
import type { DraftRecord } from "../lib/work-content";
import { E2E_DATABASE_URL, newAdminApi } from "./admin-api";
import { cleanupWork, loginEditor, makeSource } from "./work-draft-helpers";

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

function saved(page: Page) {
  return expect(page.locator(".studio-status")).toContainText("草稿已保存到服务器", { timeout: 12000 });
}

test("编辑、重开、对比与发布沿用同一份素材和排版，私有章节只在作者端可见", async ({ page, baseURL, request, browser }) => {
  test.setTimeout(60000);
  const api = await newAdminApi(baseURL!);
  const { id, title } = await makeSource(api);
  const reader = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const path = `/admin?tab=edit&work=${id}`;
  const first = "先确认视角\n再比较两次输出";
  const secret = "尚未采用的尝试";
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await loginEditor(page, baseURL!, path);
    await page.getByLabel("标题", { exact: true }).fill("完成的作品");
    await page.getByLabel("本人负责").fill("局部材质");
    await page.getByLabel("英文副标题").fill("Texture Study");
    await button(page, "预览第 2 项媒体").click();
    await button(page, "详情首图").click();
    await page.getByLabel("图注", { exact: true }).fill("细节");
    await button(page, "将第 1 项媒体设为封面").click();
    await button(page, "＋ 制作过程").click();
    await page.getByLabel("笔记标题").fill("处理顺序");
    await page.getByLabel("想解决什么问题？").fill("先选取适合比较的局部");
    await page.getByLabel("随作品发布").check();
    await button(page, "＋ 技术实验").click();
    await page.getByLabel("笔记标题").fill("两次输出");
    await page.getByLabel("想验证什么？").fill(first);
    await page.getByRole("button", { name: /^选择素材 1/ }).click();
    await page.getByRole("button", { name: /^选择素材 2/ }).click();
    await button(page, "互换左右").click();
    await button(page, "替换配图 2").click();
    await page.getByRole("button", { name: /^选择素材 3/ }).click();
    await page.getByLabel("配图 1 的专用图注").fill("试验一");
    await page.getByLabel("配图 2 的专用图注").fill("试验二");
    await page.getByLabel("两图机位").check();
    await button(page, "＋ 添加参数").click();
    await page.getByLabel("第 1 行参数名").fill("贴图尺寸");
    await page.getByLabel("第 1 行数值").fill("2048");
    await page.getByLabel("第 1 行单位").fill("px");
    await page.getByLabel("随作品发布").check();
    await button(page, "上移笔记 2").click();
    await expect(page.getByRole("slider", { name: "拖动比较两个版本" })).toBeVisible();
    await button(page, "＋ AI 工作流").click();
    await page.getByLabel("AI 做了哪一步？").fill(secret);
    await page.getByLabel("你接手做了什么？").fill("筛选");
    await button(page, "前移第 3 项媒体").click();
    await saved(page);
    expect((await (await request.get(`/api/works/${id}`)).json()).title).toBe(title);
    const draft = await (await api.get(`/api/work-drafts/${id}`)).json() as DraftRecord;
    const { assets, notes } = draft.content;
    expect(notes.map((note) => note.kind)).toEqual(["research", "process", "ai"]);
    expect(notes[0].placements.map((p) => p.mediaId)).toEqual([assets[2].id, assets[1].id]);
    expect(draft.content.coverId).toBe(assets[0].id);
    expect(draft.content.heroId).toBe(assets[2].id);

    await page.reload();
    await expect(page.getByLabel("标题", { exact: true })).toHaveValue("完成的作品");
    await button(page, "手机").click();
    const preview = page.locator(".studio-preview-page");
    await expect.poll(() => preview.evaluate((element) => element.clientWidth)).toBe(390);
    await expect(preview.locator(".folio-entry")).toHaveCount(2);
    await expect(preview).not.toContainText(secret);
    await page.locator(".studio-note-head").getByRole("button", { name: /两次输出/ }).click();
    await expect(page.getByLabel("想验证什么？")).toHaveValue(first);
    await expect(page.getByLabel("配图 1 的专用图注")).toHaveValue("试验一");
    await expect(page.getByLabel("两图机位")).toBeChecked();
    await page.setViewportSize({ width: 390, height: 844 });
    const field = page.getByLabel("怎么做的，结果如何？");
    await field.fill("补上观察结果");
    await field.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(2, 5));
    const pane = page.locator(".studio-write");
    const top = await pane.evaluate((element) => element.scrollTop);
    await button(page, "整页预览").click();
    await expect(preview).toBeVisible();
    await expect(preview.locator("h1")).toHaveText("完成的作品");
    await page.locator(".studio-toolbar").getByRole("button", { name: "返回编辑" }).click();
    await expect(field).toBeFocused();
    expect(await field.evaluate((input: HTMLTextAreaElement) => [input.selectionStart, input.selectionEnd])).toEqual([2, 5]);
    expect(Math.abs((await pane.evaluate((element) => element.scrollTop)) - top)).toBeLessThanOrEqual(2);
    await saved(page);
    await button(page, "发布更新").click();
    await expect(page.getByRole("heading", { name: "完成的作品" })).toBeVisible();
    await reader.goto(`${baseURL}/work/${id}`);
    await expect(reader.getByRole("heading", { name: "完成的作品" })).toBeVisible();
    await expect(reader.locator(".folio-credit")).toContainText("局部材质");
    await expect(reader.locator(".folio-gallery figcaption")).toContainText("细节");
    await expect(reader.getByText(secret)).toHaveCount(0);
    await expect(reader.getByText("想验证什么？")).toHaveCount(0);
    await expect(reader.locator(".folio-entry-body")).toHaveCount(0);
    await button(reader, "制作笔记").click();
    const slider = reader.getByRole("slider", { name: "拖动比较两个版本" });
    await expect(slider).toBeVisible();
    await slider.press("ArrowRight");
    await expect(slider).toHaveValue("51");
    await button(reader, "B · 试验二").click();
    await expect(slider).toHaveValue("0");
    await expect(reader.locator(".folio-parameters")).toContainText("2048 px");
    await reader.reload();
    await expect(slider).toBeVisible();
    await expect(reader.locator(".folio-entry-body")).toContainText("补上观察结果");
    const snapshot = (await (await api.get(`/api/work-drafts/${id}`)).json()) as DraftRecord;
    expect(snapshot.synced).toBe(true);
    expect(snapshot.content.notes[2].first).toBe(secret);
  } finally {
    await reader.close();
    await cleanupWork(api, id);
    await api.dispose();
  }
});

test("机甲笔记分开说明 AI 和本人工作，中文输入法选词前不把拼音存入草稿", async ({ baseURL, page, browserName }) => {
  test.skip(browserName !== "chromium", "需要 Chromium 输入法模拟");
  const api = await newAdminApi(baseURL!);
  const { id } = await makeSource(api, 1);
  const path = `/admin?tab=edit&work=${id}`;
  const url = `/api/work-drafts/${id}`;
  try {
    await loginEditor(page, baseURL!, path);
    await page.getByLabel("标题", { exact: true }).fill("Q 版机甲");
    await button(page, "＋ AI 工作流").click();
    await page.getByLabel("笔记标题").fill("零件与组装");
    await page.getByLabel("AI 做了哪一步？").fill("用 Tripo 分别生成机甲零件");
    await page.getByLabel("随作品发布").check();
    const input = page.getByLabel("你接手做了什么？");
    await input.fill("导入 ZBrush，");
    await saved(page);
    const ime = await page.context().newCDPSession(page);
    await ime.send("Input.imeSetComposition", { text: "pinzhuang", selectionStart: 9, selectionEnd: 9 });
    await expect(input).toHaveValue("导入 ZBrush，pinzhuang");
    await page.waitForTimeout(1150);
    await expect(input).toBeFocused();
    const interim = await (await api.get(url)).json() as DraftRecord;
    expect(interim.content.notes[0].second).toBe("导入 ZBrush，");
    await ime.send("Input.insertText", { text: "拼装成完整机甲" });
    await expect(input).toHaveValue("导入 ZBrush，拼装成完整机甲");
    await saved(page);
    await expect(input).toBeFocused();
    await ime.detach();
    await button(page, "发布更新").click();
    await expect(page.getByText("作品更新已发布", { exact: true })).toBeVisible();
    await page.goto(`/work/${id}`);
    await button(page, "制作笔记").click();
    const note = page.locator(".folio-entry-body");
    await expect(note).toContainText("AI 辅助用 Tripo 分别生成机甲零件");
    await expect(note).toContainText("个人制作导入 ZBrush，拼装成完整机甲");
    await expect(note).not.toContainText("pinzhuang");
  } finally {
    await cleanupWork(api, id);
    await api.dispose();
  }
});

test("新建草稿可通过另一浏览器继续，复用一张旧图即可发布", async ({ baseURL, page, browser }) => {
  const api = await newAdminApi(baseURL!);
  const { id: source } = await makeSource(api, 1);
  const phone = await browser.newPage({ viewport: { width: 320, height: 690 } });
  let id = "";
  try {
    await loginEditor(page, baseURL!, "/admin?tab=add");
    await page.getByLabel("标题", { exact: true }).fill("跨设备草稿");
    await page.locator(".studio-reuse summary").click();
    await page.getByLabel("复用素材的来源作品").selectOption(source);
    await button(page, "复用第 1 项素材").click();
    await saved(page);
    await expect(page).toHaveURL(/draft=/);
    id = new URL(page.url()).searchParams.get("draft")!;
    await page.close();
    await loginEditor(phone, baseURL!, "/admin");
    const row = phone.getByRole("heading", { name: "跨设备草稿" }).locator("../..");
    await expect(row).toContainText("私有草稿");
    await row.getByRole("button", { name: "继续编辑" }).click();
    await expect(phone.getByLabel("标题", { exact: true })).toHaveValue("跨设备草稿");
    await expect(phone.getByText("已选 1 项素材")).toBeVisible();
    await phone.getByLabel("简介", { exact: true }).fill("一张图也能发布");
    await saved(phone);
    const fits = await phone.locator(".studio-write").evaluate((el) =>
      el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= window.innerWidth);
    expect(fits).toBe(true);
    await button(phone, "整页预览").click();
    await expect(phone.locator(".studio-preview h1")).toHaveText("跨设备草稿");
    await expect(phone.locator(".folio-rail,.folio-journal,.folio-actions")).toHaveCount(0);
    await button(phone, "发布作品").click();
    await expect(phone.getByText("作品已发布", { exact: true })).toBeVisible();
    expect((await (await api.get(`/api/works/${id}`)).json()).description).toBe("一张图也能发布");
  } finally {
    await phone.close();
    if (id) await cleanupWork(api, id);
    await cleanupWork(api, source);
    await api.dispose();
  }
});

test("两个标签页同时编辑时可另存冲突版本，配图引用和原作品都保留", async ({ baseURL, page, request }) => {
  const api = await newAdminApi(baseURL!);
  const { id, title } = await makeSource(api, 2);
  const other = await page.context().newPage();
  let copyId = "";
  try {
    await loginEditor(page, baseURL!, `/admin?tab=edit&work=${id}`);
    await expect(page.getByLabel("标题", { exact: true })).toHaveValue(title);
    await other.goto(page.url());
    const field = other.getByLabel("标题", { exact: true });
    await expect(field).toHaveValue(title);
    await page.getByLabel("标题", { exact: true }).fill("先保存的修改");
    await saved(page);
    await field.fill("另一个标签页的修改");
    await button(other, "＋ 制作过程").click();
    await other.getByRole("button", { name: /^选择素材 2/ }).click();
    await expect(other.locator(".studio-status")).toHaveText("版本冲突");
    await expect(button(other, "发布更新")).toBeDisabled();
    await expect(field).toHaveValue("另一个标签页的修改");
    const response = other.waitForResponse((res) => res.request().method() === "PUT" && res.url().includes("/api/work-drafts/"));
    await button(other, "另存为新草稿").click();
    const copy = await response;
    copyId = copy.url().split("/").at(-1)!;
    expect(copy.ok()).toBeTruthy();
    expect(copyId).not.toBe(id);
    const original = await (await api.get(`/api/work-drafts/${id}`)).json() as DraftRecord;
    const duplicate = await (await api.get(`/api/work-drafts/${copyId}`)).json() as DraftRecord;
    expect(original.content.title).toBe("先保存的修改");
    expect(duplicate.content.title).toBe("另一个标签页的修改");
    expect(duplicate.baseUpdatedAt).toBeNull();
    expect(duplicate.content.notes[0].placements[0].mediaId).toBe(duplicate.content.assets[1].id);
    expect(duplicate.content.assets[1].id).not.toBe(original.content.assets[1].id);
    expect(duplicate.content.assets[1].imageUrl).toBe(original.content.assets[1].imageUrl);
    expect((await (await request.get(`/api/works/${id}`)).json()).title).toBe(title);
    expect((await request.get(`/api/works/${copyId}`)).status()).toBe(404);
  } finally {
    await other.close();
    if (copyId && copyId !== id) await cleanupWork(api, copyId);
    await cleanupWork(api, id);
    await api.dispose();
  }
});

test("断网和登录失效后仍可重试保存，放弃草稿需确认", async ({ baseURL, page }) => {
  const api = await newAdminApi(baseURL!);
  let failures = 0;
  let id = "";
  await page.route("**/api/work-drafts/*", (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    id = route.request().url().split("/").at(-1)!;
    failures++;
    if (failures === 1) return route.abort("internetdisconnected");
    if (failures === 2) return route.fulfill({ status: 401, json: {} });
    return route.continue();
  });
  try {
    await loginEditor(page, baseURL!, "/admin?tab=add");
    const title = page.getByLabel("标题", { exact: true });
    await title.fill("离线时的改动");
    await expect(page.getByText(/网络连接中断/)).toBeVisible();
    await button(page, "重试保存").click();
    await expect(page.getByRole("link", { name: "重新登录" })).toBeVisible();
    await expect(title).toHaveValue("离线时的改动");
    await button(page, "重试保存").click();
    await saved(page);
    await button(page, "放弃草稿").click();
    await expect(page.getByRole("dialog")).toContainText("已发布的版本");
    await button(page, "取消").click();
    await expect(title).toHaveValue("离线时的改动");
    await button(page, "放弃草稿").click();
    await button(page, "确认放弃").click();
    await expect(page.locator(".studio")).toHaveCount(0);
    expect(await (await api.get(`/api/work-drafts/${id}`)).json()).toBeNull();
  } finally {
    if (id) await cleanupWork(api, id);
    await api.dispose();
  }
});

test("多文件上传期间可以输入，只重试失败的文件，已保存素材不会重复添加", async ({ baseURL, page }) => {
  const api = await newAdminApi(baseURL!);
  const db = createClient({ url: E2E_DATABASE_URL });
  const counts = new Map<number, number>();
  const uploadedKeys: string[] = [];
  let id = "";
  let finish: () => void = () => {};
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  await page.route("**/api/upload/presigned", async (route) => {
    const data = route.request().postDataJSON();
    counts.set(data.fileSize, (counts.get(data.fileSize) ?? 0) + 1);
    if (data.fileSize === 17 && counts.get(17) === 1) {
      return route.fulfill({ status: 503, json: { message: "模拟失败" } });
    }
    const response = await route.fetch();
    const json = await response.json();
    return route.fulfill({ json: { ...json, uploadUrl: "/test-upload/" + json.originalKey } });
  });
  await page.route("**/test-upload/**", async (route) => {
    await pending;
    await route.fulfill({ status: 200 });
  });
  await page.route("**/api/upload/process", async (route) => {
    const { originalKey } = route.request().postDataJSON();
    uploadedKeys.push(originalKey);
    const result = await db.execute({
      sql: "UPDATE work_draft_media SET ready = 1 WHERE original_key = ? RETURNING thumb_key",
      args: [originalKey],
    });
    return route.fulfill({ json: {
      imageUrl: "/api/work-media/" + originalKey, thumbUrl: "/api/work-media/" + result.rows[0].thumb_key,
    } });
  });
  await page.route("**/api/work-media/**", (route) => route.fulfill({
    contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"),
  }));
  try {
    await loginEditor(page, baseURL!, "/admin?tab=add");
    await page.locator("#add-work-files").setInputFiles([
      { name: "one.png", mimeType: "image/png", buffer: Buffer.alloc(25) },
      { name: "two.png", mimeType: "image/png", buffer: Buffer.alloc(17) },
    ]);
    await expect(page.getByRole("progressbar")).toBeVisible();
    await page.getByLabel("标题", { exact: true }).fill("上传时写下的标题");
    await page.getByLabel("简介", { exact: true }).fill("保留这段文字");
    finish();
    await expect(page.getByText("已选 1 项素材")).toBeVisible();
    await expect(page.getByText(/two.png.*模拟失败/)).toBeVisible();
    await expect(button(page, "发布作品")).toBeDisabled();
    await button(page, "重试").click();
    await expect(page.getByText("已选 2 项素材")).toBeVisible();
    await button(page, "预览第 2 项媒体").click();
    await page.getByLabel("素材公开范围").selectOption("private");
    await saved(page);
    await expect(page).toHaveURL(/draft=/);
    id = new URL(page.url()).searchParams.get("draft")!;
    const draft = (await (await api.get(`/api/work-drafts/${id}`)).json()) as DraftRecord;
    expect(draft.content).toMatchObject({ title: "上传时写下的标题", description: "保留这段文字" });
    expect(draft.content.assets.map((asset) => asset.access)).toEqual(["gallery", "private"]);
    expect(counts.get(25)).toBe(1);
    expect(counts.get(17)).toBe(2);
    await expect(page.locator(".studio-preview .folio-rail")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText("已选 2 项素材")).toBeVisible();
    await expect(page.getByLabel("简介", { exact: true })).toHaveValue("保留这段文字");
  } finally {
    finish();
    if (id) await cleanupWork(api, id);
    for (const key of uploadedKeys) {
      await db.execute({ sql: "DELETE FROM r2_delete_jobs WHERE instr(urls_json, ?) > 0", args: [key] });
      await db.execute({ sql: "DELETE FROM work_draft_media WHERE original_key = ?", args: [key] });
    }
    await api.dispose();
    db.close();
  }
});
