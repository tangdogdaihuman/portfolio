import type { NextRequest, NextResponse } from "next/server";
import { fail } from "@/lib/api-response";

type JsonBodyResult =
  | { ok: true; data: unknown }
  | { ok: false; response: NextResponse };

export const PUBLIC_JSON_LIMIT = 16 * 1024;

function tooLarge(): JsonBodyResult {
  return { ok: false, response: fail("PAYLOAD_TOO_LARGE", "请求内容过大，请缩减后重试", 413) };
}

export async function readJsonBody(
  req: NextRequest,
  maxBytes = 5 * 1024 * 1024,
  { allowEmpty = false }: { allowEmpty?: boolean } = {}
): Promise<JsonBodyResult> {
  if (Number(req.headers.get("content-length")) > maxBytes) return tooLarge();
  if (!req.body) return allowEmpty
    ? { ok: true, data: undefined }
    : { ok: false, response: fail("BAD_REQUEST", "Invalid JSON body", 400) };
  const reader = req.body.getReader();
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0;
    let text = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        return tooLarge();
      }
      text += decoder.decode(value, { stream: true });
    }
    if (allowEmpty && size === 0) return { ok: true, data: undefined };
    return { ok: true, data: JSON.parse(text + decoder.decode()) };
  } catch {
    return { ok: false, response: fail("BAD_REQUEST", "Invalid JSON body", 400) };
  } finally {
    reader.releaseLock();
  }
}
