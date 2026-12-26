import { createHash, randomBytes } from "node:crypto";
import { createId } from "@paralleldrive/cuid2";
import db from "@/lib/db";
import { WORK_MEDIA_PREFIX } from "@/lib/upload-policy";

export function encryptionFields(secret: Uint8Array) {
  return {
    SSECustomerAlgorithm: "AES256",
    SSECustomerKey: Buffer.from(secret).toString("base64"),
    SSECustomerKeyMD5: createHash("md5").update(secret).digest("base64"),
  };
}

export function uploadHeaders(fields: ReturnType<typeof encryptionFields>) {
  return {
    "x-amz-server-side-encryption-customer-algorithm": fields.SSECustomerAlgorithm,
    "x-amz-server-side-encryption-customer-key": fields.SSECustomerKey,
    "x-amz-server-side-encryption-customer-key-md5": fields.SSECustomerKeyMD5,
  };
}

export async function reserveDraftMedia(original: string, thumb: string, type: string, size: number) {
  const secret = randomBytes(32);
  const urls = [...new Set([original, thumb])].map((key) => WORK_MEDIA_PREFIX + key);
  await db.batch([
    {
      sql: `INSERT INTO work_draft_media (original_key, thumb_key, object_secret, content_type, byte_size)
            VALUES (?, ?, ?, ?, ?)`,
      args: [original, thumb, secret, type, size],
    },
    {
      sql: "INSERT INTO r2_delete_jobs (id, urls_json, next_run_at) VALUES (?, ?, datetime('now', '+1 day'))",
      args: [createId(), JSON.stringify(urls)],
    },
  ], "write");
  return encryptionFields(secret);
}

export async function findDraftMedia(key: string, access: "upload" | "preview" | "public" = "upload") {
  const url = WORK_MEDIA_PREFIX + key;
  const published = access === "public"
    ? `AND EXISTS (SELECT 1 FROM work_images WHERE image_url = ? OR thumb_url = ?
                   UNION ALL SELECT 1 FROM works WHERE image_url = ? OR thumb_url = ?)`
    : "";
  const { rows } = await db.execute({
    sql: `SELECT * FROM work_draft_media WHERE (original_key = ? OR thumb_key = ?)
          ${access === "upload" ? "" : "AND ready = 1"} ${published}`,
    args: access === "public" ? [key, key, url, url, url, url] : [key, key],
  });
  const row = rows[0];
  if (!row) return null;
  return {
    encryption: encryptionFields(new Uint8Array(row.object_secret as ArrayBuffer)),
    type: key === row.original_key ? String(row.content_type) : "image/webp",
    original: String(row.original_key),
    size: Number(row.byte_size),
    ready: Boolean(row.ready),
  };
}

export async function finishDraftMedia(original: string) {
  const updated = await db.execute({
    sql: "UPDATE work_draft_media SET ready = 1 WHERE original_key = ?",
    args: [original],
  });
  if (!updated.rowsAffected) throw new Error("Reserved media no longer exists");
}

export async function containsDraftMedia(items: { imageUrl?: string; thumbUrl?: string }[]) {
  const urls = [...new Set(items.flatMap(({ imageUrl, thumbUrl }) => [imageUrl, thumbUrl])
    .filter((url) => url?.startsWith(WORK_MEDIA_PREFIX)))];
  if (!urls.length) return false;
  const { rows } = await db.execute({
    sql: `SELECT 1 FROM json_each(?) link
          WHERE NOT EXISTS (SELECT 1 FROM work_images WHERE image_url = link.value OR thumb_url = link.value)
          AND NOT EXISTS (SELECT 1 FROM works WHERE image_url = link.value OR thumb_url = link.value)
          LIMIT 1`,
    args: [JSON.stringify(urls)],
  });
  return rows.length > 0;
}
