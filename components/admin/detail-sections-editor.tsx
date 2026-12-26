"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import DOMPurify from "dompurify";
import ConfirmDialog from "@/components/admin/confirm-dialog";

interface Section {
  id: string;
  title: string;
  content: string;
}

function applySelectionBold(el: HTMLDivElement) {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return;
  const range = selection.getRangeAt(0);
  if (range.collapsed || !el.contains(range.commonAncestorContainer)) return false;

  const fragment = range.extractContents();
  const strong = document.createElement("strong");
  strong.appendChild(fragment);
  range.insertNode(strong);

  el.focus();
  selection.removeAllRanges();
  const nextRange = document.createRange();
  nextRange.selectNodeContents(strong);
  nextRange.collapse(false);
  selection.addRange(nextRange);
  return true;
}

function sanitizeSectionContent(html: string) {
  return DOMPurify.sanitize(html, { FORBID_TAGS: ["style", "form", "input", "iframe"], FORBID_ATTR: ["style"] });
}

export default function DetailSectionsEditor({ showMsg, onStatusChange }: {
  showMsg: (text: string, ok: boolean) => void;
  onStatusChange: (status: { dirty: boolean; busy: boolean }) => void;
}) {
  const [sections, setSections] = useState<Section[]>([]);
  const [loadStatus, setLoadStatus] = useState<"loading" | "ready" | "error">("loading");
  const [pendingAction, setPendingAction] = useState<"add" | "save" | "delete" | "reorder" | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Section | null>(null);
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  const [dirtyIds, setDirtyIds] = useState(new Set<string>());
  const contentRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const savedSections = useRef(new Map<string, Pick<Section, "title" | "content">>());
  const busy = pendingAction !== null;
  const saving = pendingAction === "save";

  useEffect(() => {
    onStatusChange({ dirty: dirtyIds.size > 0, busy });
  }, [busy, dirtyIds.size, onStatusChange]);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoadStatus("loading");
    try {
      const res = await fetch("/api/detail-sections", { cache: "no-store", signal });
      if (!res.ok) throw new Error("Could not load detail sections");
      const data = await res.json() as Section[];
      if (!Array.isArray(data)) throw new Error("Invalid detail sections");
      if (signal?.aborted) return;
      savedSections.current = new Map(data.map(({ id, title, content }) => [id, { title, content }]));
      setSections(data);
      setLoadStatus("ready");
    } catch {
      if (!signal?.aborted) setLoadStatus("error");
    }
  }, []);

  useEffect(() => {
    const request = new AbortController();
    void Promise.resolve().then(() => load(request.signal));
    return () => request.abort();
  }, [load]);

  useEffect(() => {
    for (const s of sections) {
      const el = contentRefs.current[s.id];
      const clean = sanitizeSectionContent(s.content);
      if (el && el.innerHTML !== clean) {
        el.innerHTML = clean;
      }
    }
  }, [sections]);

  const addSection = async () => {
    if (busy) return;
    setPendingAction("add");

    try {
      const res = await fetch("/api/detail-sections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "新栏目", content: "" }),
      });
      if (!res.ok) throw new Error("add failed");
      const { id } = await res.json();
      savedSections.current.set(id, { title: "新栏目", content: "" });
      setSections((prev) => [...prev, { id, title: "新栏目", content: "" }]);
    } catch {
      showMsg("添加栏目失败，请重试", false);
    } finally {
      setPendingAction(null);
    }
  };

  const updateSection = (id: string, field: "title" | "content", value: string) => {
    setSections((prev) => prev.map((s) => (s.id === id ? { ...s, [field]: value } : s)));
    setDirtyIds((current) => new Set(current).add(id));
  };

  const saveAll = async () => {
    if (busy || dirtyIds.size === 0) return;
    const editedSections = sections.filter((section) => dirtyIds.has(section.id));
    setPendingAction("save");
    const results = await Promise.all(
      editedSections.map(async (s) => {
        const payload = { title: s.title, content: sanitizeSectionContent(s.content) };
        try {
          const res = await fetch(`/api/detail-sections/${s.id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...payload, expected: savedSections.current.get(s.id) }),
          });
          const result = await res.json().catch(() => null);
          if (res.status === 401) {
            return [s.id, "登录已过期。请在新标签页登录后返回这里，重新保存。"] as const;
          }
          if (res.status === 409) {
            return [s.id, "此栏目已在另一会话更新。请先复制草稿，再刷新页面核对最新内容。"] as const;
          }
          if (!res.ok || result?.updated !== true) throw new Error("save failed");
          savedSections.current.set(s.id, payload);
          return [s.id, ""] as const;
        } catch {
          return [s.id, "本条保存失败，点击右上角「保存全部」重试"] as const;
        }
      })
    );
    const errors = Object.fromEntries(results.filter(([, error]) => error));
    const failed = editedSections.filter((section) => errors[section.id]);
    setSaveErrors(errors);
    setDirtyIds(new Set(failed.map((s) => s.id)));
    if (failed.length === 0) {
      showMsg("已保存", true);
    } else {
      showMsg(`有 ${failed.length} 条未保存，草稿已保留`, false);
    }
    setPendingAction(null);
  };

  const deleteSection = async (section: Section) => {
    if (busy) return;
    setPendingAction("delete");

    try {
      const expected = savedSections.current.get(section.id);
      if (!expected) throw new Error("Missing section snapshot");
      const res = await fetch(`/api/detail-sections/${section.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(expected),
      });
      if (res.status === 409) {
        setSaveErrors((errors) => ({
          ...errors, [section.id]: "栏目已在其他页面更改，本次没有删除。请先复制需要保留的内容，再刷新核对。",
        }));
        return;
      }
      if (!res.ok) throw new Error("delete failed");
      savedSections.current.delete(section.id);
      setSections((prev) => prev.filter((s) => s.id !== section.id));
      setDirtyIds((current) => new Set([...current].filter((id) => id !== section.id)));
      setSaveErrors((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== section.id)));
      showMsg("已删除", true);
    } catch {
      showMsg("删除栏目失败，请重试", false);
    } finally {
      setPendingAction(null);
      setPendingDelete(null);
    }
  };

  const moveSection = async (id: string, direction: "up" | "down") => {
    if (busy) return;
    const idx = sections.findIndex((s) => s.id === id);
    if (idx === -1) return;
    const swapIdx = direction === "up" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= sections.length) return;

    const updated = [...sections];
    [updated[idx], updated[swapIdx]] = [updated[swapIdx], updated[idx]];
    setPendingAction("reorder");

    try {
      const res = await fetch("/api/detail-sections/reorder", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: updated.map((section, index) => ({ id: section.id, sortOrder: index })),
        }),
      });
      const result = await res.json();
      if (!res.ok || result?.updated !== true) throw new Error("reorder failed");
      setSections((current) => {
        const next = [...current];
        [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
        return next;
      });
    } catch {
      showMsg("栏目排序失败，请重试", false);
    } finally {
      setPendingAction(null);
    }
  };

  const formatBold = (id: string) => {
    const editor = contentRefs.current[id];
    if (editor && applySelectionBold(editor)) updateSection(id, "content", editor.innerHTML);
  };

  if (loadStatus === "loading") return <p role="status" className="text-text-muted text-sm">正在加载详细介绍…</p>;
  if (loadStatus === "error") return (
    <div className="glass rounded-2xl p-4 text-sm text-text-muted">
      <p role="alert">详细介绍加载失败</p>
      <button type="button" className="mt-2 text-accent hover:underline" onClick={() => void load()}>
        重试加载详细介绍
      </button>
    </div>
  );

  return (
    <div className="glass space-y-4 rounded-[28px] p-5 md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p className="text-sm text-text-muted">共 {sections.length} 个子栏目，前台默认折叠，点击展开</p>
        <div className="flex gap-2">
          <button onClick={addSection} disabled={busy} className="glass-chip rounded-full px-4 py-2 text-xs text-accent transition-colors hover:text-accent-strong disabled:opacity-50">+ 添加子栏目</button>
          <button onClick={saveAll} disabled={busy || dirtyIds.size === 0} className="rounded-full bg-accent px-5 py-2 text-xs font-medium text-on-accent transition-colors hover:bg-accent-strong disabled:pointer-events-none disabled:opacity-50">{saving ? "保存中..." : "保存全部"}</button>
        </div>
      </div>
      {sections.map((s, i) => (
        <div key={s.id} className={`glass space-y-3 rounded-[24px] p-4 md:p-5 ${saveErrors[s.id] ? "outline-2 outline-solid outline-red-400/60" : ""}`}>
          <div className="flex items-center gap-2">
            <button onClick={() => moveSection(s.id, "up")} disabled={busy || i === 0} className="glass-chip h-8 w-8 shrink-0 rounded-full text-xs text-text-muted transition-colors hover:text-text disabled:opacity-30">↑</button>
            <button onClick={() => moveSection(s.id, "down")} disabled={busy || i === sections.length - 1} className="glass-chip h-8 w-8 shrink-0 rounded-full text-xs text-text-muted transition-colors hover:text-text disabled:opacity-30">↓</button>
            <input
              value={s.title}
              readOnly={saving}
              onChange={(e) => updateSection(s.id, "title", e.target.value)}
              aria-label="栏目标题"
              className="glass-chip min-w-0 flex-1 rounded-xl px-3 py-2 text-sm text-text transition-colors focus:border-accent/50 focus:outline-none"
              placeholder="栏目标题"
            />
            <button onClick={() => setPendingDelete(s)} disabled={busy} className="shrink-0 rounded-full border border-red-400/30 px-3 py-1.5 text-xs text-red-300/80 transition-colors hover:border-red-400/50 hover:text-red-300 disabled:opacity-50">删除</button>
          </div>
          {saveErrors[s.id] && (
            <p className="text-xs text-red-400" role="alert">{saveErrors[s.id]}</p>
          )}
          <div className="flex items-start gap-2">
            <div
              ref={(el) => {
                if (el) contentRefs.current[s.id] = el;
                else delete contentRefs.current[s.id];
              }}
              contentEditable={!saving}
              suppressContentEditableWarning
              role="textbox"
              aria-multiline="true"
              aria-label={`${s.title || "栏目"} 内容`}
              onInput={(e) => updateSection(s.id, "content", e.currentTarget.innerHTML)}
              onKeyDown={(event) => {
                if (!saving && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
                  event.preventDefault();
                  formatBold(s.id);
                }
              }}
              className="glass-chip w-full min-h-[6rem] rounded-2xl px-4 py-3 text-sm text-text transition-colors focus:border-accent/50 focus:outline-none whitespace-pre-wrap"
            />
            <button
              type="button"
              title="加粗"
              aria-label="加粗选中文字"
              disabled={saving}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => formatBold(s.id)}
              className="glass-chip h-8 w-8 shrink-0 rounded-full text-xs font-bold text-text-muted transition-colors hover:text-accent"
            >
              B
            </button>
          </div>
        </div>
      ))}
      {sections.length === 0 && (
        <p className="text-text-muted text-sm text-center py-8">暂无子栏目，点击上方按钮添加</p>
      )}
      <ConfirmDialog
        open={!!pendingDelete}
        title="删除栏目"
        body={pendingDelete ? `将删除"${pendingDelete.title}"这一段详细介绍。` : ""}
        confirmText={pendingAction === "delete" ? "删除中…" : "删除"}
        busy={pendingAction === "delete"}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => pendingDelete && deleteSection(pendingDelete)}
      />
    </div>
  );
}
