import type { Transaction } from "@libsql/client";
import { normalizeMediaUrl } from "@/lib/media-url";
import { draftSchema, parsePresentation } from "@/lib/validate/work-draft";

export interface PreparedWorkImage {
  id: string;
  imageUrl: string;
  thumbUrl: string;
  mediaType: string;
  imageSize: number;
  sortOrder: number;
}

export interface CoverImage {
  image_url?: unknown;
  thumb_url?: unknown;
}

export function collectRemovedImageUrls(
  existingRows: Array<Record<string, unknown>>,
  nextImages: PreparedWorkImage[],
  currentCover?: CoverImage
): string[] {
  const newUrls = new Set(nextImages.flatMap((image) => [image.imageUrl, image.thumbUrl]));
  const previousUrls = new Set<string>();
  const addPreviousUrl = (value: unknown) => {
    if (typeof value === "string" && value) previousUrls.add(value);
  };

  for (const row of existingRows) {
    addPreviousUrl(row.image_url);
    addPreviousUrl(row.thumb_url);
  }
  addPreviousUrl(currentCover?.image_url);
  addPreviousUrl(currentCover?.thumb_url);

  return [...previousUrls].filter((url) => !newUrls.has(url));
}

export function findCoverImage(images: PreparedWorkImage[], cover?: CoverImage): PreparedWorkImage | undefined {
  return (
    images.find((image) => image.imageUrl === cover?.image_url && image.thumbUrl === cover?.thumb_url) ??
    images.find((image) => image.imageUrl === cover?.image_url) ??
    images.find((image) => image.thumbUrl === cover?.thumb_url)
  );
}

export function chooseCoverImage(nextImages: PreparedWorkImage[], currentCover?: CoverImage): PreparedWorkImage {
  return findCoverImage(nextImages, currentCover) ?? [...nextImages].sort((a, b) => a.sortOrder - b.sortOrder)[0];
}

export function preserveImageIds(
  existing: Array<Record<string, unknown>>,
  incoming: PreparedWorkImage[]
) {
  const unused = new Map(existing.map((row) => [String(row.id), row]));
  for (const image of incoming) {
    const original = normalizeMediaUrl(image.imageUrl);
    const candidates = [...unused.values()].filter((row) => normalizeMediaUrl(String(row.image_url)) === original);
    const match = candidates.find((row) => normalizeMediaUrl(String(row.thumb_url)) === normalizeMediaUrl(image.thumbUrl))
      ?? candidates[0];
    if (match) {
      image.id = String(match.id);
      unused.delete(image.id);
    }
  }
  return new Set(unused.keys());
}

export async function prepareLegacyMediaChange(
  tx: Pick<Transaction, "execute">, workId: string, raw: unknown, removed: Set<string>
) {
  if (!removed.size) return true;
  const content = parsePresentation(raw);
  if (!content) return true;
  const retained = content.media.filter((item) => !removed.has(item.id));
  if (retained.length && retained.every((item) => item.access !== "gallery")) return false;
  if (removed.has(content.heroId) || removed.has(content.videoId) ||
    content.notes.some((note) => note.placements.some((p) => removed.has(p.mediaId))) ||
    content.media.some((item) => removed.has(item.posterId) || (removed.has(item.id) &&
      (item.caption || item.alt || item.featured || item.duration || item.access === "note")))) return false;

  const { rows } = await tx.execute({
    sql: "SELECT content FROM work_drafts WHERE id = ? AND published_revision = revision",
    args: [workId],
  });
  if (rows[0]) {
    const saved = draftSchema.parse(JSON.parse(String(rows[0].content)));
    if (saved.notes.some((note) => note.placements.some((p) => removed.has(p.mediaId))) ||
      saved.assets.some((item) => removed.has(item.posterId))) return false;
    saved.assets = saved.assets.filter((item) => !removed.has(item.id));
    if (removed.has(saved.coverId)) saved.coverId = saved.assets.find((item) => item.access === "gallery")?.id ?? "";
    await tx.execute({ sql: "UPDATE work_drafts SET content = ? WHERE id = ?", args: [JSON.stringify(saved), workId] });
  }
  await tx.execute({
    sql: "UPDATE works SET presentation = ? WHERE id = ?",
    args: [JSON.stringify({ ...content, media: retained }), workId],
  });
  return true;
}

export async function replaceWorkImagesInTransaction(
  transaction: Pick<Transaction, "execute" | "batch">,
  workId: string,
  images: PreparedWorkImage[]
) {
  await transaction.execute({ sql: "DELETE FROM work_images WHERE work_id = ?", args: [workId] });
  if (images.length === 0) return;

  await transaction.batch(
    images.map((image) => ({
      sql: `INSERT INTO work_images (id, work_id, image_url, thumb_url, media_type, sort_order, image_size)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [image.id, workId, image.imageUrl, image.thumbUrl, image.mediaType, image.sortOrder, image.imageSize],
    }))
  );
}
