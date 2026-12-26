"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { Work, WorkImage } from "@/lib/types";
import { groupProjects } from "@/lib/portfolio-browse";
import { selectPublicContent, workToDraft, type WorkAsset } from "@/lib/work-content";
import { UPLOAD_LIMIT_HINT } from "@/lib/upload-policy";
import type { UploadedFile } from "@/lib/upload-client";
import WorkShowcase, { type PreviewFocus } from "@/components/work-showcase";
import ConfirmDialog from "@/components/admin/confirm-dialog";
import { appendUploadedFiles, type UpdateDraft } from "@/components/admin/work-form-state";
import {
  MediaThumb, SoftwarePicker, SortableThumbGrid, UploadFailureList, UploadProgressBar, useMultiFileUpload,
} from "@/components/admin/work-form-shared";
import WorkNotesEditor from "@/components/admin/work-notes-editor";
import { useWorkDraft, type EditorSession } from "@/components/admin/use-work-draft";
import "./work-editor.css";

export interface EditorCallbacks {
  works: Work[];
  startPreview?: boolean;
  onDone: () => void;
  onCancel: () => void;
  onBusyChange: (busy: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
  showMsg: (text: string, ok: boolean) => void;
}

function ReuseMedia({ works, update, present }: { works: Work[]; update: UpdateDraft; present: WorkAsset[] }) {
  const [source, setSource] = useState("");
  const [images, setImages] = useState<WorkAsset[]>([]);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const work = works.find((item) => item.id === source);

  useEffect(() => () => request.current?.abort(), []);

  async function load(id: string) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSource(id);
    setFailed(false);
    setImages([]);
    const next = works.find((item) => item.id === id);
    if (!next) { setLoading(false); return; }
    setLoading(true);
    try {
      const response = await fetch(`/api/works/${id}/images`, { signal: controller.signal, cache: "no-store" });
      if (!response.ok) throw new Error();
      const items: WorkImage[] = await response.json();
      if (!controller.signal.aborted) setImages(workToDraft(next, items).assets);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  if (!works.length) return null;
  return (
    <details className="studio-reuse">
      <summary>从其他已发布作品选取</summary>
      <select aria-label="复用素材的来源作品" value={source} onChange={(e) => void load(e.target.value)}>
        <option value="">选择作品</option>
        {works.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
      {loading && <p role="status">加载中…</p>}
      {failed && <button type="button" onClick={() => void load(source)}>重试加载素材</button>}
      {work && images.length > 0 && (
        <div className="studio-picks">
          {images.map((item, i) => {
            const used = present.some((asset) => asset.imageUrl === item.imageUrl);
            return (
              <button type="button" key={item.id} disabled={used} className="studio-tile"
                aria-label={`复用第 ${i + 1} 项素材`} onClick={() => {
                  const asset = { ...item, id: crypto.randomUUID(), access: "gallery" as const, posterId: "" };
                  update((draft) => ({ ...draft, assets: [...draft.assets, asset], coverId: draft.coverId || asset.id }));
                }}>
                <MediaThumb asset={item} draft={{ ...workToDraft(work, []), assets: images }} />
                {used && <span className="studio-mark">已添加</span>}
              </button>
            );
          })}
        </div>
      )}
    </details>
  );
}

export default function WorkEditor({ session, onDone, onCancel, onBusyChange, onDirtyChange, works, startPreview,
  showMsg, reload, reloadFailed }: EditorCallbacks & {
    session: EditorSession;
    reload?: () => void;
    reloadFailed?: boolean;
  }) {
  const [composing, setComposing] = useState(false);
  const { content, update, dirty, busy, saved, conflict, error, status, published, run } =
    useWorkDraft(session, onDone, showMsg, composing);
  const [selected, setSelected] = useState("");
  const [preview, setPreview] = useState(Boolean(startPreview));
  const [phone, setPhone] = useState(() => typeof window !== "undefined" && window.innerWidth <= 740);
  const [focus, setFocus] = useState<PreviewFocus>();
  const [discard, setDiscard] = useState(false);
  const editPane = useRef<HTMLFieldSetElement>(null);
  const previewPane = useRef<HTMLDivElement>(null);
  const lastField = useRef<HTMLElement | null>(null);
  const lastScroll = useRef(0);
  const prefix = published ? "edit" : "add";
  const handleUploaded = useCallback((files: UploadedFile[]) => {
    update((current) => appendUploadedFiles(current, files));
  }, [update]);
  const upload = useMultiFileUpload({ onUploaded: handleUploaded });
  const { uploading, doneBytes, totalBytes, totalCount, doneCount, failures, startUpload, retryFailure, dismissFailure } = upload;
  const locked = Boolean(busy && busy !== "save");
  const working = Boolean(uploading || busy);
  const projects = useMemo(() => groupProjects(works), [works]);
  const deferred = useDeferredValue(content);
  const visible = useMemo(() => selectPublicContent(deferred), [deferred]);
  const hidden = content.notes.filter((note) => !note.publish).length;
  const privateAssets = content.assets.filter((asset) => asset.access === "private").length;

  useEffect(() => {
    onBusyChange(working);
    onDirtyChange(dirty);
    if (!dirty && !working) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, onDirtyChange, onBusyChange, working]);

  useEffect(() => {
    if (published || !saved.revision) return;
    window.history.replaceState(window.history.state, "", `/admin?tab=add&draft=${session.id}`);
  }, [published, saved.revision, session.id]);

  function switchView(next: boolean) {
    if (next) {
      lastScroll.current = editPane.current?.scrollTop ?? 0;
      if (window.innerWidth <= 740) setPhone(true);
      setFocus({ mediaId: "" });
      if (previewPane.current) previewPane.current.scrollTop = 0;
    }
    setPreview(next);
    requestAnimationFrame(() => {
      if (next) previewPane.current?.focus({ preventScroll: true });
      else {
        if (editPane.current) editPane.current.scrollTop = lastScroll.current;
        lastField.current?.focus({ preventScroll: true });
      }
    });
  }

  function select(id: string) {
    setSelected(id);
    setFocus({ mediaId: id });
    if (previewPane.current) previewPane.current.scrollTop = 0;
  }

  const uploadFiles = (files: FileList | null) => {
    if (!files?.length || uploading || locked) return;
    startUpload(Array.from(files));
  };
  return (
    <div className="studio" data-full={preview} data-phone={phone}>
      <div className="studio-toolbar">
        <button type="button" className="studio-back" disabled={working} onClick={onCancel}>← 作品列表</button>
        <span role="status" className="studio-status">{status}</span>
        <div className="studio-controls">
          <button type="button" onClick={() => switchView(!preview)}>{preview ? "返回编辑" : "整页预览"}</button>
          <button type="button" disabled={working || conflict || (!dirty && (Boolean(saved.revision) || published))} onClick={() => void run("save")}>保存草稿</button>
          <button type="button" className="studio-primary" onClick={() => void run("publish")}
            disabled={working || conflict || failures.length > 0 || (!dirty && saved.synced)}>
            {busy === "publish" ? "发布中…" : published ? "发布更新" : "发布作品"}
          </button>
        </div>
      </div>
      {(conflict || error) && (
        <div role="alert" className="studio-warning">
          {conflict ? (
            <>
              <span>{reloadFailed ? "加载最新作品失败，草稿仍保留在此页。" : session.conflict
                ? "公开版已更新，当前草稿仍基于旧版。请另存或放弃这份旧草稿。" : "检测到他人已修改该作品，当前编辑内容已过期。"}</span>
              <button type="button" disabled={working} onClick={() => void run("copy")}>另存为新草稿</button>
              {session.conflict ? (
                <button type="button" disabled={working} onClick={() => setDiscard(true)}>放弃旧草稿</button>
              ) : reload && <button type="button" disabled={working} onClick={reload}>放弃本地修改并重新加载</button>}
            </>
          ) : (
            <>
              <span>{error}</span>
              {dirty && <button type="button" disabled={working} onClick={() => void run("save")}>重试保存</button>}
              {error.includes("登录") && <Link href="/admin/login" target="_blank">重新登录</Link>}
              <button type="button" onClick={() => setPreview(false)}>继续编辑</button>
            </>
          )}
        </div>
      )}
      <div className="studio-columns">
        <fieldset ref={editPane} className="studio-write" data-lenis-prevent disabled={locked} aria-busy={locked}
          onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
          onBlurCapture={() => setComposing(false)}
          onFocusCapture={(e) => { if (e.target.matches("input, textarea, select")) lastField.current = e.target; }}>
          <section className="studio-block">
            <h3>{published ? "编辑作品" : "新增作品"}</h3>
            <label htmlFor={`${prefix}-work-title`}>标题
              <input id={`${prefix}-work-title`} value={content.title} maxLength={200} placeholder="作品名称"
                onChange={(e) => update({ title: e.target.value })} />
            </label>
            <label>英文副标题<input value={content.subtitle} maxLength={200} placeholder="选填"
              onChange={(e) => update({ subtitle: e.target.value })} /></label>
            <label htmlFor={`${prefix}-work-description`}>简介
              <textarea id={`${prefix}-work-description`} aria-label="简介" value={content.description} rows={2} maxLength={20000}
                placeholder="用一句话说清这件作品的看点" onChange={(e) => update({ description: e.target.value })} />
            </label>
            <label>本人负责<input maxLength={300} placeholder="例如服装建模、材质制作" value={content.contribution}
              onChange={(e) => update({ contribution: e.target.value })} /></label>
            <div className="studio-pair">
              <label>标签<input id={`${prefix}-work-tags`} value={content.tags} placeholder="用逗号分隔" maxLength={2000}
                onChange={(e) => update({ tags: e.target.value })} /></label>
              <label>时间<input id={`${prefix}-work-date`} value={content.workDate} placeholder="创作时间" maxLength={40}
                onChange={(e) => update({ workDate: e.target.value })} /></label>
            </div>
          </section>
          <section className="studio-block">
            <h3>作品素材 <small>已选 {content.assets.length} 项素材</small></h3>
            <input id={`${prefix}-work-files`} type="file" multiple accept="image/*,video/*" className="studio-files sr-only"
              aria-label="上传图片或视频" disabled={uploading} onChange={(e) => {
                uploadFiles(e.target.files);
                e.target.value = "";
              }} />
            <label htmlFor={`${prefix}-work-files`} className="studio-drop"
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); uploadFiles(e.dataTransfer.files); }}>
              ＋ 上传图片或视频
              <small>支持拖入或多选 · {UPLOAD_LIMIT_HINT}</small>
            </label>
            {uploading && <UploadProgressBar label="正在上传" {...{ doneCount, totalCount, doneBytes, totalBytes }} />}
            <UploadFailureList failures={failures} onRetry={retryFailure} onDismiss={dismissFailure} retryDisabled={uploading} />
            <ReuseMedia works={works.filter((item) => item.id !== session.id)} update={update} present={content.assets} />
            {content.assets.length > 0 && (
              <p className="studio-hint">拖动或用箭头排序。★ 设置首页封面，详情首图和主演示可单独选。仅草稿素材不会随作品发布。</p>
            )}
            <SortableThumbGrid draft={content} update={update} selectedId={selected} select={select} />
          </section>
          <WorkNotesEditor draft={content} update={update} focus={(id) => setFocus({ noteId: id })} />
          <section className="studio-block">
            <h3>软件与展示</h3>
            <SoftwarePicker software={content.software} softwareCustom={content.softwareCustom}
              customInputId={`${prefix}-work-software-custom`} onChange={update} />
            <label>展示权重 {content.sizeWeight.toFixed(1)}
              <input id={`${prefix}-work-size-weight`} type="range" min="0.5" max="2" step="0.1" value={content.sizeWeight}
                onChange={(e) => update({ sizeWeight: Number(e.target.value) })} />
            </label>
          </section>
          <div className="studio-row studio-end">
            <button type="button" disabled={working} onClick={onCancel}>返回列表</button>
            {(dirty || saved.revision) && <button type="button" disabled={working} className="danger" onClick={() => setDiscard(true)}>放弃草稿</button>}
          </div>
        </fieldset>
        <section className="studio-preview" aria-label="访客整页预览">
          <div className="studio-preview-bar">
            <span>访客预览{hidden > 0 ? ` · 隐藏 ${hidden} 条私有笔记` : ""}{privateAssets > 0 ? ` · 隐藏 ${privateAssets} 项私有素材` : ""}</span>
            <div>
              <button type="button" aria-pressed={!phone} onClick={() => setPhone(false)}>电脑</button>
              <button type="button" aria-pressed={phone} onClick={() => setPhone(true)}>手机</button>
            </div>
          </div>
          <div data-lenis-prevent data-preview-scroll tabIndex={-1} ref={previewPane}>
            <div className="studio-preview-page">
              <WorkShowcase id={session.id} content={visible} projects={projects} preview focus={focus}
                onExitPreview={() => {
                  if (preview) switchView(false);
                  else (lastField.current ?? editPane.current?.querySelector("input"))?.focus();
                }} />
            </div>
          </div>
        </section>
      </div>
      <ConfirmDialog open={discard} title="放弃草稿" busy={working}
        body="本稿的未发布修改、私有笔记和仅草稿素材都会被移除。已发布的版本和其他作品保持不变。"
        confirmText="确认放弃" onCancel={() => setDiscard(false)} onConfirm={() => { setDiscard(false); void run("discard"); }} />
    </div>
  );
}
