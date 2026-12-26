import type { NextRequest } from "next/server";
import { GetObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { verifyAuthRequest } from "@/lib/auth";
import { r2, R2_BUCKET } from "@/lib/r2";
import { findDraftMedia } from "@/lib/work-media";
import { WORK_MEDIA_PREFIX, workMediaKey } from "@/lib/upload-policy";

function unavailable(status = 404) {
  return new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });
}

type Context = { params: Promise<{ path: string[] }> };

async function serveMedia(req: NextRequest, { params }: Context, head: boolean) {
  const url = WORK_MEDIA_PREFIX + (await params).path.join("/");
  const key = workMediaKey(url);
  if (!key) return unavailable();
  const range = head ? null : req.headers.get("range");
  if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) return unavailable(416);
  const admin = await verifyAuthRequest(req);
  const media = await findDraftMedia(key, admin ? "preview" : "public");
  if (!media?.ready) return unavailable();
  try {
    const input = { Bucket: R2_BUCKET, Key: key, ...media.encryption };
    const headers = new Headers({
      "Content-Type": media.type,
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
      "Cache-Control": admin ? "private, no-store" : "public, max-age=0, must-revalidate",
      Vary: "Cookie, Range",
    });
    if (head) {
      const info = await r2.send(new HeadObjectCommand(input), { abortSignal: req.signal });
      if (info.ContentLength !== undefined) headers.set("Content-Length", String(info.ContentLength));
      return new Response(null, { headers });
    }
    const result = await r2.send(new GetObjectCommand({ ...input, Range: range ?? undefined }), { abortSignal: req.signal });
    if (!result.Body) return unavailable();
    if (result.ContentLength !== undefined) headers.set("Content-Length", String(result.ContentLength));
    if (result.ContentRange) headers.set("Content-Range", result.ContentRange);
    return new Response(result.Body.transformToWebStream(), { status: result.ContentRange ? 206 : 200, headers });
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    return unavailable(status === 416 || status === 404 ? status : 502);
  }
}

export function GET(req: NextRequest, context: Context) {
  return serveMedia(req, context, false);
}

export function HEAD(req: NextRequest, context: Context) {
  return serveMedia(req, context, true);
}
