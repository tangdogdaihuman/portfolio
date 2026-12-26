import db from "@/lib/db";

type Bucket = { count: number; resetAt: number };

const INCREMENT_BUCKET = `
  local count = redis.call('INCR', KEYS[1])
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl < 0 then
    redis.call('PEXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
  end
  return { count, ttl }
`;

export interface RateLimitStore {
  increment(key: string, windowMs: number, now: number): Promise<Bucket>;
}

class DbRateLimitStore implements RateLimitStore {
  async increment(key: string, windowMs: number, now: number): Promise<Bucket> {
    const resetAt = now + windowMs;
    const res = await db.execute({
      sql: `INSERT INTO rate_limits (bucket_key, count, reset_at) VALUES (?, 1, ?)
            ON CONFLICT(bucket_key) DO UPDATE SET
              count = CASE WHEN reset_at <= ? THEN 1 ELSE count + 1 END,
              reset_at = CASE WHEN reset_at <= ? THEN ? ELSE reset_at END
            RETURNING count, reset_at`,
      args: [key, resetAt, now, now, resetAt],
    });
    const row = res.rows[0];
    return { count: Number(row.count), resetAt: Number(row.reset_at) };
  }
}

export class UpstashRateLimitStore implements RateLimitStore {
  constructor(private readonly baseUrl: string, private readonly token: string) {}

  async increment(key: string, windowMs: number, now: number): Promise<Bucket> {
    const res = await fetch(this.baseUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(["EVAL", INCREMENT_BUCKET, 1, key, windowMs]),
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
      redirect: "error",
    });
    if (!res.ok) throw new Error(`Upstash request failed: ${res.status}`);
    const { result } = await res.json();
    if (!Array.isArray(result) || result.length !== 2) throw new Error("Invalid Upstash bucket response");
    const [count, ttl] = result;
    if (!Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(ttl) || ttl < 0) {
      throw new Error("Invalid Upstash bucket state");
    }
    return { count, resetAt: now + ttl };
  }
}

let singletonStore: RateLimitStore | null = null;

export function getRateLimitStore(): RateLimitStore {
  if (singletonStore) return singletonStore;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    singletonStore = new UpstashRateLimitStore(url, token);
    return singletonStore;
  }

  singletonStore = new DbRateLimitStore();
  return singletonStore;
}

