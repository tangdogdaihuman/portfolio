import { test, expect } from "@playwright/test";
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { signToken, verifyToken } from "../lib/auth";
import { reportApiError } from "../lib/monitoring";
import { readJsonBody } from "../lib/request-body";
import { newAdminApi } from "./admin-api";
import { cleanupWork, loginEditor, makeSource } from "./work-draft-helpers";

test("会话必须完整匹配签发格式，额外片段不被接受", () => {
  const secret = randomUUID();
  const session = signToken(secret);
  expect(verifyToken(session, secret)).toBe(true);
  expect(verifyToken(session + ".extra", secret)).toBe(false);
  expect(verifyToken(session + "!", secret)).toBe(false);
});

test("限制实际读取的 JSON 字节数，保留分块中文", async () => {
  const makeRequest = () => {
    const bytes = new TextEncoder().encode(JSON.stringify("作品"));
    return new NextRequest("http://localhost/", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 2));
          controller.enqueue(bytes.subarray(2));
          controller.close();
        },
      }),
    });
  };
  const exact = await readJsonBody(makeRequest(), 8);
  expect(exact).toEqual({ ok: true, data: "作品" });
  const large = await readJsonBody(makeRequest(), 7);
  expect(!large.ok && large.response.status).toBe(413);
});

test("登录和访问记录只接收小型请求，返回明确的大小错误", async ({ request, baseURL }) => {
  for (const path of ["/api/auth/login", "/api/visits"]) {
    const response = await request.post(path, {
      headers: { origin: baseURL!, "user-agent": "Mozilla/5.0" },
      data: { path: "/", description: "示例".repeat(4000) },
    });
    expect(response.status()).toBe(413);
    expect((await response.json()).code).toBe("PAYLOAD_TOO_LARGE");
  }
});

test("服务异常只保留诊断类别，不向日志和监控发送原文", () => {
  const webhook = process.env.MONITORING_WEBHOOK_URL;
  const fetcher = globalThis.fetch;
  const logger = console.error;
  const reports: string[] = [];
  try {
    process.env.MONITORING_WEBHOOK_URL = "https://monitor.example.invalid";
    console.error = (_prefix, event) => reports.push(event);
    globalThis.fetch = async (_url, init) => {
      reports.push(String(init?.body));
      return new Response();
    };
    const error = Object.assign(new TypeError("private-diagnostic"), {
      code: "ECONNRESET",
      $metadata: { httpStatusCode: 503, requestId: "private-request" },
      extra: "private-property",
    });
    reportApiError({ scope: "monitor.test", error });
    expect(reports).toHaveLength(2);
    for (const event of reports) {
      expect(event).toContain("monitor.test");
      expect(event).toContain("TypeError");
      expect(event).toContain("ECONNRESET");
      expect(event).toContain("503");
      expect(event).not.toContain("private-");
    }
  } finally {
    if (webhook === undefined) delete process.env.MONITORING_WEBHOOK_URL;
    else process.env.MONITORING_WEBHOOK_URL = webhook;
    globalThis.fetch = fetcher;
    console.error = logger;
  }
});

test("登录过期后只保留后台选项卡和对应的作品或草稿编号", async ({ request }) => {
  for (const [start, target] of [
    ["/admin?tab=visitors&extra=ignore", "/admin?tab=visitors"],
    ["/admin?tab=edit&work=example-1&draft=other", "/admin?tab=edit&work=example-1"],
    ["/admin?tab=add&draft=example_2", "/admin?tab=add&draft=example_2"],
    ["/admin?tab=edit&work=bad%2Fid", "/admin"],
    ["/admin/totp-setup?other=ignore", "/admin/totp-setup"],
  ]) {
    const response = await request.get(start, { maxRedirects: 0 });
    expect(response.status()).toBe(307);
    const location = new URL(response.headers().location, response.url());
    expect(location.pathname).toBe("/admin/login");
    expect(location.searchParams.get("redirect")).toBe(target);
  }
});

test("上传描述有独立的体积限制，重试编号必须简短", async ({ baseURL }) => {
  const api = await newAdminApi(baseURL!);
  try {
    for (const path of ["/api/upload/presigned", "/api/upload/process", "/api/documents"]) {
      const large = await api.post(path, { data: { extra: "x".repeat(17000) } });
      expect(large.status()).toBe(413);
      if (path === "/api/documents") continue;
      const invalid = await api.post(path, {
        data: { requestId: "a".repeat(129), fileSize: 123, contentType: "image/png" },
      });
      expect(invalid.status()).toBe(400);
    }
  } finally {
    await api.dispose();
  }
});

test("后台页面和管理数据都明确禁止缓存", async ({ baseURL }) => {
  const api = await newAdminApi(baseURL!);
  try {
    for (const path of ["/admin", "/admin/totp-setup", "/api/works", "/api/intro", "/api/detail-sections", "/api/visits"]) {
      const result = await api.get(path, { maxRedirects: 0 });
      expect(result.status(), path).toBe(200);
      expect(result.headers()["cache-control"], path).toContain("no-store");
    }
  } finally {
    await api.dispose();
  }
});

