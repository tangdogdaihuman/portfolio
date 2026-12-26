import { NextRequest } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { z } from "zod";
import db, { TOUCH_WORK_UPDATED_AT_SQL, tagsToString } from "@/lib/db";
import { requireSameOrigin } from "@/lib/api-security";
import { requireAuth } from "@/lib/auth";
import { reportApiError, reportMetric } from "@/lib/monitoring";
import { writeAuditLog } from "@/lib/audit-log";
import { fail, ok } from "@/lib/api-response";
import { readJsonBody } from "@/lib/request-body";
import { enqueueR2DeleteInTransaction, processR2DeleteJobs } from "@/lib/r2-delete-jobs";
import {
  descriptionField,
  sizeWeightField,
  tagListField,
  titleField,
  urlField,
  workDateField,
} from "@/lib/validate/work-fields";
import { rowToWork } from "@/lib/work-mappers";
import { advanceDraftAfterSorting, draftUrls, privateCount, readDraft } from "@/lib/work-drafts";
import { containsDraftMedia } from "@/lib/work-media";

const updateSchema = z.object({
  title: titleField.optional(),
  description: descriptionField.optional(),
  tags: tagListField.optional(),
  software: tagListField.optional(),
  imageUrl: urlField.optional(),
  thumbUrl: urlField.optional(),
  pinned: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  workDate: workDateField.optional(),
  sizeWeight: sizeWeightField.optional(),
  expectedUpdatedAt: z.string().min(1).optional(),
});

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const result = await db.execute({
    sql: "SELECT * FROM works WHERE id = ?",
    args: [id],
  });

  if (result.rows.length === 0) {
    return fail("NOT_FOUND", "Work not found", 404);
  }

  const work = rowToWork(result.rows[0] as Record<string, unknown>);
  return ok(work);
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const blockedOrigin = requireSameOrigin(req);
    if (blockedOrigin) return blockedOrigin;

    const unauth = await requireAuth(req);
    if (unauth) return unauth;
    void processR2DeleteJobs().catch(() => {});

    const { id } = await params;
    const body = await readJsonBody(req);
    if (!body.ok) return body.response;
    const parsed = updateSchema.safeParse(body.data);
    if (!parsed.success) {
      return fail("BAD_REQUEST", "Invalid update payload", 400, parsed.error.flatten());
    }

    const updates: string[] = [];
    const args: (string | number)[] = [];
    const expectedUpdatedAt = parsed.data.expectedUpdatedAt;
    if (await containsDraftMedia([parsed.data])) {
      return fail("BAD_REQUEST", "请从作品编辑页发布草稿素材", 400);
    }

    for (const [key, value] of Object.entries(parsed.data)) {
      if (value === undefined) continue;
      if (key === "expectedUpdatedAt") continue;
      if (key === "tags" || key === "software") {
        updates.push(`${key} = ?`);
        args.push(tagsToString(value as string[]));
      } else if (key === "pinned") {
        updates.push("pinned = ?");
        args.push(value ? 1 : 0);
      } else {
        const col = key.replace(/([A-Z])/g, "_$1").toLowerCase();
        updates.push(`${col} = ?`);
        args.push(value as string | number);
      }
    }

    if (updates.length === 0) {
      return fail("BAD_REQUEST", "No fields to update", 400);
    }

    updates.push(TOUCH_WORK_UPDATED_AT_SQL);
    args.push(id);
    if (expectedUpdatedAt) {
      args.push(expectedUpdatedAt);
    }

    const transaction = await db.transaction("write");
    let updatedAt = "";

    try {
      const result = await transaction.execute({
        sql: `UPDATE works SET ${updates.join(", ")} WHERE id = ?${expectedUpdatedAt ? " AND updated_at = ?" : ""}`,
        args,
      });

      if (result.rowsAffected === 0) {
        const exists = await transaction.execute({
          sql: "SELECT id FROM works WHERE id = ?",
          args: [id],
        });
        await transaction.rollback();
        if (exists.rows.length === 0) {
          return fail("NOT_FOUND", "Work not found", 404);
        }
        if (expectedUpdatedAt) {
          return fail("CONFLICT", "Conflict: work updated by another session", 409);
        }
        return fail("BAD_REQUEST", "Not updated", 400);
      }

      const refreshed = await transaction.execute({
        sql: "SELECT updated_at FROM works WHERE id = ?",
        args: [id],
      });
      updatedAt = (refreshed.rows[0]?.updated_at as string) || "";
      if (expectedUpdatedAt && Object.keys(parsed.data).every((key) => ["sortOrder", "pinned", "expectedUpdatedAt"].includes(key))) {
        await advanceDraftAfterSorting(transaction, id, expectedUpdatedAt, updatedAt);
      }

      await transaction.commit();
    } catch (error) {
      if (!transaction.closed) await transaction.rollback();
      throw error;
    } finally {
      if (!transaction.closed) transaction.close();
    }

    reportMetric({ scope: "audit.work.update", value: 1, path: req.nextUrl.pathname, meta: { id } });
    await writeAuditLog(req, "work.update", { id, fields: Object.keys(parsed.data).filter((k) => k !== "expectedUpdatedAt") });
    revalidatePath("/");
    revalidatePath("/sitemap.xml");
    revalidatePath(`/work/${id}`);
    revalidateTag("works", { expire: 0 });
    revalidateTag(`work:${id}`, { expire: 0 });
    return ok({ updated: true, updatedAt });
  } catch (error) {
    reportApiError({
      scope: "works.update.exception",
      error,
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "更新作品失败", 500);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const blockedOrigin = requireSameOrigin(req);
    if (blockedOrigin) return blockedOrigin;

    const unauth = await requireAuth(req);
    if (unauth) return unauth;

    const { id } = await params;

    const transaction = await db.transaction("write");
    const urls: string[] = [];

    try {
      const work = await transaction.execute({
        sql: "SELECT image_url, thumb_url, updated_at FROM works WHERE id = ?",
        args: [id],
      });
      if (work.rows.length === 0) {
        await transaction.rollback();
        return fail("NOT_FOUND", "Work not found", 404);
      }
      const expected = req.headers.get("x-expected-updated-at");
      if (expected !== null && expected !== work.rows[0].updated_at) {
        await transaction.rollback();
        return fail("CONFLICT", "作品已在其他页面更新，本次没有删除，请核对最新内容。", 409);
      }
      if (work.rows[0].image_url) urls.push(work.rows[0].image_url as string);
      if (work.rows[0].thumb_url) urls.push(work.rows[0].thumb_url as string);
      const images = await transaction.execute({
        sql: "SELECT image_url, thumb_url FROM work_images WHERE work_id = ?",
        args: [id],
      });
      for (const row of images.rows) {
        if (row.image_url) urls.push(row.image_url as string);
        if (row.thumb_url) urls.push(row.thumb_url as string);
      }

      const draft = await readDraft(id, transaction);
      if (draft && (!draft.synced || privateCount(draft.content) > 0)) {
        await transaction.rollback();
        return fail("CONFLICT", "这件作品仍有未发布内容，请先在编辑页处理草稿。", 409);
      }
      if (draft) urls.push(...draftUrls(draft.content));
      await transaction.execute({ sql: "DELETE FROM work_drafts WHERE id = ?", args: [id] });
      await transaction.execute({ sql: "DELETE FROM work_images WHERE work_id = ?", args: [id] });
      await transaction.execute({ sql: "DELETE FROM works WHERE id = ?", args: [id] });
      await enqueueR2DeleteInTransaction(transaction, urls);
      await transaction.commit();
    } catch (error) {
      if (!transaction.closed) await transaction.rollback();
      throw error;
    } finally {
      if (!transaction.closed) transaction.close();
    }

    reportMetric({ scope: "audit.work.delete", value: 1, path: req.nextUrl.pathname, meta: { id } });
    await writeAuditLog(req, "work.delete", { id, fileCount: urls.length });
    revalidatePath("/");
    revalidatePath("/sitemap.xml");
    revalidatePath(`/work/${id}`);
    revalidateTag("works", { expire: 0 });
    revalidateTag(`work:${id}`, { expire: 0 });
    return ok({ deleted: true });
  } catch (error) {
    reportApiError({
      scope: "works.delete.exception",
      error,
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "删除作品失败", 500);
  }
}


