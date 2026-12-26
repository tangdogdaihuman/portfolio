import type { NextRequest } from "next/server";
import { isIP } from "node:net";

const PLATFORM_HEADERS = ["x-vercel-forwarded-for", "x-forwarded-for", "x-real-ip"];

export function getClientIp(req: NextRequest): string {
  const headers = process.env.VERCEL === "1" ? PLATFORM_HEADERS : [...PLATFORM_HEADERS, "cf-connecting-ip"];
  for (const name of headers) {
    const address = req.headers.get(name)?.split(",", 1)[0].trim();
    if (address && isIP(address)) return address;
  }
  return "unknown";
}