test("作品删除确认期间其他页面已保存，保留新版并刷新列表", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const { id, title } = await makeSource(api, 1);
  const path = "/api/works/" + id;
  try {
    await loginEditor(page, baseURL!, "/admin");
    const row = page.getByRole("heading", { name: title, exact: true }).locator("../../..");
    await row.getByRole("button", { name: "删除", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "删除作品" });
    await expect(dialog).toBeVisible();
    const changed = await api.put(path, { data: { title: title + " 已修改" } });
    expect(changed.ok()).toBe(true);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "DELETE"),
      dialog.getByRole("button", { name: "删除", exact: true }).click(),
    ]);
    expect(response.status()).toBe(409);
    await expect(page.getByRole("heading", { name: title + " 已修改" })).toBeVisible();
    expect((await (await api.get(path)).json()).title).toBe(title + " 已修改");
    const refreshed = page.getByRole("heading", { name: title + " 已修改" }).locator("../../..");
    await refreshed.getByRole("button", { name: "删除", exact: true }).click();
    await dialog.getByRole("button", { name: "删除", exact: true }).click();
    await expect(refreshed).toHaveCount(0);
    expect((await api.get(path)).status()).toBe(404);
  } finally {
    await cleanupWork(api, id);
    await api.dispose();
  }
});

test("栏目删除核对原文，其他页面的更新不会被删除", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const title = "栏目保护 " + randomUUID();
  const created = await api.post("/api/detail-sections", { data: { title, content: "第一版" } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const path = "/api/detail-sections/" + id;
  try {
    await loginEditor(page, baseURL!, "/admin?tab=detail");
    const textbox = page.getByRole("textbox", { name: title + " 内容" });
    await textbox.fill("本地未保存");
    await textbox.locator("../..").getByRole("button", { name: "删除", exact: true }).click();
    expect((await api.put(path, { data: { content: "新的正文" } })).ok()).toBe(true);
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith(path) && r.request().method() === "DELETE"),
      page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click(),
    ]);
    expect(response.status()).toBe(409);
    await expect(textbox).toHaveText("本地未保存");
    await expect(page.getByText(/栏目已在其他页面更改/)).toBeVisible();
    const sections = await (await api.get("/api/detail-sections")).json();
    expect(sections.find((row: { id: string }) => row.id === id).content).toBe("新的正文");
    const fresh = await api.delete(path, { data: { title, content: "新的正文" } });
    expect(fresh.ok()).toBe(true);
  } finally {
    await api.delete(path);
    await api.dispose();
  }
});

test("个人介绍保存冲突时保留本地内容，提醒离开且可重新加载", async ({ page, baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const original = await (await api.get("/api/intro")).json();
  try {
    await loginEditor(page, baseURL!, "/admin?tab=intro");
    const editor = page.locator("#intro-content");
    await expect(editor).toHaveValue(original.content);
    await editor.fill("本地修改");
    const saved = await api.put("/api/intro", { data: {
      content: "另一台设备的更新", tagline: "新副标题", expectedUpdatedAt: original.updatedAt,
    } });
    expect(saved.ok()).toBe(true);
    const [attempt] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/intro") && r.request().method() === "PUT"),
      page.getByRole("button", { name: "保存", exact: true }).click(),
    ]);
    expect(attempt.status()).toBe(409);
    await expect(editor).toHaveValue("本地修改");
    await expect(page.getByRole("alert").filter({ hasText: "其他页面" })).toBeVisible();
    await expect.poll(async () => (await (await api.get("/api/intro")).json()).content).toBe("另一台设备的更新");
    await page.getByRole("tab", { name: "作品列表" }).click();
    await page.getByRole("link", { name: "TZH. 回前台", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "放弃未保存的介绍" })).toBeVisible();
    await page.getByRole("button", { name: "取消", exact: true }).click();
    await page.getByRole("tab", { name: "个人介绍" }).click();
    await expect(editor).toHaveValue("本地修改");
    await page.getByRole("button", { name: "重新加载最新介绍" }).click();
    await page.getByRole("button", { name: "放弃并重新加载" }).click();
    await expect(editor).toHaveValue("另一台设备的更新");
    await editor.fill("重新编辑");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("已保存", { exact: true })).toBeVisible();
    await editor.fill("再次保存");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect.poll(async () => (await (await api.get("/api/intro")).json()).content).toBe("再次保存");
    await page.getByRole("link", { name: "TZH. 回前台", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);
  } finally {
    await api.put("/api/intro", { data: original });
    await api.dispose();
  }
});

test("手机直接打开后台标签时显示选中项，访客不预取作品、介绍和草稿", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const requests: string[] = [];
  page.on("request", (req) => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith("/api/") && req.method() === "GET") requests.push(path);
  });
  await loginEditor(page, baseURL!, "/admin?tab=visitors");
  await expect.poll(() => requests.includes("/api/visits")).toBe(true);
  expect(requests.filter((path) => ["/api/works", "/api/work-drafts", "/api/intro"].includes(path))).toEqual([]);
  await page.goto(new URL("/admin?tab=storage", page.url()).href);
  const selected = page.getByRole("tab", { name: "容量" });
  await expect(selected).toHaveAttribute("aria-selected", "true");
  await expect(selected).toBeInViewport({ ratio: 0.95 });
  await page.getByRole("tab", { name: "作品列表" }).click();
  await expect.poll(() => requests.includes("/api/work-drafts")).toBe(true);
  await page.getByRole("tab", { name: "个人介绍" }).click();
  await expect(page.locator("#intro-content")).toBeVisible();
});
