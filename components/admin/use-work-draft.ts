"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { publishIssue, type WorkDraft } from "@/lib/work-content";
import { copyDraft, patchDraft, type UpdateDraft } from "@/components/admin/work-form-state";

export interface EditorSession {
  id: string;
  baseUpdatedAt: string | null;
  revision: string | null;
  content: WorkDraft;
  updatedAt: string;
  synced: boolean;
  conflict?: boolean;
}

type Operation = "save" | "publish" | "discard" | "copy";
type Result = { revision: string; updatedAt: string };

class DraftError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

async function send(url: string, method: string, payload: unknown) {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    cache: "no-store",
    signal: AbortSignal.timeout(25000),
  });
  const result = await response.json().catch(() => null);
  if (response.status === 401) throw new DraftError("登录已过期。请在新标签页重新登录，再回到这里重试。", 401);
  if (!response.ok || !result) throw new DraftError(result?.message || "保存失败，当前内容仍保留在页面中。", response.status);
  return result;
}

export function useWorkDraft(
  session: EditorSession,
  onDone: () => void,
  showMsg: (text: string, ok: boolean) => void,
  composing: boolean,
) {
  const [content, setContent] = useState(session.content);
  const [saved, setSaved] = useState(session);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(Boolean(session.conflict));
  const [busy, setBusy] = useState<Operation | null>(null);
  const lock = useRef(false);
  const dirty = content !== saved.content;
  const published = session.baseUpdatedAt !== null;
  const update: UpdateDraft = useCallback((patch) => {
    setError("");
    setContent((current) => patchDraft(current, patch));
  }, []);
  const url = `/api/work-drafts/${session.id}`;

  const run = useCallback(async (operation: Operation) => {
    if (lock.current || (conflict && (operation === "save" || operation === "publish"))) return;
    lock.current = true;
    setBusy(operation);
    setError("");
    try {
      if (operation === "discard") {
        if (saved.revision) await send(url, "DELETE", { revision: saved.revision });
        showMsg(published ? "已放弃草稿，公开版本保持不变" : "已放弃草稿", true);
        onDone();
        return;
      }
      if (operation === "copy") {
        await send(`/api/work-drafts/${crypto.randomUUID()}`, "PUT", {
          revision: null, baseUpdatedAt: null, content: copyDraft(content),
        });
        showMsg("已另存为新的私有草稿", true);
        onDone();
        return;
      }
      let revision = saved.revision;
      if (dirty || !revision) {
        const result: Result = await send(url, "PUT", {
          revision, content, baseUpdatedAt: session.baseUpdatedAt,
        });
        if (!result.revision) throw new Error("草稿缺少版本信息");
        revision = result.revision;
        setSaved({ ...session, content, revision, updatedAt: result.updatedAt, synced: false });
      }
      if (operation !== "publish") return;
      const issue = publishIssue(content);
      if (issue) {
        setError(issue);
        return;
      }
      await send(published ? `/api/works/${session.id}/save` : "/api/works", published ? "PUT" : "POST", {
        draftId: session.id,
        revision,
        ...(published ? { expectedUpdatedAt: session.baseUpdatedAt } : {}),
      });
      showMsg(published ? "作品更新已发布" : "作品已发布", true);
      onDone();
    } catch (err) {
      if (err instanceof DraftError && err.status === 409) setConflict(true);
      else setError(err instanceof DraftError ? err.message : "网络连接中断，当前内容仍保留在页面中。");
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }, [conflict, content, dirty, onDone, published, saved, session, showMsg, url]);

  useEffect(() => {
    if (!dirty || busy || conflict || error || composing) return;
    const timer = window.setTimeout(() => void run("save"), 750);
    return () => window.clearTimeout(timer);
  }, [dirty, content, busy, conflict, error, composing, run]);

  const time = saved.updatedAt ? new Date(saved.updatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : "";
  const status = busy === "save" ? "正在保存草稿…" : busy === "publish" ? "正在发布…" :
    conflict ? "版本冲突" : error && dirty ? "草稿保存失败" : dirty ? "有未保存的修改" :
    saved.synced ? "已发布" : saved.revision ? `草稿已保存到服务器 · ${time}` : "新草稿 · 自动保存";
  return { content, update, dirty, busy, saved, conflict, error, status, published, run };
}
