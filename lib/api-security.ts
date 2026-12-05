import { NextRequest, NextResponse } from "next/server";
import { getRateLimitStore } from "@/lib/rate-limit-store";
import { getClientIp } from "@/lib/client-ip";
import { fail } from "@/lib/api-response";
import { reportApiError } from "@/lib/monitoring";

const WRITE_METHODS = new Set(["POST", "PUT", "DELETE", "PATCH"]);
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function requireSameOrigin(req: NextRequest): NextResponse | null {
  const origin = req.headers.get("origin");
  if (!origin) {
    if (WRITE_METHODS.has(req.method)) {
      return fail("FORBIDDEN", "Origin missing", 403);
    }
    return null;
  }

  try {
    const requestUrl = new URL(req.url);
    const originUrl = new URL(origin);
    const host = req.headers.get("host") || requestUrl.host;
    const requestOrigin = new URL(`${requestUrl.protocol}//${host}`);

    if (originUrl.protocol === requestOrigin.protocol && originUrl.port === requestOrigin.port) {
      if (originUrl.hostname === requestOrigin.hostname) return null;
      if (
        process.env.NODE_ENV !== "production" &&
        LOOPBACK_HOSTNAMES.has(originUrl.hostname) &&
        LOOPBACK_HOSTNAMES.has(requestOrigin.hostname)
      ) return null;
    }
  } catch {
    return fail("FORBIDDEN", "Origin mismatch", 403);
  }

  return fail("FORBIDDEN", "Origin mismatch", 403);
}

export async function rateLimit(
  req: NextRequest,
  key: string,
  limit: number,
  windowMs: number,
  scope: "ip" | "global" = "ip"
): Promise<NextResponse | null> {
  const bucketKey = scope === "global" ? key : `${key}:${getClientIp(req)}`;
  const now = Date.now();
  let bucket: { count: number; resetAt: number };
  try {
    bucket = await getRateLimitStore().increment(bucketKey, windowMs, now);
  } catch (error) {
    reportApiError({
      scope: "rate-limit",
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return fail("RATE_LIMITED", "Too many requests", 429);
  }
  if (bucket.count > limit) {
    return fail("RATE_LIMITED", "Too many requests", 429);
  }

  return null;
}
