import { createId } from "@paralleldrive/cuid2";
import type { Client, InArgs } from "@libsql/client";
import db from "@/lib/db";
import { mediaUrlToKey } from "@/lib/media-url";
import { deleteFromR2 } from "@/lib/r2";
import { reportApiError, reportMetric } from "@/lib/monitoring";

type R2DeleteJobExecutor = {
  execute(statement: { sql: string; args: InArgs }): Promise<unknown>;
};

type R2DeleteJob = {
  id: string;
  attempts: number;
  urls: string[];
};

function backoffSeconds(attempts: number) {
  return Math.min(300, 2 ** Math.max(1, attempts));
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "unknown";
}

async function findReferencedR2Keys(keys: Set<string>, executor: Pick<Client, "execute">): Promise<Set<string>> {
  const referencedKeys = new Set<string>();
  if (keys.size === 0) return referencedKeys;
  const fileNames = [...new Set([...keys].map((key) => key.slice(key.lastIndexOf("/") + 1)))];
  const canFilter = fileNames.every((name) => /^[A-Za-z0-9._-]+$/.test(name));
  const candidateFilter = canFilter
    ? `WHERE instr(media.url, char(9)) > 0
          OR instr(media.url, char(10)) > 0
          OR instr(media.url, char(13)) > 0
          OR EXISTS (SELECT 1 FROM json_each(?) WHERE instr(media.url, value) > 0)`
    : "";
  const result = await executor.execute({
    sql: `SELECT media.url FROM (
            SELECT image_url AS url FROM works
            UNION ALL SELECT thumb_url FROM works
            UNION ALL SELECT image_url FROM work_images
            UNION ALL SELECT thumb_url FROM work_images
            UNION ALL SELECT json_extract(value, '$.imageUrl') FROM work_drafts, json_each(content, '$.assets')
            UNION ALL SELECT json_extract(value, '$.thumbUrl') FROM work_drafts, json_each(content, '$.assets')
          ) AS media
          ${candidateFilter}`,
    args: canFilter ? [JSON.stringify(fileNames)] : [],
  });
  for (const { url } of result.rows) {
    if (typeof url !== "string") continue;
    const key = mediaUrlToKey(url);
    if (key && keys.has(key)) referencedKeys.add(key);
    if (referencedKeys.size === keys.size) break;
  }
  return referencedKeys;
}

function parseJob(row: Record<string, unknown>): R2DeleteJob {
  let urls: string[] = [];
  try {
    const parsed = JSON.parse((row.urls_json as string) || "[]");
    urls = Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === "string") : [];
  } catch {
    urls = [];
  }
  return { id: row.id as string, attempts: Number(row.attempts || 0), urls };
}

export async function countR2DeleteJobs() {
  const result = await db.execute("SELECT COUNT(*) AS count FROM r2_delete_jobs");
  return Number(result.rows[0]?.count ?? 0);
}

export async function enqueueR2Delete(urls: string[]) {
  const unique = [...new Set(urls.filter(Boolean))];
  if (unique.length === 0) return;
  await enqueueR2DeleteInTransaction(db, unique);
}

export async function enqueueR2DeleteInTransaction(executor: R2DeleteJobExecutor, urls: string[]) {
  const unique = [...new Set(urls.filter(Boolean))];
  if (unique.length === 0) return 0;
  await executor.execute({
    sql: "INSERT INTO r2_delete_jobs (id, urls_json, attempts, next_run_at) VALUES (?, ?, 0, datetime('now'))",
    args: [createId(), JSON.stringify(unique)],
  });
  reportMetric({ scope: "r2.delete.enqueue", value: unique.length, meta: { jobCount: 1 } });
  return unique.length;
}

export async function processR2DeleteJobs(limit = 5, executor: Pick<Client, "execute"> = db) {
  const summary = { processed: 0, succeeded: 0, failed: 0 };
  const due = await executor.execute({
    sql: `SELECT id
          FROM r2_delete_jobs
          WHERE next_run_at <= datetime('now')
          ORDER BY next_run_at ASC
          LIMIT ?`,
    args: [limit],
  });
  if (due.rows.length === 0) return summary;

  for (const dueRow of due.rows) {
    const claimed = await executor.execute({
      sql: `UPDATE r2_delete_jobs
            SET next_run_at = datetime('now', '+120 seconds')
            WHERE id = ? AND next_run_at <= datetime('now')
            RETURNING id, urls_json, attempts`,
      args: [dueRow.id],
    });
    if (claimed.rows.length === 0) continue;
    const job = parseJob(claimed.rows[0]);
    summary.processed += 1;
    const { id, attempts, urls } = job;
    const keysByUrl = new Map(urls.map((url) => [url, mediaUrlToKey(url)]));
    const keys = new Set([...keysByUrl.values()].filter((key): key is string => key !== null));
    let referencedKeys: Set<string>;
    try {
      referencedKeys = await findReferencedR2Keys(keys, executor);
    } catch (error) {
      summary.failed += 1;
      const nextAttempts = attempts + 1;
      const errMsg = errorMessage(error);
      await executor.execute({
        sql: `UPDATE r2_delete_jobs
              SET attempts = ?, last_error = ?, next_run_at = datetime('now', ?)
              WHERE id = ?`,
        args: [nextAttempts, errMsg, `+${backoffSeconds(nextAttempts)} seconds`, id],
      });
      reportApiError({
        scope: "r2.delete.reference_check_failed",
        message: errMsg,
        meta: { jobId: id, urlCount: urls.length, attempts: nextAttempts },
      });
      continue;
    }
    const deletable = urls.filter((url) => {
      const key = keysByUrl.get(url);
      return !key || !referencedKeys.has(key);
    });

    try {
      const skipped = urls.length - deletable.length;
      if (skipped > 0) {
        reportMetric({ scope: "r2.delete.skip_referenced", value: skipped, meta: { jobId: id, attempts } });
      }
      if (deletable.length > 0) {
        await deleteFromR2(deletable);
        const deletedKeys = deletable.map((url) => keysByUrl.get(url)).filter(Boolean);
        if (deletedKeys.length) {
          await executor.execute({
            sql: "DELETE FROM work_draft_media WHERE original_key IN (SELECT value FROM json_each(?)) AND thumb_key IN (SELECT value FROM json_each(?))",
            args: [JSON.stringify(deletedKeys), JSON.stringify(deletedKeys)],
          });
        }
      }
      await executor.execute({ sql: "DELETE FROM r2_delete_jobs WHERE id = ?", args: [id] });
      summary.succeeded += 1;
      reportMetric({ scope: "r2.delete.succeeded", value: deletable.length, meta: { jobId: id, attempts } });
    } catch (error) {
      summary.failed += 1;
      const nextAttempts = attempts + 1;
      const waitSeconds = backoffSeconds(nextAttempts);
      const errMsg = errorMessage(error);
      await executor.execute({
        sql: `UPDATE r2_delete_jobs
              SET attempts = ?, last_error = ?, next_run_at = datetime('now', ?)
              WHERE id = ?`,
        args: [nextAttempts, errMsg, `+${waitSeconds} seconds`, id],
      });
      reportMetric({ scope: "r2.delete.failed", value: urls.length || 1, meta: { jobId: id, attempts: nextAttempts } });
      reportApiError({
        scope: "r2.delete.failed",
        message: errMsg,
        meta: { jobId: id, attempts: nextAttempts, urlCount: urls.length, nextRunInSeconds: waitSeconds },
      });
    }
  }
  return summary;
}
