import { expect, test } from "@playwright/test";
import { cleanupUploadedFiles, uploadImageToR2 } from "../lib/upload-client";
import { newAdminApi } from "./admin-api";

const IMAGE_LIMIT = 50 * 1024 * 1024;
const VIDEO_LIMIT = 500 * 1024 * 1024;

test("presigned upload rejects images larger than the processing limit", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  try {
    const response = await api.post("/api/upload/presigned", {
      data: {
        contentType: "image/png",
        fileSize: IMAGE_LIMIT + 1,
        requestId: `oversize-${Date.now()}`,
      },
    });

    expect(response.status()).toBe(413);
    const body = await response.json();
    expect(body.code).toBe("PAYLOAD_TOO_LARGE");
  } finally {
    await api.dispose();
  }
});

test("presigned upload rejects videos larger than the video limit", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  try {
    const response = await api.post("/api/upload/presigned", {
      data: {
        contentType: "video/mp4",
        fileSize: VIDEO_LIMIT + 1,
        requestId: `oversize-video-${Date.now()}`,
      },
    });

    expect(response.status()).toBe(413);
    const body = await response.json();
    expect(body.code).toBe("PAYLOAD_TOO_LARGE");
  } finally {
    await api.dispose();
  }
});

test("process rejects originalKey outside originals/", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  try {
    const response = await api.post("/api/upload/process", {
      data: {
        originalKey: "thumbnails/not-an-original.webp",
        requestId: `bad-key-${Date.now()}`,
      },
    });

    expect(response.status()).toBe(400);
    const body = await response.json();
    expect(body.code).toBe("BAD_REQUEST");
  } finally {
    await api.dispose();
  }
});

test("presigned upload URL omits empty-body checksum and signs cache-control", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const api = await newAdminApi(baseURL);

  try {
    const response = await api.post("/api/upload/presigned", {
      data: {
        contentType: "image/png",
        fileSize: 1024,
        requestId: `url-shape-${Date.now()}`,
      },
    });

    expect(response.status(), await response.text()).toBe(200);
    const body = await response.json();
    const uploadUrl = new URL(body.uploadUrl as string);

    expect(uploadUrl.searchParams.has("x-amz-checksum-crc32")).toBe(false);
    expect(uploadUrl.searchParams.get("X-Amz-SignedHeaders")).toContain("cache-control");
  } finally {
    await api.dispose();
  }
});

test("discarding many uploads queues every URL within the cleanup limit", async () => {
  const batches: string[][] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    expect(input).toBe("/api/upload/cleanup");
    const { urls } = JSON.parse(String(init?.body));
    batches.push(urls);
    if (batches.length === 1) throw new Error("temporary network failure");
    return Response.json({ cleaned: urls.length });
  };

  try {
    const files = Array.from({ length: 26 }, (_, index) => ({
      imageUrl: `https://r2.local/originals/${index}.png`,
      thumbUrl: `https://r2.local/thumbnails/${index}.webp`,
    }));
    await cleanupUploadedFiles([...files, files[0]]);
    expect(batches.map((batch) => batch.length)).toEqual([50, 2]);
    expect(batches.flat()).toEqual(files.flatMap(({ imageUrl, thumbUrl }) => [imageUrl, thumbUrl]));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

for (const failurePoint of ["upload", "process", "response"] as const) {
  test(`failed ${failurePoint} queues the original without replacing the upload error`, async () => {
    const originalFetch = globalThis.fetch;
    const originalKey = "originals/interrupted.png";
    const imageUrl = `https://r2.local/${originalKey}`;
    const uploadUrl = "https://storage.example/signed-put";
    const cleanupBatches: string[][] = [];
    globalThis.fetch = async (input, init) => {
      expect(init?.redirect).toBe("error");
      if (input === "/api/upload/presigned") {
        return Response.json({ uploadUrl, originalKey, imageUrl });
      }
      if (input === uploadUrl) {
        if (failurePoint === "upload") throw new Error("PUT response lost");
        return new Response(null, { status: 204 });
      }
      if (input === "/api/upload/process") {
        if (failurePoint === "process") throw new Error("processing connection lost");
        return Response.json({ message: "processing failed" }, { status: 500 });
      }
      expect(input).toBe("/api/upload/cleanup");
      cleanupBatches.push(JSON.parse(String(init?.body)).urls);
      throw new Error("cleanup connection lost");
    };

    try {
      const file = new File(["image"], "art.png", { type: "image/png" });
      const error = {
        upload: "PUT response lost",
        process: "processing connection lost",
        response: "processing failed",
      }[failurePoint];
      await expect(uploadImageToR2(file)).rejects.toThrow(error);
      expect(cleanupBatches).toEqual([[imageUrl]]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}
