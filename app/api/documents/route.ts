import { revalidatePath } from "next/cache";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { fail, ok } from "@/lib/api-response";
import { requireSameOrigin } from "@/lib/api-security";
import { requireAuth } from "@/lib/auth";
import { MAX_DOCUMENT_UPLOAD_BYTES } from "@/lib/document-downloads";
import { reportApiError } from "@/lib/monitoring";
import { readJsonBody } from "@/lib/request-body";
import { getPublishedDocument, prepareDocumentUpload, publishDocument } from "./storage";

const documentKind = z.enum(["resume", "portfolio"]);
const uploadInput = z.discriminatedUnion("action", [
  z.object({ action: z.literal("prepare"), kind: documentKind, size: z.int().positive() }),
  z.object({ action: z.literal("publish"), kind: documentKind, uploadId: z.uuidv4() }),
]);

function okNoStore<T>(data: T) {
  const response = ok(data);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export async function GET(req: NextRequest) {
  const unauthorized = await requireAuth(req);
  if (unauthorized) return unauthorized;

  try {
    const [resume, portfolio] = await Promise.all([
      getPublishedDocument("resume"),
      getPublishedDocument("portfolio"),
    ]);
    return okNoStore({ resume, portfolio });
  } catch (error) {
    reportApiError({ scope: "documents.status", message: error instanceof Error ? error.name : "Unknown error" });
    return fail("SERVER_ERROR", "读取 PDF 发布状态失败", 500);
  }
}

export async function POST(req: NextRequest) {
  const blockedOrigin = requireSameOrigin(req);
  if (blockedOrigin) return blockedOrigin;
  const unauthorized = await requireAuth(req);
  if (unauthorized) return unauthorized;

  const body = await readJsonBody(req);
  if (!body.ok) return body.response;
  const input = uploadInput.safeParse(body.data);
  if (!input.success) return fail("BAD_REQUEST", "无效的 PDF 上传请求", 400);

  const data = input.data;
  try {
    if (data.action === "prepare") {
      if (data.size > MAX_DOCUMENT_UPLOAD_BYTES) {
        return fail("PAYLOAD_TOO_LARGE", "PDF 文件大小不能超过 50 MB", 413);
      }
      return okNoStore(await prepareDocumentUpload(data.kind, data.size));
    }

    const result = await publishDocument(data.kind, data.uploadId);
    switch (result.status) {
      case "published":
        revalidatePath("/");
        return okNoStore(result.document);
      case "missing":
        return fail("NOT_FOUND", "找不到已上传的 PDF，请重新上传", 404);
      case "changed":
        return fail("CONFLICT", "PDF 在发布时发生变化，请重新上传", 409);
      case "invalid":
        return fail("BAD_REQUEST", "上传的文件不是有效的 PDF", 400);
      case "too-large":
        return fail("PAYLOAD_TOO_LARGE", "PDF 文件大小不能超过 50 MB", 413);
    }
  } catch (error) {
    reportApiError({ scope: `documents.${data.action}`, message: error instanceof Error ? error.name : "Unknown error" });
    return fail("SERVER_ERROR", data.action === "prepare" ? "创建 PDF 上传链接失败" : "发布 PDF 失败", 500);
  }
}
