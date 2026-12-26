import type { NextRequest } from "next/server";
import { GetObjectCommand } from "@aws-sdk/client-s3";
import { verifyAuthRequest } from "@/lib/auth";
import { r2, R2_BUCKET } from "@/lib/r2";
import { findDraftMedia, isPublishedMedia } from "@/lib/work-media";
import { WORK_MEDIA_PREFIX, workMediaKey } from "@/lib/upload-policy";

function unavailable(status = 404) {
  return new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  const url = WORK_MEDIA_PREFIX + (await params).path.join("/");
  const key = workMediaKey(url);
  if (!key) return unavailable();
  const range = req.headers.get("range");
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return unavailable(416);
  const admin = await verifyAuthRequest(req);
  if (!admin && !await isPublishedMedia(url)) return unavailable();
  const media = await findDraftMedia(key);
  if (!media?.ready) return unavailable();
  try {
    const result = await r2.send(new GetObjectCommand({
      Bucket: R2_BUCKET, Key: key, Range: range ?? undefined, ...media.encryption,
    }), { abortSignal: req.signal });
    if (!result.Body) return unavailable();
    const headers = new Headers({
      "Content-Type": media.type,
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
      "Cache-Control": admin ? "private, no-store" : "public, max-age=0, must-revalidate",
      Vary: "Cookie, Range",
    });
    if (result.ContentLength !== undefined) headers.set("Content-Length", String(result.ContentLength));
    if (result.ContentRange) headers.set("Content-Range", result.ContentRange);
    return new Response(result.Body.transformToWebStream(), { status: result.ContentRange ? 206 : 200, headers });
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    return unavailable(status === 416 || status === 404 ? status : 502);
  }
}
