import { randomUUID } from "node:crypto";
import type { Row, Transaction } from "@libsql/client";
import type { NextRequest } from "next/server";
import { revalidatePath, revalidateTag } from "next/cache";
import db, { tagsToString, TOUCH_WORK_UPDATED_AT_SQL } from "@/lib/db";
import { fail, ok } from "@/lib/api-response";
import { writeAuditLog } from "@/lib/audit-log";
import { enqueueR2DeleteInTransaction } from "@/lib/r2-delete-jobs";
import { normalizeMediaUrl } from "@/lib/media-url";
import { workMediaKey, WORK_MEDIA_PREFIX, isVideoUrl } from "@/lib/upload-policy";
import { draftSchema, publishDraftSchema, publishTags, saveDraftSchema } from "@/lib/validate/work-draft";
import {
  gallerySelection, getPresentation, posterFor, publishIssue, selectPublicContent,
  type DraftRecord, type WorkDraft,
} from "@/lib/work-content";
import { collectRemovedImageUrls, replaceWorkImagesInTransaction } from "@/lib/work-images-replace";

type Reader = Pick<Transaction, "execute">;

export async function readDraft(id: string, source: Reader = db): Promise<DraftRecord | null> {
  const { rows } = await source.execute({ sql: "SELECT * FROM work_drafts WHERE id = ?", args: [id] });
  const row = rows[0];
  if (!row) return null;
  return {
    id,
    baseUpdatedAt: row.base_updated_at as string | null,
    revision: String(row.revision),
    synced: row.published_revision === row.revision,
    updatedAt: String(row.updated_at),
    content: draftSchema.parse(JSON.parse(String(row.content))),
  };
}

export function draftUrls(draft: WorkDraft) {
  return draft.assets.flatMap((asset) => [asset.imageUrl, asset.thumbUrl]);
}

export function privateCount(draft: WorkDraft) {
  const visible = selectPublicContent(draft);
  return draft.assets.length - visible.assets.length + draft.notes.length - visible.notes.length;
}

export async function advanceDraftAfterSorting(tx: Reader, id: string, base: string, updated: string) {
  await tx.execute({
    sql: "UPDATE work_drafts SET base_updated_at = ? WHERE id = ? AND base_updated_at = ?",
    args: [updated, id, base],
  });
}

async function writeTransaction<T>(run: (tx: Transaction) => Promise<T>) {
  const tx = await db.transaction("write");
  try {
    const result = await run(tx);
    if (!tx.closed) await tx.commit();
    return result;
  } finally {
    if (!tx.closed) await tx.rollback();
  }
}

async function publicVersion(tx: Reader, id: string) {
  const current = await tx.execute({
    sql: "SELECT updated_at, image_url, thumb_url FROM works WHERE id = ?",
    args: [id],
  });
  return current.rows[0] as Row | undefined;
}

function sameRevision(draft: DraftRecord | null, revision: string | null) {
  return (draft?.revision ?? null) === revision;
}

function conflict() {
  return fail("CONFLICT", "草稿或公开作品已在其他页面更新，请保留当前内容并重新加载。", 409);
}

