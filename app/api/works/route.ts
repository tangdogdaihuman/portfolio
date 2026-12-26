import { NextRequest } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import { createHash } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import { z } from "zod";
import db, { tagsToString } from "@/lib/db";
import { requireSameOrigin } from "@/lib/api-security";
import { requireAuth, verifyAuthRequest } from "@/lib/auth";
import { reportApiError, reportMetric } from "@/lib/monitoring";
import { writeAuditLog } from "@/lib/audit-log";
import { fail, ok } from "@/lib/api-response";
import { readJsonBody } from "@/lib/request-body";
import { processR2DeleteJobs } from "@/lib/r2-delete-jobs";
import {
  descriptionField,
  fileSizeField,
  sizeWeightField,
  tagListField,
  titleField,
  urlField,
  workDateField,
} from "@/lib/validate/work-fields";
import { findCoverImage, replaceWorkImagesInTransaction, type PreparedWorkImage } from "@/lib/work-images-replace";
import { rowToWork } from "@/lib/work-mappers";
import { getHomeWorks } from "@/lib/home-works";
import { publishDraft } from "@/lib/work-drafts";
import { containsDraftMedia } from "@/lib/work-media";

const imageSchema = z.object({
  imageUrl: urlField,
  thumbUrl: urlField,
  mediaType: z.enum(["image", "video"]).default("image"),
  imageSize: fileSizeField.default(0),
  sortOrder: z.number().int().optional(),
});

const workSchema = z.object({
  requestId: z.uuid().optional(),
  title: titleField,
  description: descriptionField,
  tags: tagListField.default([]),
  software: tagListField.default([]),
  imageUrl: urlField,
  thumbUrl: urlField,
  pinned: z.boolean().default(false),
  sortOrder: z.number().int().default(0),
  workDate: workDateField.default(""),
  imageSize: fileSizeField.default(0),
  sizeWeight: sizeWeightField.default(1.0),
  images: z.array(imageSchema).optional(),
});

async function loadWorksList() {
  const result = await db.execute(
    `SELECT w.id, w.title, w.description, w.image_url, w.thumb_url, w.tags, w.software,
            w.work_date, w.pinned, w.image_size, w.sort_order, w.size_weight, w.created_at, w.updated_at,
            COALESCE(media.count, 0) AS image_count, COALESCE(NULLIF(media.bytes, 0), w.image_size) AS total_size
     FROM works w LEFT JOIN (
       SELECT work_id, COUNT(*) AS count, SUM(image_size) AS bytes FROM work_images GROUP BY work_id
     ) media ON media.work_id = w.id
     ORDER BY w.pinned DESC, w.sort_order DESC, w.created_at DESC`
  );
  return result.rows.map((row) => rowToWork(row as Record<string, unknown>));
}

export async function GET(req: NextRequest) {
  if (await verifyAuthRequest(req)) {
    return ok(await loadWorksList());
  }
  return ok(await getHomeWorks());
}

export async function POST(req: NextRequest) {
  try {
    const blockedOrigin = requireSameOrigin(req);
    if (blockedOrigin) return blockedOrigin;

    const unauth = await requireAuth(req);
    if (unauth) return unauth;
    void processR2DeleteJobs().catch(() => {});

    const body = await readJsonBody(req);
    if (!body.ok) return body.response;
    if (body.data && typeof body.data === "object" && "draftId" in body.data) {
      return await publishDraft(req, body.data);
    }
    const parsed = workSchema.safeParse(body.data);
    if (!parsed.success) {
      return fail("BAD_REQUEST", "Invalid work payload", 400, parsed.error.flatten());
    }

    const { title, description, tags, software, imageUrl, thumbUrl, pinned, sortOrder, workDate, imageSize, sizeWeight } = parsed.data;
    const { requestId } = parsed.data;
    const id = requestId ? createHash("sha256").update(JSON.stringify(parsed.data)).digest("hex").slice(0, 24) : createId();
    const images: PreparedWorkImage[] = (parsed.data.images ?? []).map((image, index) => ({
      id: createId(),
      imageUrl: image.imageUrl,
      thumbUrl: image.thumbUrl,
      mediaType: image.mediaType,
      imageSize: image.imageSize,
      sortOrder: image.sortOrder ?? index,
    }));
    const cover = findCoverImage(images, { image_url: imageUrl, thumb_url: thumbUrl });
    if (images.length > 0 && !cover) {
      return fail("BAD_REQUEST", "Cover image must be included in images", 400);
    }
    if (await containsDraftMedia([parsed.data, ...images])) {
      return fail("BAD_REQUEST", "请从作品编辑页发布草稿素材", 400);
    }

    const transaction = await db.transaction("write");
    let created = false;
    try {
      const insert = await transaction.execute({
        sql: `INSERT INTO works (id, title, description, tags, software, image_url, thumb_url, pinned, sort_order, work_date, image_size, size_weight)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(id) DO NOTHING`,
        args: [
          id,
          title,
          description,
          tagsToString(tags),
          tagsToString(software),
          cover?.imageUrl ?? imageUrl,
          cover?.thumbUrl ?? thumbUrl,
          pinned ? 1 : 0,
          sortOrder,
          workDate,
          cover?.imageSize ?? imageSize,
          sizeWeight,
        ],
      });
      created = insert.rowsAffected === 1;
      if (!created && !requestId) throw new Error("Generated duplicate work ID");
      if (created && images.length > 0) {
        await replaceWorkImagesInTransaction(transaction, id, images);
      }
      await transaction.commit();
    } catch (error) {
      if (!transaction.closed) await transaction.rollback();
      throw error;
    } finally {
      if (!transaction.closed) transaction.close();
    }

    if (created) {
      reportMetric({ scope: "audit.work.create", value: 1, path: req.nextUrl.pathname, meta: { id } });
      await writeAuditLog(req, "work.create", { id, title });
    }
    revalidatePath("/");
    revalidatePath("/sitemap.xml");
    revalidatePath(`/work/${id}`);
    revalidateTag("works", { expire: 0 });
    revalidateTag(`work:${id}`, { expire: 0 });
    return created ? ok({ id }, 201, "Created") : ok({ id });
  } catch (error) {
    reportApiError({
      scope: "works.create.exception",
      error,
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "创建作品失败", 500);
  }
}


