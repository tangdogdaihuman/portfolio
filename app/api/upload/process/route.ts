import { NextRequest } from "next/server";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3ServiceException } from "@aws-sdk/client-s3";
import { requireSameOrigin } from "@/lib/api-security";
import { requireAuth } from "@/lib/auth";
import { generateThumbnail } from "@/lib/image";
import { r2, R2_BUCKET, publicUrl } from "@/lib/r2";
import { IMMUTABLE_CACHE_CONTROL } from "@/lib/media-url";
import { reportApiError, reportMetric } from "@/lib/monitoring";
import { getIdempotencyStore } from "@/lib/idempotency-store";
import { fail, ok } from "@/lib/api-response";
import { readJsonBody } from "@/lib/request-body";
import { formatBytes, getUploadThumbnailKey, MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES } from "@/lib/upload-policy";

export async function POST(req: NextRequest) {
  try {
    const blockedOrigin = requireSameOrigin(req);
    if (blockedOrigin) return blockedOrigin;

    const unauth = await requireAuth(req);
    if (unauth) return unauth;

    const body = await readJsonBody(req);
    if (!body.ok) return body.response;
    if (!body.data || typeof body.data !== "object") {
      return fail("BAD_REQUEST", "Invalid process payload", 400);
    }
    const input = body.data as Record<string, unknown>;
    const originalKey = input.originalKey;
    const requestId = typeof input.requestId === "string" ? input.requestId : "";
    const thumbKey = typeof originalKey === "string" ? getUploadThumbnailKey(originalKey) : null;
    if (typeof originalKey !== "string" || !thumbKey) {
      reportMetric({ scope: "upload.process.invalid_key", value: 1, path: req.nextUrl.pathname });
      return fail("BAD_REQUEST", "Invalid originalKey", 400);
    }
    const cacheKey = requestId ? `upload:process:${requestId}` : "";
    const cached = cacheKey
      ? getIdempotencyStore().get<{ originalKey: string; imageUrl: string; thumbUrl: string }>(cacheKey)
      : null;
    if (cached) {
      if (cached.originalKey !== originalKey) {
        return fail("BAD_REQUEST", "requestId reused with a different originalKey", 400);
      }
      return ok({ imageUrl: cached.imageUrl, thumbUrl: cached.thumbUrl });
    }

    if (thumbKey === originalKey) {
      const head = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: originalKey }));
      const size = Number(head.ContentLength ?? 0);
      if (size <= 0 || size > MAX_VIDEO_UPLOAD_BYTES) {
        reportMetric({ scope: "upload.process.video_too_large", value: 1, path: req.nextUrl.pathname, meta: { originalKey, size } });
        return fail("PAYLOAD_TOO_LARGE", `视频过大，限制为 ${formatBytes(MAX_VIDEO_UPLOAD_BYTES)}`, 413);
      }
      const videoPayload = { imageUrl: publicUrl(originalKey), thumbUrl: publicUrl(originalKey) };
      if (cacheKey) {
        getIdempotencyStore().set(cacheKey, { originalKey, ...videoPayload }, 10 * 60 * 1000);
      }
      return ok(videoPayload);
    }

    const getResponse = await r2.send(
      new GetObjectCommand({ Bucket: R2_BUCKET, Key: originalKey })
    );
    if (!getResponse.Body) {
      reportMetric({ scope: "upload.process.empty_original", value: 1, path: req.nextUrl.pathname, meta: { originalKey } });
      return fail("BAD_REQUEST", "Original file is empty or not found", 400);
    }
    if (getResponse.ContentLength && getResponse.ContentLength > MAX_IMAGE_UPLOAD_BYTES) {
      reportMetric({ scope: "upload.process.too_large", value: 1, path: req.nextUrl.pathname, meta: { originalKey, size: getResponse.ContentLength } });
      return fail("PAYLOAD_TOO_LARGE", `图片过大，限制为 ${formatBytes(MAX_IMAGE_UPLOAD_BYTES)}`, 413);
    }
    const chunks: Buffer[] = [];
    for await (const chunk of getResponse.Body as AsyncIterable<Uint8Array>) {
      chunks.push(Buffer.from(chunk));
    }
    const originalBuffer = Buffer.concat(chunks);
    if (originalBuffer.length === 0) {
      reportMetric({ scope: "upload.process.empty_buffer", value: 1, path: req.nextUrl.pathname, meta: { originalKey } });
      return fail("BAD_REQUEST", "Original file is empty", 400);
    }

    const thumbnail = await generateThumbnail(originalBuffer);
    try {
      await r2.send(
        new PutObjectCommand({
          Bucket: R2_BUCKET,
          Key: thumbKey,
          Body: thumbnail,
          ContentType: "image/webp",
          CacheControl: IMMUTABLE_CACHE_CONTROL,
          IfNoneMatch: "*",
        })
      );
    } catch (error) {
      if (!(error instanceof S3ServiceException) || error.$metadata.httpStatusCode !== 412) throw error;
    }

    const payload = {
      imageUrl: publicUrl(originalKey),
      thumbUrl: publicUrl(thumbKey),
    };
    if (cacheKey) {
      getIdempotencyStore().set(cacheKey, { originalKey, ...payload }, 10 * 60 * 1000);
    }
    return ok(payload);
  } catch (error) {
    reportApiError({
      scope: "upload.process.exception",
      message: error instanceof Error ? error.message : "Unknown error",
      path: req.nextUrl.pathname,
    });
    return fail("SERVER_ERROR", "处理图片失败", 500);
  }
}

