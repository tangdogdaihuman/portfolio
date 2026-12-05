import { expect, test } from "@playwright/test";
import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import { NextRequest } from "next/server";
import { GET as downloadDocument } from "../app/api/documents/[kind]/route";
import { getPublishedDocument, publishDocument } from "../app/api/documents/storage";
import { r2 } from "../lib/r2";
import { newAdminApi } from "./admin-api";

type DocumentCommand = HeadObjectCommand | GetObjectCommand | CopyObjectCommand | DeleteObjectCommand;

async function withR2<T>(handle: (command: DocumentCommand) => unknown, run: () => Promise<T>): Promise<T> {
  const originalSend = r2.send;
  r2.send = (async (command: DocumentCommand) => handle(command)) as typeof r2.send;
  try {
    return await run();
  } finally {
    r2.send = originalSend;
  }
}

function r2Error(status: number) {
  return new S3ServiceException({
    name: `R2 test error ${status}`,
    $fault: status >= 500 ? "server" : "client",
    $metadata: { httpStatusCode: status },
  });
}

test("document upload requires an administrator and a same-origin request", async ({ baseURL, request }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const documents = "/api/documents";
  const data = { action: "prepare", kind: "resume", size: 100 };

  expect((await request.get(documents)).status()).toBe(401);
  expect((await request.post(documents, { headers: { origin: baseURL }, data })).status()).toBe(401);

  const admin = await newAdminApi(baseURL);
  try {
    const response = await admin.post(documents, { headers: { origin: "https://example.org" }, data });
    expect(response.status()).toBe(403);
  } finally {
    await admin.dispose();
  }
});

