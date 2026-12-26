import crypto from "crypto";
import db from "@/lib/db";

const MAX_ATTEMPTS = 5;
const CODE_TTL_MS = 5 * 60 * 1000;

function codeDigest(ip: string, expiresAt: number, code: string, secret: string) {
  return crypto.createHmac("sha256", secret)
    .update(JSON.stringify(["email-verification", ip, expiresAt, code]))
    .digest("hex");
}

export async function issueCode(ip: string, secret: string, deliver: (code: string) => Promise<boolean>) {
  const code = crypto.randomInt(100000, 1000000).toString();
  const expiresAt = Date.now() + CODE_TTL_MS;
  if (!await deliver(code) || Date.now() >= expiresAt) return false;
  const result = await db.execute({
    sql: `INSERT INTO verification_codes (ip, code, expires_at, attempts) VALUES (?, ?, ?, 0)
          ON CONFLICT(ip) DO UPDATE SET code = excluded.code, expires_at = excluded.expires_at, attempts = 0
          WHERE verification_codes.expires_at <= excluded.expires_at`,
    args: [ip, codeDigest(ip, expiresAt, code, secret), expiresAt],
  });
  return result.rowsAffected === 1;
}

export async function verifyCode(ip: string, input: string, secret: string): Promise<boolean> {
  if (!/^\d{6}$/.test(input)) return false;
  const now = Date.now();
  const res = await db.execute({
    sql: `UPDATE verification_codes SET attempts = attempts + 1
          WHERE ip = ? AND expires_at > ? AND attempts < ?
          RETURNING code, expires_at`,
    args: [ip, now, MAX_ATTEMPTS],
  });
  const row = res.rows[0];
  if (!row) {
    await db.execute({
      sql: "DELETE FROM verification_codes WHERE ip = ? AND expires_at <= ?",
      args: [ip, now],
    });
    return false;
  }

  const stored = String(row.code);
  const a = Buffer.from(stored);
  const b = Buffer.from(/^\d{6}$/.test(stored) ? input : codeDigest(ip, Number(row.expires_at), input, secret));
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
    const consumed = await db.execute({
      sql: "DELETE FROM verification_codes WHERE ip = ? AND code = ? AND expires_at = ? AND expires_at > ?",
      args: [ip, String(row.code), row.expires_at, Date.now()],
    });
    return consumed.rowsAffected > 0;
  }

  return false;
}
