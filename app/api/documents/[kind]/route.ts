import type { NextRequest } from "next/server";
import { fail } from "@/lib/api-response";
import { DOCUMENTS, isDocumentKind } from "@/lib/document-downloads";
import { getPublishedDocumentUrl } from "../storage";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isDocumentKind(kind)) return fail("NOT_FOUND", "找不到该文件", 404);

  const { fallbackFilename, fallbackVersion } = DOCUMENTS[kind];
  const location = await getPublishedDocumentUrl(kind).catch(() => null);
  return new Response(null, {
    status: 307,
    headers: {
      Location: location ?? `/${fallbackFilename}?v=${fallbackVersion}`,
      "Cache-Control": "no-store",
    },
  });
}
