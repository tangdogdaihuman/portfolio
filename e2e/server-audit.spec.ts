import { expect, test } from "@playwright/test";
import { createClient } from "@libsql/client";
import { r2 } from "../lib/r2";
import { enqueueR2DeleteInTransaction, processR2DeleteJobs } from "../lib/r2-delete-jobs";
import { BASE_SCHEMA_SQL } from "../lib/schema";
import { uploadImageToR2 } from "../lib/upload-client";
import { newAdminApi } from "./admin-api";
import { makeSource } from "./work-draft-helpers";

test("R2 cleanup preserves references saved under a legacy media URL", async () => {
  const client = createClient({ url: "file::memory:" });
  const originalPublicUrl = process.env.R2_PUBLIC_URL;
  const originalSend = r2.send;
  const deleted: string[] = [];
  process.env.R2_PUBLIC_URL = "https://cdn.example.test";
  r2.send = ((command: { input: { Delete: { Objects: Array<{ Key: string }> } } }) => {
    deleted.push(...command.input.Delete.Objects.map(({ Key }) => Key));
    return Promise.resolve({});
  }) as typeof r2.send;

  try {
    await client.executeMultiple(BASE_SCHEMA_SQL);
    await client.execute({
      sql: "INSERT INTO works (id, title, description, image_url, thumb_url) VALUES (?, ?, ?, ?, ?)",
      args: ["legacy", "Legacy", "Legacy cover", "https://pub-legacy.r2.dev/originals/cover.png?version=1", "https://cdn.example.test/thumbnails/cover.webp"],
    });
    await client.execute({
      sql: "INSERT INTO work_images (id, work_id, image_url, thumb_url) VALUES (?, ?, ?, ?)",
      args: ["legacy-image", "legacy", "https://cdn.example.test/originals/al\tter\nna\rte.png?v=2", "https://pub-legacy.r2.dev/thumbnails/alternate.webp"],
    });
    await enqueueR2DeleteInTransaction(client, [
      "https://cdn.example.test/originals/cover.png",
      "https://cdn.example.test/originals/alternate.png",
      "https://cdn.example.test/thumbnails/alternate.webp",
      "https://cdn.example.test/originals/removed.png",
    ]);

    await expect(processR2DeleteJobs(5, client)).resolves.toMatchObject({ succeeded: 1, failed: 0 });
    expect(deleted).toEqual(["originals/removed.png"]);
  } finally {
    r2.send = originalSend;
    client.close();
    if (originalPublicUrl === undefined) delete process.env.R2_PUBLIC_URL;
    else process.env.R2_PUBLIC_URL = originalPublicUrl;
  }
});

test("replacing a work gallery updates both the cover URLs and the cover size", async ({ baseURL }) => {
  const api = await newAdminApi(baseURL!);
  let workId = "";
  const initial = {
    imageUrl: "https://example.test/initial.png",
    thumbUrl: "https://example.test/initial.webp",
    imageSize: 2048,
  };
  const replacement = {
    imageUrl: "https://example.test/replacement.png",
    thumbUrl: "https://example.test/replacement.webp",
    imageSize: 789,
  };
  try {
    const created = await api.post("/api/works", {
      data: { title: "Cover size", description: "Gallery replacement", ...initial, images: [initial] },
    });
    expect(created.status(), await created.text()).toBe(201);
    workId = (await created.json()).id;
    const replace = await api.put(`/api/works/${workId}/images`, { data: [replacement] });
    expect(replace.status(), await replace.text()).toBe(200);

    const read = await api.get(`/api/works/${workId}`);
    expect(await read.json()).toMatchObject({
      image_url: replacement.imageUrl,
      thumb_url: replacement.thumbUrl,
      image_size: replacement.imageSize,
    });
  } finally {
    if (workId) await api.delete(`/api/works/${workId}`);
    await api.dispose();
  }
});

