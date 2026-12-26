import { expect, test } from "@playwright/test";
import { ADMIN_SECRET, newAdminApi, toAdminBaseURL } from "./admin-api";

test("兼容旧版无正文删除，但缺失或损坏的 JSON 版本信息不会删栏目", async ({ baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const data = { title: "旧版栏目删除", content: "需要保留的内容" };
  const created = await api.post("/api/detail-sections", { data });
  expect(created.status()).toBe(201);
  const path = "/api/detail-sections/" + (await created.json()).id;
  try {
    const headers = { "content-type": "application/json" };
    for (const payload of ["", "null", "{", "{}"]) {
      const invalid = await api.delete(path, { headers, data: payload });
      expect(invalid.status()).toBe(400);
    }
    expect((await api.delete(path)).status()).toBe(200);
    expect((await api.delete(path)).status()).toBe(404);
  } finally {
    await api.delete(path, { data });
    await api.dispose();
  }
});

test("另一个会话保存栏目后，本地旧草稿不会覆盖它", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const title = `栏目冲突 ${Date.now()}`;
  let id = "";
  try {
    const created = await api.post("/api/detail-sections", { data: { title, content: "初始正文" } });
    expect(created.status(), await created.text()).toBe(201);
    id = (await created.json()).id as string;
    const adminUrl = toAdminBaseURL(baseURL!);
    const login = await page.request.post(`${adminUrl}/api/auth/login`, {
      headers: { origin: adminUrl },
      data: { key: ADMIN_SECRET },
    });
    expect(login.ok(), await login.text()).toBeTruthy();
    await page.goto(`${adminUrl}/admin`);
    await page.getByRole("tab", { name: "详细介绍" }).click();
    const editor = page.getByRole("textbox", { name: `${title} 内容` });
    await editor.fill("本地草稿");

    const updated = await api.put(`/api/detail-sections/${id}`, { data: { content: "另一会话的新正文" } });
    expect(updated.ok(), await updated.text()).toBeTruthy();
    const [attempt] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith(`/api/detail-sections/${id}`)),
      page.getByRole("button", { name: "保存全部" }).click(),
    ]);
    expect(attempt.status(), await attempt.text()).toBe(409);
    await expect(editor).toHaveText("本地草稿");
    const sections = await (await api.get("/api/detail-sections")).json();
    expect(sections.find((section: { id: string }) => section.id === id).content).toBe("另一会话的新正文");
  } finally {
    if (id) await api.delete(`/api/detail-sections/${id}`);
    await api.dispose();
  }
});

test("详细介绍排序持久化并保留正在编辑的内容", async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);
  const stamp = Date.now();
  const titles = ["a", "b", "c"].map((suffix) => `detail-order-e2e-${stamp}-${suffix}`);
  const sectionIds: string[] = [];

  try {
    for (const [index, title] of titles.entries()) {
      const created = await api.post("/api/detail-sections", {
        data: { title, content: "", sortOrder: 100 + index * 10 },
      });
      expect(created.status(), await created.text()).toBe(201);
      sectionIds.push((await created.json()).id as string);
    }

    const adminBaseURL = toAdminBaseURL(baseURL);
    await page.goto(`${adminBaseURL}/admin?key=${ADMIN_SECRET}`);
    await page.locator("#admin-tab-detail").click();
    const editor = page.getByRole("textbox", { name: `${titles[2]} 内容` });
    const moveUp = editor.locator("xpath=../..").getByRole("button", { name: "↑" });
    const draft = "这段还没有保存";
    await editor.fill(draft);

    const [reordered] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith("/api/detail-sections/reorder")),
      moveUp.click(),
    ]);
    expect(reordered.status(), await reordered.text()).toBe(200);

    const result = await api.get("/api/detail-sections");
    expect(result.status()).toBe(200);
    const sections = await result.json() as Array<{ id: string; title: string }>;
    expect(sections.filter((section) => sectionIds.includes(section.id)).map((section) => section.title))
      .toEqual([titles[0], titles[2], titles[1]]);
    await expect(editor).toHaveText(draft);

    await page.route("**/api/detail-sections/reorder", (route) => route.abort());
    const moveDown = editor.locator("xpath=../..").getByRole("button", { name: "↓" });
    await moveDown.click();
    await expect(page.getByText("栏目排序失败，请重试")).toBeVisible();
    await expect(editor).toHaveText(draft);
  } finally {
    for (const id of sectionIds) await api.delete(`/api/detail-sections/${id}`);
    await api.dispose();
  }
});
