import { expect, test } from "@playwright/test";
import { ADMIN_SECRET, newAdminApi, toAdminBaseURL } from "./admin-api";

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
