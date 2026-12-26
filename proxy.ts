import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { signToken, verifyToken } from "@/lib/auth";
import { rateLimit } from "@/lib/api-security";
import { safeAdminRedirect } from "@/lib/admin-location";

const COOKIE_NAME = "admin_token";
const MAX_AGE = 60 * 60 * 24 * 7;

function redirectAfterBookmark(req: NextRequest, target: string) {
  return NextResponse.redirect(new URL(target, req.url));
}

async function handleAdmin(req: NextRequest) {
  const url = new URL(req.url);
  const { pathname } = url;
  const secret = process.env.ADMIN_SECRET_KEY;
  if (!secret) {
    if (pathname.startsWith("/admin")) {
      return NextResponse.json({ error: "Admin is not configured" }, { status: 503 });
    }
    return NextResponse.next();
  }

  const keyParam = url.searchParams.get("key");
  if (keyParam) {
    const limited = await rateLimit(req, "admin-key-guess", 20, 5 * 60 * 1000, "global");
    if (limited) {
      return redirectAfterBookmark(req, "/admin/login?error=rate_limited");
    }
    const a = Buffer.from(keyParam);
    const b = Buffer.from(secret);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      const token = signToken(secret);
      const response = redirectAfterBookmark(req, safeAdminRedirect(pathname + url.search));
      response.cookies.set(COOKIE_NAME, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: MAX_AGE,
        path: "/",
      });
      return response;
    }
    return redirectAfterBookmark(req, "/admin/login?error=invalid_key");
  }

  if (pathname === "/admin/login") {
    return NextResponse.next();
  }

  const token = req.cookies.get(COOKIE_NAME);
  if (!token || !verifyToken(token.value, secret)) {
    const loginUrl = new URL("/admin/login", req.url);
    loginUrl.searchParams.set("redirect", safeAdminRedirect(pathname + url.search));
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export default async function proxy(req: NextRequest) {
  const response = await handleAdmin(req);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export const config = {
  matcher: ["/admin/:path*"],
};
