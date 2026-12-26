import type { NextRequest } from "next/server";
import db from "@/lib/db";
import { requireAuth } from "@/lib/auth";
import { ok } from "@/lib/api-response";
import type { DraftSummary } from "@/lib/work-content";

export async function GET(req: NextRequest) {
  const blocked = await requireAuth(req);
  if (blocked) return blocked;
  const { rows } = await db.execute(`
    SELECT id, base_updated_at, updated_at, published_revision = revision AS synced,
           json_extract(content, '$.title') AS title, private_count
    FROM work_drafts ORDER BY updated_at DESC
  `);
  const response = ok(rows.map((row): DraftSummary => ({
    id: String(row.id),
    baseUpdatedAt: row.base_updated_at as string | null,
    updatedAt: String(row.updated_at),
    synced: Boolean(row.synced),
    title: String(row.title),
    privateCount: Number(row.private_count),
  })));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
