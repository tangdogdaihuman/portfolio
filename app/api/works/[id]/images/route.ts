import { NextRequest } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { createId } from "@paralleldrive/cuid2";
import { z } from "zod";
import db, { TOUCH_WORK_UPDATED_AT_SQL } from "@/lib/db";
import { requireSameOrigin } from "@/lib/api-security";
import { requireAuth } from "@/lib/auth";
import { writeAuditLog } from "@/lib/audit-log";
import { fail, ok } from "@/lib/api-response";
import { readJsonBody } from "@/lib/request-body";
import { enqueueR2Delete, enqueueR2DeleteInTransaction, processR2DeleteJobs } from "@/lib/r2-delete-jobs";
import {
  chooseCoverImage,
  collectRemovedImageUrls,
  preserveImageIds,
  prepareLegacyMediaChange,
  replaceWorkImagesInTransaction,
  type PreparedWorkImage,
} from "@/lib/work-images-replace";
import { rowToWorkImage } from "@/lib/work-mappers";
import { containsDraftMedia } from "@/lib/work-media";
import { fileSizeField, urlField } from "@/lib/validate/work-fields";

const addImageSchema = z.object({
  imageUrl: urlField,
  thumbUrl: urlField,
  mediaType: z.enum(["image", "video"]).default("image"),
  imageSize: fileSizeField.default(0),
  sortOrder: z.number().int().optional(),
});

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const result = await db.execute({
    sql: "SELECT * FROM work_images WHERE work_id = ? ORDER BY sort_order ASC, created_at ASC",
    args: [id],
  });
  if (result.rows.length > 0) {
    return ok(result.rows.map((row) => rowToWorkImage(row as Record<string, unknown>)));
  }

  const work = await db.execute({
    sql: "SELECT image_url, thumb_url FROM works WHERE id = ?",
    args: [id],
  });
  if (work.rows.length > 0 && work.rows[0].image_url) {
    return ok([rowToWorkImage({
      work_id: id,
      image_url: work.rows[0].image_url,
      thumb_url: work.rows[0].thumb_url,
    })]);
  }
  return ok([]);
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const blockedOrigin = requireSameOrigin(req);
  if (blockedOrigin) return blockedOrigin;

  const unauth = await requireAuth(req);
  if (unauth) return unauth;
  void processR2DeleteJobs().catch(() => {});

  const { id: workId } = await params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail("BAD_REQUEST", "Invalid JSON body", 400);
  }

  const items = Array.isArray(body) ? body : [body];
  const valid: { id: string; imageUrl: string; thumbUrl: string; mediaType: string; imageSize: number; sortOrder?: number }[] = [];
  const batchUrls: string[] = [];
  let rejected = 0;
  for (const item of items) {
    const parsed = addImageSchema.safeParse(item);
    if (!parsed.success) {
      rejected += 1;
      if (item && typeof item === "object") {
        const candidate = item as Record<string, unknown>;
        if (typeof candidate.imageUrl === "string") batchUrls.push(candidate.imageUrl);
        if (typeof candidate.thumbUrl === "string") batchUrls.push(candidate.thumbUrl);
      }
      continue;
    }
    batchUrls.push(parsed.data.imageUrl, parsed.data.thumbUrl);
    valid.push({
      id: createId(),
      imageUrl: parsed.data.imageUrl,
      thumbUrl: parsed.data.thumbUrl,
      mediaType: parsed.data.mediaType,
      imageSize: parsed.data.imageSize,
      sortOrder: parsed.data.sortOrder,
    });
  }

  if (await containsDraftMedia(valid)) {
    return fail("BAD_REQUEST", "请从作品编辑页发布草稿素材", 400);
  }
  if (rejected > 0) {
    await enqueueR2Delete(batchUrls);
    return fail("BAD_REQUEST", `Invalid image payload: ${rejected}/${items.length} items rejected, nothing was added`, 400);
  }

  if (valid.length > 0) {
    const transaction = await db.transaction("write");
    try {
      const work = await transaction.execute({
        sql: "SELECT image_url FROM works WHERE id = ?",
        args: [workId],
      });
      if (work.rows.length === 0) {
        await transaction.rollback();
        return fail("NOT_FOUND", "Work not found", 404);
      }

      const maxSort = await transaction.execute({
        sql: "SELECT COALESCE(MAX(sort_order), -1) as max_sort FROM work_images WHERE work_id = ?",
        args: [workId],
      });
      const startSort = Number(maxSort.rows[0]?.max_sort ?? -1) + 1;

      await transaction.batch(
        valid.map((it, i) => ({
          sql: `INSERT INTO work_images (id, work_id, image_url, thumb_url, media_type, sort_order, image_size)
                VALUES (?, ?, ?, ?, ?, ?, ?)`,
          args: [it.id, workId, it.imageUrl, it.thumbUrl, it.mediaType, it.sortOrder ?? startSort + i, it.imageSize],
        }))
      );

      if (!work.rows[0].image_url) {
        const first = valid[0];
        await transaction.execute({
          sql: "UPDATE works SET image_url = ?, thumb_url = ?, image_size = ? WHERE id = ?",
          args: [first.imageUrl, first.thumbUrl, first.imageSize, workId],
        });
      }

      await transaction.execute({
        sql: `UPDATE works SET ${TOUCH_WORK_UPDATED_AT_SQL} WHERE id = ?`,
        args: [workId],
      });

      await transaction.commit();
    } catch (error) {
      if (!transaction.closed) await transaction.rollback();
      throw error;
    } finally {
      if (!transaction.closed) transaction.close();
    }
  }

  await writeAuditLog(req, "work.images.add", { workId, added: valid.length });
  revalidatePath("/");
  revalidatePath("/sitemap.xml");
  revalidatePath(`/work/${workId}`);
  revalidateTag("works", { expire: 0 });
  revalidateTag(`work:${workId}`, { expire: 0 });
  return ok({ ids: valid.map((v) => v.id) }, 201, "Created");
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const blockedOrigin = requireSameOrigin(req);
  if (blockedOrigin) return blockedOrigin;

  const unauth = await requireAuth(req);
  if (unauth) return unauth;
  void processR2DeleteJobs().catch(() => {});

  const { id: workId } = await params;
  const keepFiles = new URL(req.url).searchParams.get("keepFiles") === "true";
  const transaction = await db.transaction("write");
  const urls: string[] = [];
  let removedCount = 0;

  try {
    const currentWork = await transaction.execute({
      sql: "SELECT image_url, thumb_url, presentation FROM works WHERE id = ?",
      args: [workId],
    });
    if (currentWork.rows.length === 0) {
      await transaction.rollback();
      return fail("NOT_FOUND", "Work not found", 404);
    }

    const images = await transaction.execute({
      sql: "SELECT id, image_url, thumb_url FROM work_images WHERE work_id = ?",
      args: [workId],
    });
    const removed = new Set(images.rows.map((row) => String(row.id)));
    if (!await prepareLegacyMediaChange(transaction, workId, currentWork.rows[0].presentation, removed)) {
      await transaction.rollback();
      return fail("CONFLICT", "请先在作品编辑页解除素材引用", 409);
    }
    removedCount = images.rows.length;
    for (const row of images.rows) {
      if (row.image_url) urls.push(row.image_url as string);
      if (row.thumb_url) urls.push(row.thumb_url as string);
    }

    const protectedUrls = new Set(
      [currentWork.rows[0].image_url, currentWork.rows[0].thumb_url]
        .filter((value): value is string => typeof value === "string" && value.length > 0)
    );
    const urlsToDelete = keepFiles ? [] : urls.filter((url) => !protectedUrls.has(url));

    await transaction.execute({ sql: "DELETE FROM work_images WHERE work_id = ?", args: [workId] });
    if (urlsToDelete.length > 0) {
      await enqueueR2DeleteInTransaction(transaction, urlsToDelete);
    }
    await transaction.execute({
      sql: `UPDATE works SET ${TOUCH_WORK_UPDATED_AT_SQL} WHERE id = ?`,
      args: [workId],
    });
    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw error;
  } finally {
    if (!transaction.closed) transaction.close();
  }

  await writeAuditLog(req, "work.images.clear", { workId, removed: removedCount, keepFiles });
  revalidatePath("/");
  revalidatePath("/sitemap.xml");
  revalidatePath(`/work/${workId}`);
  revalidateTag("works", { expire: 0 });
  revalidateTag(`work:${workId}`, { expire: 0 });
  return ok({ cleared: true });
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const blockedOrigin = requireSameOrigin(req);
  if (blockedOrigin) return blockedOrigin;

  const unauth = await requireAuth(req);
  if (unauth) return unauth;
  void processR2DeleteJobs().catch(() => {});

  const { id: workId } = await params;
  const body = await readJsonBody(req);
  if (!body.ok) return body.response;
  if (!Array.isArray(body.data)) {
    return fail("BAD_REQUEST", "Images payload must be an array", 400);
  }

  const valid: PreparedWorkImage[] = [];
  for (const [i, item] of body.data.entries()) {
    const parsed = addImageSchema.safeParse(item);
    if (!parsed.success) {
      return fail("BAD_REQUEST", `Invalid image payload at index ${i}`, 400, parsed.error.flatten());
    }
    valid.push({
      id: createId(),
      imageUrl: parsed.data.imageUrl,
      thumbUrl: parsed.data.thumbUrl,
      mediaType: parsed.data.mediaType,
      imageSize: parsed.data.imageSize,
      sortOrder: parsed.data.sortOrder ?? i,
    });
  }

  if (await containsDraftMedia(valid)) {
    return fail("BAD_REQUEST", "请从作品编辑页发布草稿素材", 400);
  }
  const transaction = await db.transaction("write");
  let removedUrls: string[] = [];
  let previousCount = 0;

  try {
    const existing = await transaction.execute({
      sql: "SELECT id, image_url, thumb_url FROM work_images WHERE work_id = ? ORDER BY sort_order, created_at",
      args: [workId],
    });
    const currentWork = await transaction.execute({
      sql: "SELECT image_url, thumb_url, presentation FROM works WHERE id = ?",
      args: [workId],
    });
    if (currentWork.rows.length === 0) {
      await transaction.rollback();
      return fail("NOT_FOUND", "Work not found", 404);
    }

    const removed = preserveImageIds(existing.rows, valid);
    if (!await prepareLegacyMediaChange(transaction, workId, currentWork.rows[0].presentation, removed)) {
      await transaction.rollback();
      return fail("CONFLICT", "请先在作品编辑页解除素材引用", 409);
    }
    previousCount = existing.rows.length;
    removedUrls = collectRemovedImageUrls(
      existing.rows as Array<Record<string, unknown>>,
      valid,
      currentWork.rows[0] as Record<string, unknown>
    );
    if (valid.length === 0) {
      const protectedUrls = new Set(
        [currentWork.rows[0].image_url, currentWork.rows[0].thumb_url]
          .filter((value): value is string => typeof value === "string" && value.length > 0)
      );
      removedUrls = removedUrls.filter((url) => !protectedUrls.has(url));
    }
    await replaceWorkImagesInTransaction(transaction, workId, valid);

    if (valid.length > 0) {
      const cover = chooseCoverImage(valid, currentWork.rows[0] as Record<string, unknown>);
      await transaction.execute({
        sql: "UPDATE works SET image_url = ?, thumb_url = ?, image_size = ? WHERE id = ?",
        args: [cover.imageUrl, cover.thumbUrl, cover.imageSize, workId],
      });
    }

    await transaction.execute({
      sql: `UPDATE works SET ${TOUCH_WORK_UPDATED_AT_SQL} WHERE id = ?`,
      args: [workId],
    });

    await enqueueR2DeleteInTransaction(transaction, removedUrls);
    await transaction.commit();
  } catch (error) {
    if (!transaction.closed) await transaction.rollback();
    throw error;
  } finally {
    if (!transaction.closed) transaction.close();
  }

  await writeAuditLog(req, "work.images.replace", {
    workId,
    previousCount,
    nextCount: valid.length,
    removedFiles: removedUrls.length,
  });
  revalidatePath("/");
  revalidatePath("/sitemap.xml");
  revalidatePath(`/work/${workId}`);
  revalidateTag("works", { expire: 0 });
  revalidateTag(`work:${workId}`, { expire: 0 });
  return ok({ replaced: true, count: valid.length });
}


