import { NextRequest } from "next/server";
import crypto from "crypto";
import { createId } from "@paralleldrive/cuid2";
import { z } from "zod";
import db from "@/lib/db";
import { rateLimit, requireSameOrigin } from "@/lib/api-security";
import { getClientIp } from "@/lib/client-ip";
import { requireAuth, verifyAuthRequest } from "@/lib/auth";
import { reportApiError } from "@/lib/monitoring";
import { fail, ok } from "@/lib/api-response";
import type { VisitStats } from "@/lib/types";

const BOT_PATTERN = /bot|crawl|spider|slurp|headless|preview|lighthouse|pingdom/i;
const WORK_PATH_PATTERN = /^\/work\/([^/?#\\]+)$/;

const trackSchema = z.object({
  path: z.string().min(1).max(200),
  referrer: z.string().max(500).default(""),
});

function referrerOrigin(value: string): string {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : "";
  } catch {
    return "";
  }
}

function hashIp(ip: string): string {
  const salt = process.env.ADMIN_SECRET_KEY || "visit-ip-salt";
  return crypto.createHash("sha256").update(`${ip}:${salt}`).digest("hex").slice(0, 16);
}

export async function POST(req: NextRequest) {
  try {
    const blockedOrigin = requireSameOrigin(req);
    if (blockedOrigin) return blockedOrigin;

    if (await verifyAuthRequest(req)) {
      return ok({ tracked: false, reason: "admin" });
    }

    const limited = await rateLimit(req, "visits.track", 30, 60_000);
    if (limited) return limited;
    const flood = await rateLimit(req, "visits.track:global", 300, 60_000, "global");
    if (flood) return flood;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return fail("BAD_REQUEST", "Invalid visit payload", 400);
    }
    const parsed = trackSchema.safeParse(body);
    if (!parsed.success) {
      return fail("BAD_REQUEST", "Invalid visit payload", 400);
    }

    const { path, referrer } = parsed.data;
    if (path !== "/" && !WORK_PATH_PATTERN.test(path)) {
      return fail("BAD_REQUEST", "Invalid path", 400);
    }

    const userAgent = (req.headers.get("user-agent") || "").slice(0, 300);
    if (!userAgent || BOT_PATTERN.test(userAgent)) {
      return ok({ tracked: false });
    }

    await db.execute({
      sql: "INSERT INTO visits (id, path, referrer, user_agent, ip_hash) VALUES (?, ?, ?, ?, ?)",
      args: [createId(), path, referrerOrigin(referrer), userAgent, hashIp(getClientIp(req))],
    });

    return ok({ tracked: true }, 201);
  } catch (error) {
    reportApiError({
      scope: "visits.track.exception",
      message: error instanceof Error ? error.message : "Unknown error",
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "记录访问失败", 500);
  }
}

export async function GET(req: NextRequest) {
  try {
    const unauth = await requireAuth(req);
    if (unauth) return unauth;

    const [totalRes, todayRes, weekRes, dailyRes, topRes, recentRes] = await db.batch([
      "SELECT COUNT(*) AS c, COUNT(DISTINCT ip_hash) AS u FROM visits",
      `SELECT COUNT(*) AS c, COUNT(DISTINCT ip_hash) AS u FROM visits
       WHERE created_at >= datetime('now', '+8 hours', 'start of day', '-8 hours')
         AND created_at < datetime('now', '+8 hours', 'start of day', '+1 day', '-8 hours')`,
      "SELECT COUNT(*) AS c FROM visits WHERE created_at >= datetime('now', '-7 days')",
      `SELECT date(created_at, '+8 hours') AS d, COUNT(*) AS c, COUNT(DISTINCT ip_hash) AS u
       FROM visits WHERE created_at >= datetime('now', '+8 hours', 'start of day', '-13 days', '-8 hours')
       GROUP BY d ORDER BY d ASC`,
      "SELECT path, COUNT(*) AS c FROM visits GROUP BY path ORDER BY c DESC, path ASC LIMIT 8",
      `SELECT id, path, referrer, user_agent, created_at FROM visits
       ORDER BY created_at DESC, rowid DESC LIMIT 30`,
    ], "read");

    const topRows = topRes.rows.map((row) => ({
      path: row.path as string,
      visits: Number(row.c) || 0,
    }));
    const recentRows = recentRes.rows.map((row) => ({
      id: row.id as string,
      path: row.path as string,
      referrer: referrerOrigin(row.referrer as string),
      userAgent: row.user_agent as string,
      createdAt: row.created_at as string,
    }));

    const workIds = [...new Set(
      [...topRows.map((row) => row.path), ...recentRows.map((row) => row.path)]
        .map((path) => WORK_PATH_PATTERN.exec(path)?.[1])
        .filter((id): id is string => !!id)
    )];
    const titles = new Map<string, string>();
    if (workIds.length > 0) {
      const placeholders = workIds.map(() => "?").join(", ");
      const worksRes = await db.execute({
        sql: `SELECT id, title FROM works WHERE id IN (${placeholders})`,
        args: workIds,
      });
      for (const row of worksRes.rows) {
        titles.set(row.id as string, row.title as string);
      }
    }

    const resolveTitle = (path: string): string => {
      const workId = WORK_PATH_PATTERN.exec(path)?.[1];
      return (workId && titles.get(workId)) || (path === "/" ? "首页" : path);
    };

    const stats: VisitStats = {
      totalVisits: Number(totalRes.rows[0]?.c) || 0,
      uniqueVisitors: Number(totalRes.rows[0]?.u) || 0,
      todayVisits: Number(todayRes.rows[0]?.c) || 0,
      todayVisitors: Number(todayRes.rows[0]?.u) || 0,
      weekVisits: Number(weekRes.rows[0]?.c) || 0,
      daily: dailyRes.rows.map((row) => ({
        date: row.d as string,
        visits: Number(row.c) || 0,
        visitors: Number(row.u) || 0,
      })),
      topPages: topRows.map((row) => ({
        path: row.path,
        title: resolveTitle(row.path),
        visits: row.visits,
      })),
      recent: recentRows.map((row) => ({
        ...row,
        title: resolveTitle(row.path),
      })),
    };

    return ok(stats);
  } catch (error) {
    reportApiError({
      scope: "visits.stats.exception",
      message: error instanceof Error ? error.message : "Unknown error",
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "获取访客统计失败", 500);
  }
}
