import { NextRequest } from "next/server";
import { revalidatePath, revalidateTag, unstable_cache } from "next/cache";
import { z } from "zod";
import db, { TOUCH_WORK_UPDATED_AT_SQL as TOUCH_UPDATED_AT_SQL } from "@/lib/db";
import { requireSameOrigin } from "@/lib/api-security";
import { requireAuth, verifyAuthRequest } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { readJsonBody } from "@/lib/request-body";

const introSchema = z.object({
  content: z.string(),
  tagline: z.string().default(""),
  expectedUpdatedAt: z.string().max(80).optional(),
});

async function loadIntroData() {
  const result = await db.execute("SELECT content, tagline, updated_at FROM intro WHERE id = 1");
  const row = result.rows[0];
  return {
    content: (row?.content as string) || "",
    tagline: (row?.tagline as string) || "",
    updatedAt: (row?.updated_at as string) || "",
  };
}

const getIntroData = unstable_cache(loadIntroData, ["intro-data"], {
  revalidate: 300,
  tags: ["intro"],
});

export async function GET(req: NextRequest) {
  if (await verifyAuthRequest(req)) {
    return ok(await loadIntroData());
  }
  return ok(await getIntroData());
}

export async function PUT(req: NextRequest) {
  const blockedOrigin = requireSameOrigin(req);
  if (blockedOrigin) return blockedOrigin;

  const unauth = await requireAuth(req);
  if (unauth) return unauth;

  const body = await readJsonBody(req);
  if (!body.ok) return body.response;
  const parsed = introSchema.safeParse(body.data);
  if (!parsed.success) {
    return fail("BAD_REQUEST", "Invalid intro payload", 400, parsed.error.flatten());
  }

  const { content, tagline, expectedUpdatedAt } = parsed.data;
  const result = await db.execute({
    sql: `INSERT INTO intro (id, content, tagline, updated_at)
          VALUES (1, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))
          ON CONFLICT(id) DO UPDATE SET content = excluded.content,
            tagline = excluded.tagline, ${TOUCH_UPDATED_AT_SQL}
          WHERE ? IS NULL OR COALESCE(updated_at, '') = ?
          RETURNING updated_at`,
    args: [content, tagline, expectedUpdatedAt ?? null, expectedUpdatedAt ?? null],
  });
  if (!result.rows.length) return fail("CONFLICT", "个人介绍已在其他页面更新", 409);

  revalidatePath("/");
  revalidateTag("intro", { expire: 0 });
  return ok({ updated: true, updatedAt: result.rows[0].updated_at });
}


