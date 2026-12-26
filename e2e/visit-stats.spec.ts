import { createClient } from "@libsql/client";
import { expect, test } from "@playwright/test";
import { BASE_SCHEMA_SQL } from "../lib/schema";
import { readVisitStats } from "../lib/visit-stats";
import { toAdminBaseURL } from "./admin-api";
import { loginEditor } from "./work-draft-helpers";

const now = new Date("2027-01-01T04:00:00Z");
const windows = "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Edg/140.0";
const wechat = "Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36 MicroMessenger/8.0";
const ios = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2) CriOS/119.0 Mobile Safari/605.1";

async function report(empty = false, site = "https://portfolio.example.test") {
  const client = createClient({ url: "file::memory:" });
  try {
    await client.executeMultiple(BASE_SCHEMA_SQL);
    if (!empty) {
      await client.execute("INSERT INTO works (id, title, description, image_url, thumb_url) VALUES ('example', '模型与材质', '', '', '')");
      const rows = [
        ["2027-01-01 02:07:00", "/work/example", "network-a", windows, site],
        ["2027-01-01 02:06:00", "/", "network-a", windows, ""],
        ["2026-12-31 16:00:00", "/", "", wechat, "https://weixin110.qq.com/path?private=1"],
        ["2026-12-31 15:59:59", "/", "old-unknown", ios, ""],
        ["2026-12-25 16:00:00", "/work/example", "network-a", windows, ""],
        ["2026-12-25 15:59:59", "/", "network-b", "Unknown", ""],
        ["2026-12-18 15:59:59", "/", "network-b", "Unknown", ""],
      ];
      await client.batch(rows.map((row, i) => ({
        sql: "INSERT INTO visits (id, created_at, path, ip_hash, user_agent, referrer) VALUES (?, ?, ?, ?, ?, ?)",
        args: [String(i), ...row],
      })), "write");
    }
    return await readVisitStats(client, "old-unknown", now);
  } finally {
    client.close();
  }
}

test("跨年时按北京自然日统计，缺失 IP 只计访问，跨天同一 IP 不累加", async () => {
  const stats = await report();
  expect(stats).toMatchObject({
    totalVisits: 7, uniqueVisitors: 2, totalWorkVisits: 2, firstDate: "2026-12-18",
    todayVisits: 3, todayVisitors: 1, todayWorkVisits: 1,
    weekVisits: 5, weekVisitors: 1, weekWorkVisits: 2,
  });
  expect(stats.daily).toHaveLength(14);
  expect(stats.daily[0]).toMatchObject({ date: "2026-12-19", visits: 0 });
  expect(stats.daily.at(-1)).toMatchObject({ date: "2027-01-01", visits: 3 });
  expect(stats.daily.slice(-7).reduce((sum, day) => sum + day.visits, 0)).toBe(stats.weekVisits);
  expect(stats.topPages.map(({ title, visits }) => [title, visits])).toEqual([["首页", 5], ["模型与材质", 2]]);
  expect(stats.recent.map((visit) => visit.network)).toEqual([1, 1, null, null, 1, 2, 2]);
  expect(stats.recent[0]).toMatchObject({ device: "电脑", browser: "Edge", platform: "Windows" });
  expect(stats.recent[2]).toMatchObject({ device: "手机", browser: "微信", platform: "Android", referrer: "https://weixin110.qq.com" });
  expect(stats.recent[3]).toMatchObject({ device: "手机", browser: "Chrome", platform: "iOS" });
  expect(JSON.stringify(stats)).not.toMatch(/network-[ab]|old-unknown|ip_hash|private=1|Mozilla/);
});

test("新站无访问时仍显示完整的 14 天零值", async () => {
  const stats = await report(true);
  expect(stats).toMatchObject({ firstDate: null, totalVisits: 0, uniqueVisitors: 0, topPages: [], recent: [] });
  expect(stats.daily).toHaveLength(14);
  expect(stats.daily.every((day) => day.visits === 0 && day.visitors === 0)).toBe(true);
});

test.describe("访客后台", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("时间不随管理员时区偏移，可筛选作品及相同 IP，手机能看完整来源", async ({ page, baseURL }) => {
    const stats = await report(false, toAdminBaseURL(baseURL!));
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    let fail = false;
    await page.route("**/api/visits", (route) => fail
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: stats }));
    await page.setViewportSize({ width: 390, height: 850 });
    await loginEditor(page, baseURL!, "/admin?tab=visitors");
    const panel = page.getByRole("tabpanel", { name: "访客" });
    const rows = panel.locator("tbody tr");
    await expect(rows).toHaveCount(7);
    await expect(page.getByRole("tab", { name: "访客" })).toBeInViewport({ ratio: 0.95 });
    await expect(panel.getByRole("button", { name: "刷新" })).toBeInViewport();
    await expect(rows.first()).toContainText("今天 10:07");
    await expect(rows.first()).toContainText("站内跳转");
    await expect(rows.nth(1)).toContainText("未提供来源");
    await expect(rows.nth(2)).toContainText("今天 00:00");
    await expect(rows.nth(3)).toContainText("2026/12/31 23:59");
    await panel.getByRole("button", { name: "只看作品" }).click();
    await expect(rows).toHaveCount(2);
    await rows.first().getByRole("button", { name: "查看 IP 01 的 3 条记录" }).click();
    await expect(rows).toHaveCount(3);
    await panel.getByRole("button", { name: /清除筛选/ }).click();
    await expect(rows).toHaveCount(7);
    await panel.locator("summary").click();
    await expect(panel.getByText(/多人共用网络/).first()).toBeVisible();
    for (const width of [820, 680, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      await expect(rows.nth(2)).toContainText("weixin110.qq.com");
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    fail = true;
    await panel.getByRole("button", { name: "刷新" }).click();
    await expect(panel.getByRole("alert")).toContainText("刷新失败");
    await expect(rows).toHaveCount(7);
    expect(errors).toEqual([]);
  });
});
