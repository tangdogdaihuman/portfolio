import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { fail } from "@/lib/api-response";

const COOKIE_NAME = "admin_token";
const MAX_AGE = 60 * 60 * 24 * 7;

export function signToken(secret: string): string {
  const ts = Date.now().toString();
  const hmac = crypto.createHmac("sha256", secret).update(ts).digest("hex");
  return `${ts}.${hmac}`;
}

export function verifyToken(token: string, secret: string): boolean {
  if (!/^\d{13}\.[a-f0-9]{64}$/.test(token)) return false;
  const [ts, hmac] = token.split(".");
  const issuedAt = Number(ts);
  const age = Date.now() - issuedAt;
  if (age < 0 || age > MAX_AGE * 1000) return false;

  // Optional global token revocation: tokens issued before this time are rejected
  const notBefore = process.env.ADMIN_TOKEN_NOT_BEFORE;
  if (notBefore) {
    const numeric = Number(notBefore);
    const threshold = Number.isFinite(numeric)
      ? numeric < 1e12
        ? numeric * 1000
        : numeric
      : new Date(notBefore).getTime();
    if (!Number.isNaN(threshold) && issuedAt < threshold) return false;
  }

  const expected = crypto.createHmac("sha256", secret).update(ts).digest();
  return crypto.timingSafeEqual(Buffer.from(hmac, "hex"), expected);
}

export async function hasAdminSession() {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  const secret = process.env.ADMIN_SECRET_KEY;
  return Boolean(token && secret && verifyToken(token, secret));
}

export async function setAuthCookie(secret: string) {
  const token = signToken(secret);
  const jar = await cookies();
  jar.set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: MAX_AGE,
    path: "/",
  });
}

export async function verifyAuthRequest(req: NextRequest): Promise<boolean> {
  const token = req.cookies.get(COOKIE_NAME);
  const secret = process.env.ADMIN_SECRET_KEY;
  return Boolean(token && secret && verifyToken(token.value, secret));
}

export async function requireAuth(req: NextRequest): Promise<NextResponse | null> {
  if (await verifyAuthRequest(req)) return null;
  return fail("UNAUTHORIZED", "Unauthorized", 401);
}