test("upload cleanup includes the planned thumbnail when processing loses its response", async () => {
  const originalFetch = globalThis.fetch;
  const imageUrl = "https://cdn.example.test/originals/sample.png";
  const thumbUrl = "https://cdn.example.test/thumbnails/sample.webp";
  const uploadUrl = "https://storage.example.test/signed-put";
  const cleaned: string[] = [];
  globalThis.fetch = async (url, init) => {
    if (url === "/api/upload/presigned") {
      return Response.json({ uploadUrl, originalKey: "originals/sample.png", imageUrl, thumbUrl });
    }
    if (url === uploadUrl) return new Response(null, { status: 204 });
    if (url === "/api/upload/process") throw new Error("Processing response lost");

    expect(url).toBe("/api/upload/cleanup");
    cleaned.push(...JSON.parse(String(init?.body)).urls);
    return Response.json({ cleaned: cleaned.length });
  };
  try {
    const file = new File(["image"], "art.png", { type: "image/png" });
    await expect(uploadImageToR2(file)).rejects.toThrow("Processing response lost");
    expect(cleaned).toEqual([imageUrl, thumbUrl]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("an upload URL binds the declared file type and byte length", async ({ baseURL }) => {
  const api = await newAdminApi(baseURL!);
  try {
    const response = await api.post("/api/upload/presigned", {
      data: { contentType: "image/png", fileSize: 256, requestId: `signed-file-${Date.now()}` },
    });
    expect(response.status(), await response.text()).toBe(200);
    const payload = await response.json();
    const headers = new URL(payload.uploadUrl).searchParams.get("X-Amz-SignedHeaders")?.split(";");
    expect(headers).toEqual(expect.arrayContaining(["cache-control", "content-type", "content-length"]));
    expect(payload.thumbUrl).toMatch(/^https:\/\/r2\.local\/thumbnails\/[a-z0-9]+\.webp$/);
  } finally {
    await api.dispose();
  }
});

test("an upload request ID only retries the same file length", async ({ baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const data = { contentType: "image/png", fileSize: 256, requestId: `retry-file-${Date.now()}` };
  try {
    const first = await api.post("/api/upload/presigned", { data });
    const retry = await api.post("/api/upload/presigned", { data });
    expect(first.status(), await first.text()).toBe(200);
    expect(retry.status(), await retry.text()).toBe(200);
    expect((await retry.json()).originalKey).toBe((await first.json()).originalKey);
    const changed = await api.post("/api/upload/presigned", { data: { ...data, fileSize: 257 } });
    expect(changed.status(), await changed.text()).toBe(400);
  } finally {
    await api.dispose();
  }
});

test("the first public list read after a write sees the new work", async ({ baseURL, request }) => {
  const api = await newAdminApi(baseURL!);
  let workId = "";
  try {
    const warm = await request.get("/api/works");
    expect(warm.status()).toBe(200);
    const created = await api.post("/api/works", {
      data: {
        title: "Fresh public list",
        description: "Cache revalidation",
        imageUrl: "https://example.test/fresh.png",
        thumbUrl: "https://example.test/fresh.webp",
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    workId = (await created.json()).id;

    const read = await request.get("/api/works");
    expect(read.status()).toBe(200);
    expect(await read.json()).toContainEqual(expect.objectContaining({ id: workId }));
  } finally {
    if (workId) await api.delete(`/api/works/${workId}`);
    await api.dispose();
  }
});

test("a visit from the admin's network is counted without retaining referrer query data", async ({ baseURL, request }) => {
  const api = await newAdminApi(baseURL!);
  const work = await makeSource(api, 1);
  const path = `/work/${work.id}`;
  const referrer = "https://referrer.example.test";
  try {
    const tracked = await request.post("/api/visits", {
      headers: { origin: baseURL!, "user-agent": "Mozilla/5.0 Visit Regression" },
      data: { path, referrer: `${referrer}/incoming?campaign=e2e#section` },
    });
    expect(tracked.status(), await tracked.text()).toBe(201);

    const read = await api.get("/api/visits");
    expect(read.status()).toBe(200);
    expect((await read.json()).recent).toContainEqual(expect.objectContaining({ path, referrer }));
  } finally {
    await api.delete(`/api/works/${work.id}`);
    await api.dispose();
  }
});
