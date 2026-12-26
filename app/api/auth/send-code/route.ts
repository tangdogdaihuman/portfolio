import { NextRequest } from "next/server";
import { rateLimit, requireSameOrigin } from "@/lib/api-security";
import { getClientIp } from "@/lib/client-ip";
import { sendVerificationCode } from "@/lib/email";
import { issueCode } from "@/lib/verification-codes";
import { reportApiError, reportMetric } from "@/lib/monitoring";
import { fail, ok } from "@/lib/api-response";

export async function POST(req: NextRequest) {
  try {
    const blockedOrigin = requireSameOrigin(req);
    if (blockedOrigin) return blockedOrigin;

    const limited = await rateLimit(req, "send-code", 3, 60 * 1000, "global");
    if (limited) {
      reportMetric({ scope: "sendcode.rate_limited", value: 1, path: req.nextUrl.pathname });
      return limited;
    }

    if (await rateLimit(req, "send-code-cooldown", 1, 30 * 1000, "global")) {
      return fail("RATE_LIMITED", "发送过于频繁，请30秒后再试", 429);
    }

    const secret = process.env.ADMIN_SECRET_KEY;
    if (!secret) return fail("SERVER_ERROR", "管理员登录尚未配置", 503);
    const sent = await issueCode(getClientIp(req), secret, sendVerificationCode);

    if (!sent) {
      reportApiError({
        scope: "sendcode.send_failed",
        message: "Email send failed",
        path: req.nextUrl.pathname,
      });
      return fail("SERVER_ERROR", "邮件发送失败，请确认服务端邮箱配置正确", 500);
    }

    reportMetric({ scope: "sendcode.success", value: 1, path: req.nextUrl.pathname });
    return ok({ sent: true });
  } catch (error) {
    reportApiError({
      scope: "sendcode.exception",
      error,
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "服务器错误", 500);
  }
}
