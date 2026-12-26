"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Work, WorkImage } from "@/lib/types";
import type { DraftRecord } from "@/lib/work-content";
import WorkEditor, { type EditorCallbacks } from "@/components/admin/work-editor";
import { fromWork } from "@/components/admin/work-form-state";
import type { EditorSession } from "@/components/admin/use-work-draft";

async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (!response.ok) throw new Error("Could not load work");
  return response.json() as Promise<T>;
}

async function loadSession(id: string, unpublished: boolean, signal: AbortSignal): Promise<EditorSession> {
  const draft = await read<DraftRecord | null>(`/api/work-drafts/${id}`, signal);
  if (unpublished && !draft) throw new Error("No draft");
  if (unpublished && draft && !draft.baseUpdatedAt) return draft;

  const [work, images] = await Promise.all([
    read<Work>(`/api/works/${id}`, signal),
    read<WorkImage[]>(`/api/works/${id}/images`, signal),
  ]);
  if (draft && (!draft.synced || draft.baseUpdatedAt === work.updated_at)) {
    return { ...draft, conflict: draft.baseUpdatedAt !== work.updated_at };
  }

  const content = fromWork(work, images);
  if (draft) {
    const missing = draft.content.assets.filter((item) => !content.assets.some((asset) => asset.id === item.id));
    const privateNotes = draft.content.notes.filter((note) => !note.publish);
    const referenced = new Set(privateNotes.flatMap((note) => note.placements.map((p) => p.mediaId)));
    content.assets.push(...missing.filter((item) => item.access !== "gallery" || referenced.has(item.id))
      .map((item) => ({ ...item, access: "private" as const })));
    content.notes.push(...privateNotes);
  }
  return {
    id, content, revision: draft?.revision ?? null, synced: true,
    baseUpdatedAt: work.updated_at, updatedAt: draft?.updatedAt ?? "",
  };
}

export default function EditWorkForm({ workId, unpublished = false, ...callbacks }: EditorCallbacks & {
  workId: string;
  unpublished?: boolean;
}) {
  const [session, setSession] = useState<EditorSession | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const next = await loadSession(workId, unpublished, controller.signal);
      if (controller.signal.aborted) return;
      setFailed(false);
      setSession(next);
      setVersion((v) => v + 1);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [workId, unpublished]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => void load());
    return () => {
      cancelAnimationFrame(frame);
      request.current?.abort();
    };
  }, [load]);

  if (session) return <WorkEditor key={version} session={session} {...callbacks} reload={load} reloadFailed={failed} />;
  if (failed) return (
    <div className="glass space-y-3 rounded-2xl p-4 text-sm text-text-muted">
      <p role="alert">加载作品失败，请重试</p>
      <div className="flex gap-4">
        <button type="button" onClick={callbacks.onCancel} className="hover:text-text">← 返回</button>
        <button type="button" onClick={load} className="text-accent hover:underline">重试加载作品</button>
      </div>
    </div>
  );
  return <p role="status" className="text-text-muted text-sm">正在加载作品…</p>;
}
