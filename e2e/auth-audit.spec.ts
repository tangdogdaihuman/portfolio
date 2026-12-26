import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { generate, generateSecret } from "otplib";
import { requireSameOrigin } from "../lib/api-security";
import { getClientIp } from "../lib/client-ip";
import db from "../lib/db";
import { verifyAuthRequest } from "../lib/auth";
import { UpstashRateLimitStore } from "../lib/rate-limit-store";
import { verifyTotp } from "../lib/totp";
import { issueCode, verifyCode } from "../lib/verification-codes";
import { ADMIN_SECRET } from "./admin-api";

test("优先使用平台转发的有效地址，忽略格式错误的来源", () => {
  const address = (headers: Record<string, string>) => getClientIp(new NextRequest("https://example.org", { headers }));
  expect(address({ "x-vercel-forwarded-for": "192.0.2.1", "cf-connecting-ip": "192.0.2.2" })).toBe("192.0.2.1");
  expect(address({ "x-forwarded-for": "2001:db8::1, 192.0.2.4" })).toBe("2001:db8::1");
  expect(address({ "x-forwarded-for": "invalid" })).toBe("unknown");
});

async function deliveredCode(ip: string) {
  let delivered = "";
  const issued = await issueCode(ip, ADMIN_SECRET, async (code) => {
    delivered = code;
    return true;
  });
  expect(issued).toBe(true);
  return delivered;
}

test("只保留已发送验证码的校验值，失败重发不覆盖上一封", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "file::memory:";
  try {
    const ip = "192.0.2.13";
    const code = await deliveredCode(ip);
    const record = await db.execute({ sql: "SELECT code FROM verification_codes WHERE ip = ?", args: [ip] });
    expect(record.rows[0].code === code).toBe(false);
    expect(await issueCode(ip, ADMIN_SECRET, async () => false)).toBe(false);
    const results = await Promise.all([verifyCode(ip, code, ADMIN_SECRET), verifyCode(ip, code, ADMIN_SECRET)]);
    expect(results.filter(Boolean)).toHaveLength(1);
  } finally {
    if (databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = databaseUrl;
  }
});

test("写请求的来源必须匹配协议、主机和端口", () => {
  const url = "https://app.example.com:8443/api/auth/login";
  const validate = (origin: string) => requireSameOrigin(new NextRequest(url, {
    method: "POST",
    headers: { origin },
  }));

  expect(validate("https://app.example.com:8443")).toBeNull();
  expect(validate("https://app.example.com:9443")?.status).toBe(403);
  expect(validate("http://app.example.com:8443")?.status).toBe(403);
});

test("缺少签名密钥时，历史登录 cookie 不会令请求报错", async () => {
  const originalSecret = process.env.ADMIN_SECRET_KEY;
  try {
    delete process.env.ADMIN_SECRET_KEY;
    const req = new NextRequest("https://app.example.com/api/works", {
      headers: { cookie: `admin_token=${Date.now()}.${"0".repeat(64)}` },
    });
    await expect(verifyAuthRequest(req)).resolves.toBe(false);
  } finally {
    if (originalSecret !== undefined) process.env.ADMIN_SECRET_KEY = originalSecret;
  }
});

test("动态口令同一时间段只接受一次，下一时间段可正常登录", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  const dateNow = Date.now;
  const secret = generateSecret();
  let epoch = 1_800_000_010;
  process.env.DATABASE_URL = "file::memory:";
  Date.now = () => epoch * 1000;

  try {
    const token = await generate({ secret, epoch });
    const results = await Promise.all([verifyTotp(token, secret), verifyTotp(token, secret)]);
    expect(results.filter(Boolean)).toHaveLength(1);

    epoch += 30;
    const nextToken = await generate({ secret, epoch });
    expect(await verifyTotp(nextToken, secret)).toBe(true);
  } finally {
    Date.now = dateNow;
    if (databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = databaseUrl;
  }
});

test("旧验证码次数耗尽时可以重新领取验证码", async () => {
  const databaseUrl = process.env.DATABASE_URL;
  process.env.DATABASE_URL = "file::memory:";

  try {
    const ip = "192.0.2.5";
    await deliveredCode(ip);
    for (let attempt = 0; attempt < 5; attempt++) {
      expect(await verifyCode(ip, "000000", ADMIN_SECRET)).toBe(false);
    }

    const [oldResult, newCode] = await Promise.all([verifyCode(ip, "000000", ADMIN_SECRET), deliveredCode(ip)]);
    expect(oldResult).toBe(false);
    expect(await verifyCode(ip, newCode, ADMIN_SECRET)).toBe(true);
    expect(await verifyCode(ip, newCode, ADMIN_SECRET)).toBe(false);
  } finally {
    if (databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = databaseUrl;
  }
});

test("Redis 限流用一次请求完成计数与过期设置", async () => {
  const originalFetch = globalThis.fetch;
  const commands: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === "https://redis.example.invalid") {
      commands.push(JSON.parse(String(init?.body)));
      return Response.json({ result: [2, 3000] });
    }
    if (url.endsWith("/incr/test-bucket")) return Response.json({ result: 2 });
    if (url.endsWith("/pttl/test-bucket")) return Response.json({ result: 3000 });
    throw new Error("Unexpected Redis request");
  };

  try {
    const store = new UpstashRateLimitStore("https://redis.example.invalid", "test-token");
    expect(await store.increment("test-bucket", 5000, 1000)).toEqual({ count: 2, resetAt: 4000 });
    expect(commands).toEqual([["EVAL", expect.any(String), 1, "test-bucket", 5000]]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("登录接口把非对象的请求体作为输入错误处理", async ({ baseURL, request }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const response = await request.post("/api/auth/login", {
    headers: { origin: baseURL, "content-type": "application/json" },
    data: "null",
  });

  expect(response.status()).toBe(400);
  expect(await response.json()).toMatchObject({ code: "BAD_REQUEST" });
});

test("管理书签建立会话时清除地址栏密钥并禁止缓存和引用来源", async ({ request }) => {
  const response = await request.get(`/admin?key=${encodeURIComponent(ADMIN_SECRET)}`, { maxRedirects: 0 });

  expect(response.status()).toBe(307);
  const location = new URL(response.headers().location, response.url());
  expect(location.pathname).toBe("/admin");
  expect(location.search).toBe("");
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["referrer-policy"]).toBe("no-referrer");
  expect(response.headers()["set-cookie"]).toContain("HttpOnly");
});
