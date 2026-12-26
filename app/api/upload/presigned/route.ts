import { NextRequest } from "next/server";
import { createId } from "@paralleldrive/cuid2";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { requireSameOrigin } from "@/lib/api-security";
import { requireAuth } from "@/lib/auth";
import { r2, R2_BUCKET, publicUrl } from "@/lib/r2";
import { IMMUTABLE_CACHE_CONTROL } from "@/lib/media-url";
import { reportApiError, reportMetric } from "@/lib/monitoring";
import { getIdempotencyStore } from "@/lib/idempotency-store";
import { fail, ok } from "@/lib/api-response";
import { PUBLIC_JSON_LIMIT, readJsonBody } from "@/lib/request-body";
import { formatBytes, getUploadLimitForType, getUploadThumbnailKey, WORK_MEDIA_PREFIX } from "@/lib/upload-policy";
import { reserveDraftMedia, uploadHeaders } from "@/lib/work-media";

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/avif", "video/mp4", "video/webm", "video/quicktime", "video/x-msvideo", "video/x-matroska"]);

const EXT_MAP: Record<string, string> = {
  "video/quicktime": "mov",
  "video/x-msvideo": "avi",
  "video/x-matroska": "mkv",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

type UploadLink = {
  headers?: Record<string, string>;
  uploadUrl: string;
  originalKey: string;
  imageUrl: string;
  thumbUrl: string;
  contentType: string;
};

function uploadResponse(payload: UploadLink) {
  const response = ok(payload);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function POST(req: NextRequest) {
  try {
    const blockedOrigin = requireSameOrigin(req);
    if (blockedOrigin) return blockedOrigin;

    const unauth = await requireAuth(req);
    if (unauth) return unauth;

    const body = await readJsonBody(req, PUBLIC_JSON_LIMIT);
    if (!body.ok) return body.response;
    if (!body.data || typeof body.data !== "object") {
      return fail("BAD_REQUEST", "Invalid upload payload", 400);
    }
    const input = body.data as Record<string, unknown>;
    const contentType = input.contentType as string;
    const { fileSize } = input;
    const requestId = input.requestId ?? "";
    if (typeof requestId !== "string" || requestId.length > 128) {
      return fail("BAD_REQUEST", "Invalid request ID", 400);
    }
    if (!ALLOWED.has(contentType)) {
      reportMetric({ scope: "upload.presigned.invalid_type", value: 1, path: req.nextUrl.pathname });
      return fail("BAD_REQUEST", "Invalid file type", 400);
    }
    const limit = getUploadLimitForType(contentType);
    if (typeof fileSize !== "number" || !Number.isSafeInteger(fileSize) || fileSize <= 0 || !limit) {
      return fail("BAD_REQUEST", "Invalid file size", 400);
    }
    if (fileSize > limit) {
      reportMetric({ scope: "upload.presigned.too_large", value: 1, path: req.nextUrl.pathname, meta: { contentType, fileSize, limit } });
      return fail("PAYLOAD_TOO_LARGE", `文件过大，当前类型限制为 ${formatBytes(limit)}`, 413);
    }
    const draft = input.draft === true;
    const cacheKey = requestId ? `upload:presigned:${draft}:${requestId}` : "";
    const cached = cacheKey
      ? getIdempotencyStore().get<{ payload: UploadLink; fileSize: number }>(cacheKey)
      : null;
    if (cached) {
      if (cached.payload.contentType !== contentType || cached.fileSize !== fileSize) {
        return fail("BAD_REQUEST", "Request ID reused with different file details", 400);
      }
      return uploadResponse(cached.payload);
    }
    const ext = EXT_MAP[contentType] || "png";
    const id = createId();
    const originalKey = `originals/${id}.${ext}`;
    const thumbnailKey = getUploadThumbnailKey(originalKey) ?? originalKey;
    const encryption = draft ? await reserveDraftMedia(originalKey, thumbnailKey, contentType, fileSize) : null;
    const headers = encryption ? uploadHeaders(encryption) : undefined;
    const extraHeaders = Object.keys(headers ?? {});

    const signedUrl = await getSignedUrl(
      r2,
      new PutObjectCommand({
        Bucket: R2_BUCKET,
        Key: originalKey,
        ContentType: contentType,
        ContentLength: fileSize,
        CacheControl: draft ? "private, no-store" : IMMUTABLE_CACHE_CONTROL,
        ...(encryption ?? {}),
      }),
      {
        expiresIn: 300,
        signableHeaders: new Set(["cache-control", "content-length", "content-type", ...extraHeaders]),
        unhoistableHeaders: new Set(extraHeaders),
      }
    );

    const payload = {
      uploadUrl: signedUrl,
      originalKey,
      headers,
      imageUrl: draft ? WORK_MEDIA_PREFIX + originalKey : publicUrl(originalKey),
      thumbUrl: draft ? WORK_MEDIA_PREFIX + thumbnailKey : publicUrl(thumbnailKey),
      contentType,
    };
    if (cacheKey) {
      getIdempotencyStore().set(cacheKey, { payload, fileSize }, 4 * 60 * 1000);
    }
    return uploadResponse(payload);
  } catch (error) {
    reportApiError({
      scope: "upload.presigned.exception",
      error,
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "创建上传链接失败", 500);
  }
}