export async function saveDraft(id: string, input: unknown) {
  const parsed = saveDraftSchema.safeParse(input);
  if (!parsed.success) return fail("BAD_REQUEST", "草稿中有字段过长或素材引用无效，请检查后重试。", 400);
  const { content, revision, baseUpdatedAt } = parsed.data;
  const serialized = JSON.stringify(content);
  if (Buffer.byteLength(serialized) > 1_000_000) return fail("PAYLOAD_TOO_LARGE", "草稿文字过多，请精简后重试。", 413);
  return writeTransaction(async (tx) => {
    const previous = await readDraft(id, tx);
    const work = await publicVersion(tx, id);
    if ((work?.updated_at ?? null) !== baseUpdatedAt) return conflict();
    if (!sameRevision(previous, revision)) {
      if (previous && !previous.synced && previous.baseUpdatedAt === baseUpdatedAt && JSON.stringify(previous.content) === serialized) {
        return ok({ revision: previous.revision, updatedAt: previous.updatedAt });
      }
      return conflict();
    }
    if (previous && previous.baseUpdatedAt !== baseUpdatedAt && !previous.synced) return conflict();
    if (!await validateAssets(tx, id, content, previous?.content)) {
      return fail("BAD_REQUEST", "素材尚未就绪或来源不符，请从作品素材中重新选择。", 400);
    }
    const next = randomUUID();
    const updatedAt = new Date().toISOString();
    await tx.execute({
      sql: `INSERT INTO work_drafts (id, base_updated_at, revision, content, private_count, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET base_updated_at = excluded.base_updated_at,
            revision = excluded.revision, content = excluded.content, private_count = excluded.private_count,
            updated_at = excluded.updated_at`,
      args: [id, baseUpdatedAt, next, serialized, privateCount(content), updatedAt],
    });
    if (previous) {
      const retained = new Set(draftUrls(content));
      await enqueueR2DeleteInTransaction(tx, draftUrls(previous.content).filter((url) => !retained.has(url)));
    }
    return ok({ revision: next, updatedAt });
  });
}

export async function discardDraft(id: string, revision: string) {
  return writeTransaction(async (tx) => {
    const draft = await readDraft(id, tx);
    if (!draft || draft.revision !== revision) return conflict();
    await tx.execute({ sql: "DELETE FROM work_drafts WHERE id = ?", args: [id] });
    await enqueueR2DeleteInTransaction(tx, draftUrls(draft.content));
    return ok({ deleted: true });
  });
}

async function validateAssets(tx: Reader, workId: string, content: WorkDraft, previous?: WorkDraft) {
  if (!content.assets.length) return true;
  const owned = await tx.execute({
    sql: "SELECT id, work_id, image_url, thumb_url FROM work_images WHERE id IN (SELECT value FROM json_each(?))",
    args: [JSON.stringify(content.assets.map((item) => item.id))],
  });
  const originals = new Map(owned.rows.map((row) => [String(row.id), row]));
  const keys = content.assets.map((item) => workMediaKey(item.imageUrl)).filter(Boolean);
  const ready = keys.length ? await tx.execute({
    sql: "SELECT original_key, thumb_key, byte_size FROM work_draft_media WHERE ready = 1 AND original_key IN (SELECT value FROM json_each(?))",
    args: [JSON.stringify(keys)],
  }) : null;
  const uploads = new Map(ready?.rows.map((row) => [row.original_key, row]));
  const pair = (image: string, thumb: string) => JSON.stringify([normalizeMediaUrl(image), normalizeMediaUrl(thumb || image)]);
  const known = new Set(previous?.assets.map((item) => pair(item.imageUrl, item.thumbUrl)));
  const imported = new Set<string>();
  for (const asset of content.assets) {
    const original = originals.get(asset.id);
    if (original && (original.work_id !== workId || normalizeMediaUrl(String(original.image_url)) !== normalizeMediaUrl(asset.imageUrl))) return false;
    const key = workMediaKey(asset.imageUrl);
    if (key) {
      const uploaded = uploads.get(key);
      if (!uploaded || asset.thumbUrl !== WORK_MEDIA_PREFIX + uploaded.thumb_key ||
        asset.imageSize !== Number(uploaded.byte_size) || (asset.mediaType === "video") !== isVideoUrl(key)) return false;
    } else {
      if (workMediaKey(asset.thumbUrl)) return false;
      const key = pair(asset.imageUrl, asset.thumbUrl);
      if (original && pair(String(original.image_url), String(original.thumb_url)) === key) continue;
      if (!known.has(key)) imported.add(key);
    }
  }
  if (imported.size) {
    const catalog = await tx.execute(`
      SELECT image_url, thumb_url FROM work_images
      UNION ALL SELECT image_url, thumb_url FROM works
      UNION ALL SELECT json_extract(value, '$.imageUrl'), json_extract(value, '$.thumbUrl')
        FROM work_drafts, json_each(content, '$.assets')
    `);
    for (const row of catalog.rows) {
      imported.delete(pair(String(row.image_url), String(row.thumb_url)));
      if (!imported.size) break;
    }
    if (imported.size) return false;
  }
  return true;
}

