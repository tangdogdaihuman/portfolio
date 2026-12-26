import type { NextRequest } from "next/server";
import { requireSameOrigin } from "@/lib/api-security";
import { requireAuth } from "@/lib/auth";
import { fail, ok } from "@/lib/api-response";
import { readJsonBody } from "@/lib/request-body";
import { discardDraft, readDraft, saveDraft } from "@/lib/work-drafts";
import { workIdSchema } from "@/lib/validate/work-draft";

type Context = { params: Promise<{ id: string }> };

async function handle(req: NextRequest, { params }: Context) {
  const blocked = (req.method !== "GET" && requireSameOrigin(req)) || await requireAuth(req);
  if (blocked) return blocked;
  const { id } = await params;
  if (!workIdSchema.safeParse(id).success) return fail("BAD_REQUEST", "作品编号无效", 400);
  try {
    if (req.method === "GET") {
      const response = ok(await readDraft(id));
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }
    const body = await readJsonBody(req);
    if (!body.ok) return body.response;
    if (req.method === "DELETE") {
      const revision = (body.data as { revision?: unknown } | null)?.revision;
      if (typeof revision !== "string") return fail("BAD_REQUEST", "缺少草稿版本", 400);
      return await discardDraft(id, revision);
    }
    return await saveDraft(id, body.data);
  } catch {
    return fail("SERVER_ERROR", "草稿暂时无法读写，请稍后重试。", 500);
  }
}

export { handle as GET, handle as PUT, handle as DELETE };
