import { NextRequest } from "next/server";
import crypto from "crypto";
import { isIP } from "node:net";
import { createId } from "@paralleldrive/cuid2";
import { z } from "zod";
import db from "@/lib/db";
import { rateLimit, requireSameOrigin } from "@/lib/api-security";
import { getClientIp } from "@/lib/client-ip";
import { requireAuth, verifyAuthRequest } from "@/lib/auth";
import { reportApiError } from "@/lib/monitoring";
import { fail, ok } from "@/lib/api-response";
import { readVisitStats, referrerOrigin, WORK_PATH_PATTERN } from "@/lib/visit-stats";

const AUTOMATED_AGENT = /bot|crawl|spider|slurp|headless|preview|lighthouse|pingdom|^(?:node|undici|curl|wget|python-requests|python-httpx|go-http-client|postmanruntime)(?:[/\s]|$)/i;

const trackSchema = z.object({
  eventId: z.uuid().optional(),
  path: z.string().min(1).max(200),
  referrer: z.string().max(500).default(""),
});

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

    const userAgent = (req.headers.get("user-agent") || "").trim().slice(0, 300);
    if (!userAgent || AUTOMATED_AGENT.test(userAgent)) {
      return ok({ tracked: false });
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

    const { path, referrer, eventId } = parsed.data;
    const workId = WORK_PATH_PATTERN.exec(path)?.[1];
    if (path !== "/" && !workId) {
      return fail("BAD_REQUEST", "Invalid path", 400);
    }

    const ip = getClientIp(req);
    const result = await db.execute({
      sql: "INSERT INTO visits (id, path, referrer, user_agent, ip_hash) " +
        "SELECT ?, ?, ?, ?, ? WHERE ? IS NULL OR EXISTS (SELECT 1 FROM works WHERE id = ?) " +
        "ON CONFLICT(id) DO NOTHING",
      args: [eventId ?? createId(), path, referrerOrigin(referrer), userAgent, isIP(ip) ? hashIp(ip) : "", workId ?? null, workId ?? null],
    });

    if (!result.rowsAffected) return ok({ tracked: false });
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

    const stats = await readVisitStats(db, hashIp("unknown"));
    const response = ok(stats);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    reportApiError({
      scope: "visits.stats.exception",
      message: error instanceof Error ? error.message : "Unknown error",
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "获取访客统计失败", 500);
  }
}
