import { generateSecret, generateURI, verify } from "otplib";
import db from "@/lib/db";

const ISSUER = "TangPortfolio";
const PERIOD_SECONDS = 30;

export { generateSecret };

export function getKeyUri(secret: string, label: string): string {
  return generateURI({ secret, issuer: ISSUER, label });
}

export async function verifyTotp(token: string, secret: string): Promise<boolean> {
  if (!secret || token.length !== 6) return false;
  const result = await verify({ token, secret, strategy: "totp", period: PERIOD_SECONDS }).catch(() => null);
  if (!result?.valid || !("epoch" in result)) return false;

  const expiresAt = (result.epoch + PERIOD_SECONDS) * 1000;
  const accepted = await db.execute({
    sql: `INSERT INTO rate_limits (bucket_key, count, reset_at) VALUES ('auth.totp.last-used', 1, ?)
          ON CONFLICT(bucket_key) DO UPDATE SET reset_at = excluded.reset_at
          WHERE rate_limits.reset_at < excluded.reset_at`,
    args: [expiresAt],
  });
  return accepted.rowsAffected === 1;
}