test("prepare signs the file length and browser PUT headers for a unique staging object", async ({ baseURL }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const admin = await newAdminApi(baseURL);
  try {
    const prepare = (size: number) => admin.post("/api/documents", {
      data: { action: "prepare", kind: "portfolio", size },
    });
    expect((await prepare(0)).status()).toBe(400);
    expect((await prepare(50 * 1024 * 1024 + 1)).status()).toBe(413);

    const response = await prepare(50 * 1024 * 1024);
    expect(response.status(), await response.text()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    const { uploadUrl, uploadId } = await response.json();
    const signedUrl = new URL(uploadUrl);
    expect(uploadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(signedUrl.pathname).toBe(`/documents/staging/portfolio/${uploadId}.pdf`);
    expect(signedUrl.searchParams.get("X-Amz-SignedHeaders")).toBe("cache-control;content-length;content-type;host");
    expect(signedUrl.searchParams.get("X-Amz-Expires")).toBe("300");
    expect(signedUrl.searchParams.has("x-amz-checksum-crc32")).toBe(false);

    const page = await admin.get("/robots.txt");
    const connectSources = page.headers()["content-security-policy"]
      ?.split(";")
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith("connect-src "))
      ?.split(/\s+/);
    expect(connectSources).toContain(signedUrl.origin);

    const next = await prepare(50 * 1024 * 1024);
    expect((await next.json()).uploadId).not.toBe(uploadId);
  } finally {
    await admin.dispose();
  }
});

test("downloads use a versioned R2 target or the same-site PDF when R2 is unavailable", async () => {
  const originalUrl = process.env.R2_PUBLIC_URL;
  process.env.R2_PUBLIC_URL = "https://pdf.example.test/";
  try {
    const request = new NextRequest("https://example.test/api/documents/portfolio?redirect=https://elsewhere.test");
    const params = Promise.resolve({ kind: "portfolio" });

    const available = await withR2((command) => {
      expect(command).toBeInstanceOf(HeadObjectCommand);
      expect(command.input.Key).toBe("documents/portfolio-tangzihang.pdf");
      return { ETag: '"abc001"' };
    }, () => downloadDocument(request, { params }));
    expect(available.status).toBe(307);
    expect(available.headers.get("location")).toBe("https://pdf.example.test/documents/portfolio-tangzihang.pdf?v=abc001");
    expect(available.headers.get("cache-control")).toBe("no-store");

    for (const status of [404, 503]) {
      const fallback = await withR2(() => { throw r2Error(status); }, () => downloadDocument(request, { params }));
      expect(fallback.status).toBe(307);
      expect(fallback.headers.get("location")).toBe("/portfolio-tangzihang.pdf?v=408107be0");
      expect(fallback.headers.get("cache-control")).toBe("no-store");
    }
  } finally {
    if (originalUrl === undefined) delete process.env.R2_PUBLIC_URL;
    else process.env.R2_PUBLIC_URL = originalUrl;
  }
});

test("publishing validates bounded byte ranges and conditionally replaces the selected PDF", async () => {
  const uploadId = "c0399f75-bd3b-4af0-bda8-bbeec09bf9da";
  const stagingKey = `documents/staging/resume/${uploadId}.pdf`;
  const liveKey = "documents/resume-tangzihang.pdf";
  const updatedAt = new Date("2026-12-06T03:04:05.000Z");
  const etag = '"staged-checksum"';
  let publishedSize = 1200;
  let shouldConflict = true;
  let staged = true;
  const source = { ContentLength: 2500, ContentType: "application/pdf", ETag: etag };

  await withR2((command) => {
    const { Key } = command.input;
    if (command instanceof HeadObjectCommand) {
      if (Key === liveKey) return { ContentLength: publishedSize, LastModified: updatedAt };
      expect(Key).toBe(stagingKey);
      if (!staged) throw r2Error(404);
      return source;
    }
    if (command instanceof GetObjectCommand) {
      expect(Key).toBe(stagingKey);
      expect(command.input.IfMatch).toBe(etag);
      if (command.input.Range === "bytes=0-4") {
        return { ContentLength: 5, Body: { transformToString: async () => "%PDF-" } };
      }
      expect(command.input.Range).toBe("bytes=1476-2499");
      return { ContentLength: 1024, Body: { transformToString: async () => "0".repeat(1018) + "%%EOF\n" } };
    }
    if (command instanceof CopyObjectCommand) {
      expect(Key).toBe(liveKey);
      expect(command.input.CopySource).toMatch(/^[^/]+\/documents\/staging\/resume\/c0399f75-bd3b-4af0-bda8-bbeec09bf9da\.pdf$/);
      expect(command.input.CopySourceIfMatch).toBe(etag);
      expect(command.input.MetadataDirective).toBe("REPLACE");
      expect(command.input.ContentType).toBe("application/pdf");
      const disposition = command.input.ContentDisposition ?? "";
      expect(disposition).toMatch(/^attachment; filename="resume-tangzihang\.pdf"; filename\*=UTF-8''/);
      expect(decodeURIComponent(disposition.split("''")[1])).toBe("唐子航-简历.pdf");
      if (shouldConflict) throw r2Error(412);
      publishedSize = source.ContentLength;
      return { CopyObjectResult: { LastModified: updatedAt, ETag: etag } };
    }
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect(Key).toBe(stagingKey);
    staged = false;
    return {};
  }, async () => {
    expect(await publishDocument("resume", uploadId)).toEqual({ status: "changed" });
    expect(await getPublishedDocument("resume")).toEqual({ size: 1200, updatedAt: updatedAt.toISOString() });
    expect(staged).toBe(true);

    shouldConflict = false;
    const result = await publishDocument("resume", uploadId);
    expect(result).toEqual({ status: "published", document: { size: 2500, updatedAt: updatedAt.toISOString() } });
    expect(await getPublishedDocument("resume")).toEqual({ size: 2500, updatedAt: updatedAt.toISOString() });
    expect(await publishDocument("resume", uploadId)).toEqual({ status: "missing" });
  });
});

test("a staged upload claiming to be PDF cannot publish without the PDF file signature", async () => {
  const uploadId = "c0399f75-bd3b-4af0-bda8-bbeec09bf9da";
  await withR2((command) => {
    if (command instanceof HeadObjectCommand) {
      return { ContentLength: 15, ContentType: "application/pdf", ETag: '"wrong-format"' };
    }
    if (command instanceof GetObjectCommand) {
      const text = command.input.Range === "bytes=0-4" ? "<div>" : "<div>test</div>";
      return { ContentLength: text.length, Body: { transformToString: async () => text } };
    }
    throw new Error("Invalid file must not be copied or deleted");
  }, async () => {
    expect(await publishDocument("resume", uploadId)).toEqual({ status: "invalid" });
  });
});

test("document routes reject unrecognized kinds and non-UUID staging references", async ({ baseURL, request }) => {
  if (!baseURL) throw new Error("baseURL is required");
  const publicResponse = await request.get("/api/documents/toString", { maxRedirects: 0 });
  expect(publicResponse.status()).toBe(404);
  expect(publicResponse.headers().location).toBeUndefined();

  const admin = await newAdminApi(baseURL);
  try {
    const response = await admin.post("/api/documents", {
      data: { action: "publish", kind: "resume", uploadId: "../portfolio.pdf" },
    });
    expect(response.status()).toBe(400);
  } finally {
    await admin.dispose();
  }
});
