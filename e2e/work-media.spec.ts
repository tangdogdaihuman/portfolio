import { createClient } from "@libsql/client";
import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import sharp from "sharp";
import { expect, test } from "@playwright/test";
import { signToken } from "../lib/auth";
import { r2 } from "../lib/r2";
import { enqueueR2DeleteInTransaction, processR2DeleteJobs } from "../lib/r2-delete-jobs";
import { BASE_SCHEMA_SQL } from "../lib/schema";
import { WORK_MEDIA_PREFIX } from "../lib/upload-policy";
import { reserveDraftMedia, findDraftMedia } from "../lib/work-media";
import { GET, HEAD } from "../app/api/work-media/[...path]/route";
import { generateThumbnail } from "../lib/image";
import { POST as processUpload } from "../app/api/upload/process/route";
import db from "../lib/db";
import { newAdminApi } from "./admin-api";

test("私有原件和缩略图的加密信息只经登录响应头参数传递，不进入分享地址", async ({ baseURL, request }) => {
  const api = await newAdminApi(baseURL!);
  try {
    const data = { requestId: randomUUID(), contentType: "image/png", fileSize: 23, draft: true };
    const reservation = await api.post("/api/upload/presigned", { data });
    expect(reservation.status()).toBe(200);
    expect(reservation.headers()["cache-control"]).toContain("no-store");
    const { headers, uploadUrl, originalKey, imageUrl, thumbUrl } = await reservation.json();
    const params = new URL(uploadUrl).searchParams;
    const signed = params.get("X-Amz-SignedHeaders")?.split(";") ?? [];
    const name = "x-amz-server-side-encryption-customer-";
    for (const field of ["algorithm", "key", "key-md5"]) {
      expect(signed.includes(name + field)).toBe(true);
      expect(params.has(name + field)).toBe(false);
      expect(Boolean(headers[name + field])).toBe(true);
    }
    expect(headers[name + "algorithm"]).toBe("AES256");
    expect(Buffer.from(headers[name + "key"], "base64").length).toBe(32);
    expect(imageUrl).toBe(WORK_MEDIA_PREFIX + originalKey);
    expect(thumbUrl).toMatch(/^\/api\/work-media\/thumbnails\/[a-z0-9]+\.webp$/);
    for (const path of [imageUrl, thumbUrl]) {
      const response = await request.get(path);
      expect(response.status()).toBe(404);
      expect(response.headers()["cache-control"]).toContain("no-store");
      expect((await api.get(path)).status()).toBe(404);
    }
    const mismatch = await api.post("/api/upload/process", { data: { originalKey } });
    expect(mismatch.status()).toBe(400);
    const exposed = await api.post("/api/works", {
      data: { title: "未发布文件", description: "未完成", imageUrl, thumbUrl },
    });
    expect(exposed.status()).toBe(400);
    expect((await (await request.get("/api/works")).text()).includes(originalKey)).toBe(false);
  } finally {
    await api.dispose();
  }
});

function processFile(key: string, cookie: string) {
  const requestId = randomUUID();
  return () => processUpload(new NextRequest("http://localhost/api/upload/process", {
    method: "POST",
    headers: { cookie, origin: "http://localhost", "content-type": "application/json" },
    body: JSON.stringify({ requestId, originalKey: key, draft: true }),
  }));
}

