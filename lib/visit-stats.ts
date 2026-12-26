import type { Client } from "@libsql/client";
import { projectPageTitle } from "./portfolio-browse";
import type { VisitRecord, VisitStats } from "./types";

export const WORK_PATH_PATTERN = /^\/work\/([^/?#\\]+)$/;
const DAY_MS = 86_400_000;
const BEIJING_OFFSET = 8 * 3_600_000;

export function referrerOrigin(value: string): string {
  if (!value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : "";
  } catch {
    return "";
  }
}

function describeDevice(ua: string): Pick<VisitRecord, "device" | "platform" | "browser"> {
  let platform = "";
  if (/ipad|macintosh.*mobile/i.test(ua)) platform = "iPadOS";
  else if (/iphone|ipod/i.test(ua)) platform = "iOS";
  else if (/android/i.test(ua)) platform = "Android";
  else if (/windows/i.test(ua)) platform = "Windows";
  else if (/mac os/i.test(ua)) platform = "macOS";
  else if (/cros\b/i.test(ua)) platform = "ChromeOS";
  else if (/linux/i.test(ua)) platform = "Linux";

  let device: VisitRecord["device"] = "未知设备";
  if (platform === "iPadOS" || (platform === "Android" && !/mobile/i.test(ua))) device = "平板";
  else if (platform === "iOS" || /mobile|android/i.test(ua)) device = "手机";
  else if (platform) device = "电脑";

  let browser = "";
  if (/micromessenger|wechat/i.test(ua)) browser = "微信";
  else if (/qqbrowser/i.test(ua)) browser = "QQ 浏览器";
  else if (/\bqq\//i.test(ua)) browser = "QQ";
  else if (/edg(?:e|a|ios)?\//i.test(ua)) browser = "Edge";
  else if (/firefox\/|fxios\//i.test(ua)) browser = "Firefox";
  else if (/opr\//i.test(ua)) browser = "Opera";
  else if (/samsungbrowser\//i.test(ua)) browser = "三星浏览器";
  else if (/; wv\)/i.test(ua)) browser = "应用内浏览器";
  else if (/chrome\/|crios\//i.test(ua)) browser = "Chrome";
  else if (/safari\//i.test(ua)) browser = "Safari";
  return { device, platform, browser };
}

export async function readVisitStats(db: Client, unknownHash: string, now = new Date()): Promise<VisitStats> {
  const localNow = now.getTime() + BEIJING_OFFSET;
  const dates = Array.from({ length: 14 }, (_, index) =>
    new Date(localNow - (13 - index) * DAY_MS).toISOString().slice(0, 10));
  const today = dates[13];
  const until = "created_at < datetime(?, '+1 day', '-8 hours')";
  const since = "created_at >= datetime(?, '-8 hours')";
  const network = "NULLIF(NULLIF(ip_hash, ''), ?)";
  const counts = `COUNT(*) AS c, COUNT(DISTINCT ${network}) AS u,
    COUNT(CASE WHEN path LIKE '/work/%' THEN 1 END) AS works`;

  const [total, week, days, top, recent] = await db.batch([
    {
      sql: `SELECT ${counts}, date(MIN(created_at), '+8 hours') AS first_date FROM visits WHERE ${until}`,
      args: [unknownHash, today],
    },
    {
      sql: `SELECT ${counts} FROM visits WHERE ${since} AND ${until}`,
      args: [unknownHash, dates[7], today],
    },
    {
      sql: `SELECT date(created_at, '+8 hours') AS d, ${counts} FROM visits
            WHERE ${since} AND ${until} GROUP BY d`,
      args: [unknownHash, dates[0], today],
    },
    {
      sql: `SELECT path, COUNT(*) AS c FROM visits WHERE ${until} GROUP BY path ORDER BY c DESC, path ASC LIMIT 8`,
      args: [today],
    },
    {
      sql: `SELECT id, path, referrer, user_agent, created_at, ${network} AS network FROM visits
            WHERE ${until} ORDER BY created_at DESC, rowid DESC LIMIT 30`,
      args: [unknownHash, today],
    },
  ], "read");

  const workIds = new Set<string>();
  for (const row of [...top.rows, ...recent.rows]) {
    const id = WORK_PATH_PATTERN.exec(String(row.path))?.[1];
    if (id) workIds.add(id);
  }
  const titles = new Map<string, string>([["/", "首页"]]);
  if (workIds.size) {
    const works = await db.execute({
      sql: `SELECT id, title FROM works WHERE id IN (${Array(workIds.size).fill("?").join(", ")})`,
      args: [...workIds],
    });
    for (const row of works.rows) {
      titles.set(`/work/${row.id}`, projectPageTitle(String(row.id), String(row.title)));
    }
  }
  const title = (path: string) => titles.get(path) || "作品已下架或地址失效";
  const byDate = new Map(days.rows.map((row) => [row.d, row]));
  const daily = dates.map((date) => {
    const row = byDate.get(date);
    return { date, visits: Number(row?.c ?? 0), visitors: Number(row?.u ?? 0), workVisits: Number(row?.works ?? 0) };
  });
  const networks = new Map<string, number>();
  return {
    firstDate: total.rows[0].first_date as string | null,
    totalVisits: Number(total.rows[0].c),
    uniqueVisitors: Number(total.rows[0].u),
    totalWorkVisits: Number(total.rows[0].works),
    todayVisits: daily[13].visits,
    todayVisitors: daily[13].visitors,
    todayWorkVisits: daily[13].workVisits,
    weekVisits: Number(week.rows[0].c),
    weekVisitors: Number(week.rows[0].u),
    weekWorkVisits: Number(week.rows[0].works),
    daily,
    topPages: top.rows.map((row) => ({
      path: String(row.path),
      title: title(String(row.path)),
      visits: Number(row.c),
    })),
    recent: recent.rows.map((row) => {
      const hash = row.network as string | null;
      if (hash && !networks.has(hash)) networks.set(hash, networks.size + 1);
      return {
        id: String(row.id),
        path: String(row.path),
        title: title(String(row.path)),
        referrer: referrerOrigin(String(row.referrer)),
        createdAt: String(row.created_at),
        network: hash ? networks.get(hash)! : null,
        ...describeDevice(String(row.user_agent)),
      };
    }),
  };
}
