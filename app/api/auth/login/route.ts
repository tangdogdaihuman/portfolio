import { NextRequest } from "next/server";
import crypto from "crypto";
import { rateLimit, requireSameOrigin } from "@/lib/api-security";
import { getClientIp } from "@/lib/client-ip";
import { setAuthCookie } from "@/lib/auth";
import { verifyCode } from "@/lib/verification-codes";
import { verifyTotp } from "@/lib/totp";
import { reportApiError, reportMetric } from "@/lib/monitoring";
import { writeAuditLog } from "@/lib/audit-log";
import { fail, ok } from "@/lib/api-response";
import { PUBLIC_JSON_LIMIT, readJsonBody } from "@/lib/request-body";

export async function POST(req: NextRequest) {
  const blockedOrigin = requireSameOrigin(req);
  if (blockedOrigin) return blockedOrigin;

  const parsed = await readJsonBody(req, PUBLIC_JSON_LIMIT);
  if (!parsed.ok) {
    reportMetric({ scope: "auth.login.invalid_body", value: 1, path: req.nextUrl.pathname });
    return parsed.response;
  }
  const body = parsed.data;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    reportMetric({ scope: "auth.login.invalid_body", value: 1, path: req.nextUrl.pathname });
    return fail("BAD_REQUEST", "Invalid body", 400);
  }

  try {
    const secret = process.env.ADMIN_SECRET_KEY;
    if (!secret) {
      reportApiError({ scope: "auth.login.config", message: "ADMIN_SECRET_KEY missing", path: req.nextUrl.pathname });
      return fail("SERVER_ERROR", "Server not configured", 500);
    }

    const configuredLoginRateLimit = Number(process.env.ADMIN_LOGIN_RATE_LIMIT || 10);
    const loginRateLimit = Number.isSafeInteger(configuredLoginRateLimit) && configuredLoginRateLimit > 0
      ? configuredLoginRateLimit
      : 10;
    const limited = await rateLimit(req, "admin-login", loginRateLimit, 5 * 60 * 1000, "global");
    if (limited) {
      reportMetric({ scope: "auth.login.rate_limited", value: 1, path: req.nextUrl.pathname });
      return limited;
    }

    const payload = body as { key?: unknown; code?: unknown; token?: unknown };

    // --- 方式一：TOTP 动态口令 ---
    if (payload.token && typeof payload.token === "string") {
      const totpSecret = process.env.TOTP_SECRET;
      if (!totpSecret) {
        reportApiError({ scope: "auth.login.totp_config", message: "TOTP_SECRET missing", path: req.nextUrl.pathname });
        return fail("SERVER_ERROR", "TOTP 未配置，请先设置", 500);
      }
      if (!(await verifyTotp(payload.token, totpSecret))) {
        reportMetric({ scope: "auth.login.invalid_totp", value: 1, path: req.nextUrl.pathname });
        return fail("UNAUTHORIZED", "动态口令错误", 401);
      }
      await setAuthCookie(secret);
      reportMetric({ scope: "auth.login.totp_success", value: 1, path: req.nextUrl.pathname });
      void writeAuditLog(req, "auth.login.totp_success");
      return ok({ loggedIn: true });
    }

    // --- 方式二：邮箱验证码 ---
    if (payload.code && typeof payload.code === "string") {
      const ip = getClientIp(req);

      if (!(await verifyCode(ip, payload.code, secret))) {
        reportMetric({ scope: "auth.login.invalid_code", value: 1, path: req.nextUrl.pathname });
        return fail("UNAUTHORIZED", "验证码错误或已过期", 401);
      }

      await setAuthCookie(secret);
      reportMetric({ scope: "auth.login.code_success", value: 1, path: req.nextUrl.pathname });
      void writeAuditLog(req, "auth.login.code_success");
      return ok({ loggedIn: true });
    }

    // --- 方式三：管理员密钥 ---
    const key = payload.key;
    if (!key || typeof key !== "string") {
      reportMetric({ scope: "auth.login.invalid_payload", value: 1, path: req.nextUrl.pathname });
      return fail("UNAUTHORIZED", "请输入密钥或验证码", 401);
    }

    const a = Buffer.from(key);
    const b = Buffer.from(secret);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      reportMetric({ scope: "auth.login.invalid_key", value: 1, path: req.nextUrl.pathname });
      return fail("UNAUTHORIZED", "密钥错误", 401);
    }

    await setAuthCookie(secret);
    reportMetric({ scope: "auth.login.success", value: 1, path: req.nextUrl.pathname });
    void writeAuditLog(req, "auth.login.success");
    return ok({ loggedIn: true });
  } catch (error) {
    reportApiError({
      scope: "auth.login.exception",
      error,
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "Server error", 500);
  }
}