async function withLocalStorage(run: (cookie: string) => Promise<void>) {
  const previousUrl = process.env.DATABASE_URL;
  const previousSecret = process.env.ADMIN_SECRET_KEY;
  const previousSend = r2.send;
  const secret = randomUUID();
  process.env.DATABASE_URL = "file::memory:";
  process.env.ADMIN_SECRET_KEY = secret;
  try {
    await run("admin_token=" + signToken(secret));
  } finally {
    r2.send = previousSend;
    if (previousUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.ADMIN_SECRET_KEY;
    else process.env.ADMIN_SECRET_KEY = previousSecret;
  }
}

test("没有长度的存储响应一旦超过申报大小就停止读取", async () => {
  await withLocalStorage(async (cookie) => {
    const id = randomUUID().replaceAll("-", "");
    const key = "originals/" + id + ".png";
    await reserveDraftMedia(key, "thumbnails/" + id + ".webp", "image/png", 4);
    let reads = 0;
    async function* chunks() {
      for (let i = 0; i < 5; i++) {
        reads++;
        yield Buffer.alloc(3);
      }
    }
    r2.send = (async () => ({ Body: chunks() })) as typeof r2.send;
    expect((await processFile(key, cookie)()).status).toBe(400);
    expect(reads).toBe(2);
    expect((await findDraftMedia(key))?.ready).toBe(false);
  });
});

test("手机竖拍图缩略图尊重原图方向，不携带原始拍摄信息", async () => {
  const photo = await sharp({
    create: { width: 120, height: 80, channels: 3, background: "#223344" },
  }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const metadata = await sharp(await generateThumbnail(photo)).metadata();
  expect(metadata).toMatchObject({ width: 80, height: 120 });
  expect(metadata.exif).toBeUndefined();
});

test("未传完的原图无法公开，重试后生成加密的 WebP 预览且不重复写入", async () => {
  await withLocalStorage(async (cookie) => {
    const id = randomUUID().replaceAll("-", "");
    const key = "originals/" + id + ".png";
    const thumb = "thumbnails/" + id + ".webp";
    const image = await sharp({
      create: { width: 1600, height: 1000, channels: 3, background: "#223344" },
    }).png().toBuffer();
    const fields = await reserveDraftMedia(key, thumb, "image/png", image.length);
    const writes: Buffer[] = [];
    let uploaded = image.subarray(0, -1);
    r2.send = (async (command: { input: Record<string, unknown> }) => {
      const input = command.input;
      if (input.SSECustomerKey !== fields.SSECustomerKey ||
        input.SSECustomerKeyMD5 !== fields.SSECustomerKeyMD5) throw new Error("Invalid media headers");
      if (input.Key === key) return { Body: [uploaded], ContentLength: uploaded.length };
      if (input.Key !== thumb || !Buffer.isBuffer(input.Body) || input.ContentType !== "image/webp" ||
        input.CacheControl !== "private, no-store") throw new Error("Invalid thumbnail");
      writes.push(input.Body);
      return {};
    }) as typeof r2.send;
    const finish = processFile(key, cookie);
    expect((await finish()).status).toBe(400);
    expect((await findDraftMedia(key))?.ready).toBe(false);
    expect(writes).toHaveLength(0);
    uploaded = image;
    const payload = { imageUrl: WORK_MEDIA_PREFIX + key, thumbUrl: WORK_MEDIA_PREFIX + thumb };
    expect(await (await finish()).json()).toEqual(payload);
    expect(await (await finish()).json()).toEqual(payload);
    expect(writes).toHaveLength(1);
    expect(await sharp(writes[0]).metadata()).toMatchObject({ format: "webp", width: 1080, height: 675 });
    expect((await findDraftMedia(thumb))?.ready).toBe(true);
  });
});

test("隔离对象存储保护未发布视频，公开后支持分段播放，撤回后再次拦截", async () => {
  await withLocalStorage(async (cookie) => {
    const calls: string[] = [];
    const id = randomUUID().replaceAll("-", "");
    const key = "originals/" + id + ".mp4";
    const path = WORK_MEDIA_PREFIX + key;
    const url = "http://localhost" + path;
    const fields = await reserveDraftMedia(key, key, "video/mp4", 8);
    let size = 7;
    r2.send = (async (command: { input: Record<string, string> }) => {
      if (command.input.SSECustomerKey !== fields.SSECustomerKey ||
        command.input.SSECustomerKeyMD5 !== fields.SSECustomerKeyMD5) throw new Error("Invalid media headers");
      if (command instanceof HeadObjectCommand) return { ContentLength: size };
      calls.push(command.input.Range || "all");
      const range = command.input.Range;
      return {
        Body: { transformToWebStream: () => new Response(range ? "cde" : "abcdefgh").body },
        ContentRange: range ? "bytes 2-4/8" : undefined, ContentLength: range ? 3 : 8,
      };
    }) as typeof r2.send;
    const get = (headers: Record<string, string> = {}) =>
      GET(new NextRequest(url, { headers }), { params: Promise.resolve({ path: key.split("/") }) });
    const head = (headers: Record<string, string> = {}) =>
      HEAD(new NextRequest(url, { method: "HEAD", headers }), { params: Promise.resolve({ path: key.split("/") }) });
    const author = { cookie };
    const finish = processFile(key, cookie);
    expect((await finish()).status).toBe(400);
    expect((await get(author)).status).toBe(404);
    size = 8;
    expect(await (await finish()).json()).toEqual({ imageUrl: path, thumbUrl: path });
    expect((await get()).status).toBe(404);
    expect((await head()).status).toBe(404);
    expect(calls).toEqual([]);
    expect((await head(author)).headers.get("cache-control")).toContain("no-store");
    const preview = await get(author);
    expect(preview.status).toBe(200);
    expect(preview.headers.get("cache-control")).toContain("no-store");
    expect(await preview.text()).toBe("abcdefgh");
    await db.execute({
      sql: "INSERT INTO works (id,title,description,image_url,thumb_url) VALUES(?, '视频', '演示', ?, ?)",
      args: [id, path, path],
    });
    const info = await head();
    expect(info.status).toBe(200);
    expect(info.headers.get("content-length")).toBe("8");
    expect(info.headers.get("content-type")).toBe("video/mp4");
    expect(info.body).toBeNull();
    expect(calls).toEqual(["all"]);
    const partial = await get({ range: "bytes=2-4" });
    expect(partial.status).toBe(206);
    expect(partial.headers.get("content-range")).toBe("bytes 2-4/8");
    expect(partial.headers.get("content-type")).toBe("video/mp4");
    expect(partial.headers.get("accept-ranges")).toBe("bytes");
    expect(await partial.text()).toBe("cde");
    expect((await get({ range: "bytes=0-1,3-5" })).status).toBe(416);
    await db.execute({ sql: "DELETE FROM works WHERE id = ?", args: [id] });
    expect((await get()).status).toBe(404);
    expect(calls).toEqual(["all", "bytes=2-4"]);
  });
});

test("同一素材被作品和草稿引用时清理只解除当前引用，最后一次移除才回收", async () => {
  const client = createClient({ url: "file::memory:" });
  const previousSend = r2.send;
  const deleted: string[] = [];
  const key = "originals/shared.png";
  const thumb = "thumbnails/shared.webp";
  const pair = [WORK_MEDIA_PREFIX + key, WORK_MEDIA_PREFIX + thumb];
  const body = JSON.stringify({ assets: [{ imageUrl: pair[0], thumbUrl: pair[1] }] });
  r2.send = (async (command: { input: { Delete: { Objects: Array<{ Key: string }> } } }) => {
    deleted.push(...command.input.Delete.Objects.map((item) => item.Key));
    return {};
  }) as typeof r2.send;
  const cleanup = async () => {
    await enqueueR2DeleteInTransaction(client, pair);
    await expect(processR2DeleteJobs(5, client)).resolves.toMatchObject({ succeeded: 1, failed: 0 });
  };
  try {
    await client.executeMultiple(BASE_SCHEMA_SQL);
    await client.execute({
      sql: "INSERT INTO work_draft_media (original_key,thumb_key,object_secret,content_type,byte_size) VALUES (?,?,randomblob(32),'image/png',20)",
      args: [key, thumb],
    });
    await client.execute({
      sql: "INSERT INTO works (id,title,description,image_url,thumb_url) VALUES ('one','作品','简介',?,?)",
      args: pair,
    });
    for (const id of ["one", "two"]) {
      await client.execute({
        sql: "INSERT INTO work_drafts (id,revision,content,updated_at) VALUES (?,?,?,datetime('now'))",
        args: [id, randomUUID(), body],
      });
    }
    await client.execute("DELETE FROM work_drafts WHERE id = 'one'");
    await cleanup();
    await client.execute("DELETE FROM works WHERE id = 'one'");
    await cleanup();
    expect(deleted).toEqual([]);
    expect((await client.execute("SELECT original_key FROM work_draft_media")).rows).toHaveLength(1);
    await client.execute("DELETE FROM work_drafts WHERE id = 'two'");
    await cleanup();
    expect(deleted).toEqual([key, thumb]);
    expect((await client.execute("SELECT original_key FROM work_draft_media")).rows).toHaveLength(0);
  } finally {
    r2.send = previousSend;
    client.close();
  }
});
