import { NextRequest } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import db from "@/lib/db";
import { requireSameOrigin } from "@/lib/api-security";
import { requireAuth } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { readJsonBody } from "@/lib/request-body";

const updateSchema = z.object({
  title: z.string().optional(),
  content: z.string().optional(),
  sortOrder: z.number().int().nonnegative().optional(),
  expected: z.object({ title: z.string(), content: z.string() }).optional(),
});

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blockedOrigin = requireSameOrigin(req);
  if (blockedOrigin) return blockedOrigin;

  const unauth = await requireAuth(req);
  if (unauth) return unauth;

  const { id } = await params;
  const body = await readJsonBody(req);
  if (!body.ok) return body.response;
  const parsed = updateSchema.safeParse(body.data);
  if (!parsed.success) {
    return fail("BAD_REQUEST", "Invalid detail section payload", 400, parsed.error.flatten());
  }

  const sets: string[] = [];
  const args: (string | number)[] = [];
  if (parsed.data.title !== undefined) { sets.push("title = ?"); args.push(parsed.data.title); }
  if (parsed.data.content !== undefined) { sets.push("content = ?"); args.push(parsed.data.content); }
  if (parsed.data.sortOrder !== undefined) { sets.push("sort_order = ?"); args.push(parsed.data.sortOrder); }
  if (sets.length === 0) {
    const exists = await db.execute({ sql: "SELECT id FROM detail_sections WHERE id = ?", args: [id] });
    if (exists.rows.length === 0) return fail("NOT_FOUND", "Detail section not found", 404);
    return ok({ updated: true });
  }

  const { expected, title, content, sortOrder } = parsed.data;
  sets.push("updated_at = datetime('now')");
  args.push(id);
  if (expected) args.push(expected.title, expected.content);
  const result = await db.execute({
    sql: `UPDATE detail_sections SET ${sets.join(", ")} WHERE id = ?${expected ? " AND title = ? AND content = ?" : ""}`,
    args,
  });
  if (result.rowsAffected === 0) {
    const current = await db.execute({
      sql: "SELECT title, content, sort_order FROM detail_sections WHERE id = ?",
      args: [id],
    });
    const row = current.rows[0];
    if (!row) return fail("NOT_FOUND", "Detail section not found", 404);
    if ((title !== undefined && row.title !== title) || (content !== undefined && row.content !== content)
      || (sortOrder !== undefined && row.sort_order !== sortOrder)) {
      return fail("CONFLICT", "Detail section changed after it was loaded", 409);
    }
  }

  revalidatePath("/");
  revalidateTag("detail-sections", { expire: 0 });
  return ok({ updated: true });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const blockedOrigin = requireSameOrigin(req);
  if (blockedOrigin) return blockedOrigin;

  const unauth = await requireAuth(req);
  if (unauth) return unauth;

  const { id } = await params;
  const result = await db.execute({ sql: "DELETE FROM detail_sections WHERE id = ?", args: [id] });
  if (result.rowsAffected === 0) return fail("NOT_FOUND", "Detail section not found", 404);
  revalidatePath("/");
  revalidateTag("detail-sections", { expire: 0 });
  return ok({ deleted: true });
}