export async function publishDraft(req: NextRequest, input: unknown, existingId?: string) {
  const parsed = publishDraftSchema.safeParse(input);
  if (!parsed.success) return fail("BAD_REQUEST", "请先保存草稿", 400);
  const { draftId: id, revision, expectedUpdatedAt } = parsed.data;
  if (existingId !== undefined && existingId !== id) return fail("BAD_REQUEST", "草稿与作品不匹配", 400);

  const result = await writeTransaction(async (tx) => {
    const draft = await readDraft(id, tx);
    if (!draft || draft.revision !== revision) return conflict();
    const current = await publicVersion(tx, id);
    if (draft.synced && current) {
      if (current.updated_at !== draft.baseUpdatedAt) return conflict();
      return { updatedAt: current.updated_at, replay: true };
    }
    if (Boolean(current) !== Boolean(existingId) || (current?.updated_at ?? null) !== draft.baseUpdatedAt ||
      (expectedUpdatedAt ?? null) !== draft.baseUpdatedAt) return conflict();

    const issue = publishIssue(draft.content);
    if (issue) return fail("BAD_REQUEST", issue, 400);
    const content = selectPublicContent(draft.content);
    const lists = publishTags(content);
    if (!lists.success) return fail("BAD_REQUEST", "标签或软件名称过长，或数量过多", 400);
    if (!await validateAssets(tx, id, content, draft.content)) return fail("BAD_REQUEST", "存在未处理完成或归属不符的素材", 400);
    const { cover } = gallerySelection(content);
    const images = content.assets.map((item, sortOrder) => ({ ...item, sortOrder }));
    const previous = await tx.execute({
      sql: "SELECT image_url, thumb_url FROM work_images WHERE work_id = ?",
      args: [id],
    });
    const values = [
      content.title.trim(), content.description.trim(), tagsToString(lists.data.tags), tagsToString(lists.data.software),
      cover.imageUrl, posterFor(cover, content), content.workDate, cover.imageSize, content.sizeWeight,
      JSON.stringify(getPresentation(content)), id,
    ];
    if (current) {
      await tx.execute({
        sql: `UPDATE works SET title = ?, description = ?, tags = ?, software = ?, image_url = ?, thumb_url = ?,
              work_date = ?, image_size = ?, size_weight = ?, presentation = ?, ${TOUCH_WORK_UPDATED_AT_SQL} WHERE id = ?`,
        args: values,
      });
    } else {
      await tx.execute({
        sql: `INSERT INTO works (title, description, tags, software, image_url, thumb_url,
              work_date, image_size, size_weight, presentation, id, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f', 'now'))`,
        args: values,
      });
    }
    await replaceWorkImagesInTransaction(tx, id, images);
    const updatedAt = String((await publicVersion(tx, id))!.updated_at);
    await tx.execute({
      sql: "UPDATE work_drafts SET published_revision = revision, base_updated_at = ? WHERE id = ?",
      args: [updatedAt, id],
    });
    await enqueueR2DeleteInTransaction(tx, collectRemovedImageUrls(previous.rows, images, current && {
      image_url: current.image_url, thumb_url: current.thumb_url,
    }));
    return { updatedAt, replay: false };
  });

  if (result instanceof Response) return result;
  revalidatePath("/");
  revalidatePath("/sitemap.xml");
  revalidatePath(`/work/${id}`);
  revalidateTag("works", { expire: 0 });
  revalidateTag(`work:${id}`, { expire: 0 });
  if (!result.replay) await writeAuditLog(req, "work.publish", { id });
  return ok({ id, updatedAt: result.updatedAt }, existingId || result.replay ? 200 : 201);
}
