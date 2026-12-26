"use client";

import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  DOCUMENT_PDF_TYPE,
  DOCUMENT_UPLOAD_CACHE_CONTROL,
  DOCUMENTS,
  MAX_DOCUMENT_UPLOAD_BYTES,
  getDocumentDownloadUrl,
  type DocumentKind,
  type DocumentUploadStatus,
} from "@/lib/document-downloads";

type DocumentStatuses = Record<DocumentKind, DocumentUploadStatus | null>;
type UploadState = { onUploading: (busy: boolean) => void };
type PanelStatus = { type: "loading" } | { type: "error" } | { type: "ready"; documents: DocumentStatuses };
type UpdateFeedback = { type: "progress" | "error" | "success"; text: string };
type DocumentAction =
  | { action: "prepare"; kind: DocumentKind; size: number }
  | { action: "publish"; kind: DocumentKind; uploadId: string };

const MAX_SIZE_MIB = MAX_DOCUMENT_UPLOAD_BYTES / (1024 * 1024);
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function postDocumentAction<T>(action: DocumentAction, fallback: string): Promise<T> {
  const response = await fetch("/api/documents", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout?.(30000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(action),
  });
  if (response.ok) return response.json() as Promise<T>;
  if (response.status === 401) throw new Error("登录已过期，请在新标签页登录后返回这里重试。");

  const body = await response.json().catch(() => null) as { message?: string } | null;
  throw new Error(body?.message || fallback);
}

function DocumentCard({ kind, initial, onUploading }: UploadState & {
  kind: DocumentKind;
  initial: DocumentUploadStatus | null;
}) {
  const { filename, label } = DOCUMENTS[kind];
  const inputId = `admin-document-input-${kind}`;
  const titleId = `admin-document-title-${kind}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const updatingRef = useRef(false);
  const [current, setCurrent] = useState(initial);
  const [file, setFile] = useState<File | null>(null);
  const [feedback, setFeedback] = useState<UpdateFeedback | null>(null);
  const updating = feedback?.type === "progress";

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0] ?? null;
    if (!selected) {
      setFile(null);
      setFeedback(null);
      return;
    }

    let error = "";
    if (!/\.pdf$/i.test(selected.name) || (selected.type && selected.type !== DOCUMENT_PDF_TYPE)) {
      error = "请选择 PDF 文件。";
    } else if (selected.size === 0) {
      error = "请选择有内容的 PDF 文件。";
    } else if (selected.size > MAX_DOCUMENT_UPLOAD_BYTES) {
      error = `PDF 文件大小上限为 ${MAX_SIZE_MIB} MiB。`;
    }

    if (error) {
      event.currentTarget.value = "";
      setFile(null);
      setFeedback({ type: "error", text: error });
      return;
    }
    setFile(selected);
    setFeedback(null);
  }

  async function updateDocument() {
    if (!file || updatingRef.current) return;
    updatingRef.current = true;
    onUploading(true);

    let failureMessage = "准备上传失败，请重试。";
    setFeedback({ type: "progress", text: "正在准备上传…" });
    try {
      const { uploadUrl, uploadId } = await postDocumentAction<{ uploadUrl: string; uploadId: string }>(
        { action: "prepare", kind, size: file.size }, failureMessage
      );
      if (!uploadUrl || !uploadId) throw new Error(failureMessage);

      failureMessage = "上传失败，请检查网络后重试。";
      setFeedback({ type: "progress", text: "正在上传 PDF…" });
      const response = await fetch(uploadUrl, {
        method: "PUT",
        redirect: "error",
        signal: AbortSignal.timeout?.(10 * 60 * 1000),
        headers: { "Content-Type": DOCUMENT_PDF_TYPE, "Cache-Control": DOCUMENT_UPLOAD_CACHE_CONTROL },
        body: file,
      });
      if (!response.ok) throw new Error(failureMessage);

      failureMessage = "发布结果未确认，请核对当前的 PDF 文件。";
      setFeedback({ type: "progress", text: "正在发布 PDF…" });
      const published = await postDocumentAction<DocumentUploadStatus>({ action: "publish", kind, uploadId }, failureMessage);
      if (published?.size !== file.size || !Number.isFinite(Date.parse(published.updatedAt))) {
        throw new Error(failureMessage);
      }
      setCurrent(published);
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      setFeedback({ type: "success", text: `${label} PDF 已发布。` });
    } catch (error) {
      const text = error instanceof Error && error.name === "Error" ? error.message : failureMessage;
      setFeedback({ type: "error", text });
    } finally {
      updatingRef.current = false;
      onUploading(false);
    }
  }

  return (
    <section role="group" aria-labelledby={titleId} className="glass-strong flex min-w-0 flex-col gap-5 rounded-[28px] p-5 sm:p-6">
      <div>
        <h2 id={titleId} className="text-base font-medium text-text">{label} PDF</h2>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm leading-relaxed text-text-muted">
          <dt>当前来源</dt>
          <dd className="text-text">{current ? "后台已发布的 PDF" : "随网站部署的 PDF"}</dd>
          {current && (
            <>
              <dt>文件大小</dt>
              <dd className="text-text">{formatSize(current.size)}</dd>
              <dt>发布时间</dt>
              <dd className="text-text"><time dateTime={current.updatedAt}>{dateFormat.format(new Date(current.updatedAt))}</time></dd>
            </>
          )}
        </dl>
        <a
          href={getDocumentDownloadUrl(kind)}
          download={filename}
          data-hover
          className="mt-2 inline-flex min-h-10 items-center text-sm text-accent-strong underline underline-offset-4 hover:text-text"
        >
          下载当前{label} PDF
        </a>
      </div>

      <div className="mt-auto space-y-3">
        <div>
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept={`.pdf,${DOCUMENT_PDF_TYPE}`}
            disabled={updating}
            aria-describedby="admin-document-help"
            onChange={selectFile}
            className="peer sr-only"
          />
          <label
            htmlFor={inputId}
            data-hover
            className="glass-chip inline-flex min-h-11 cursor-pointer items-center rounded-full px-4 text-sm text-text transition-colors hover:border-accent/50 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-accent peer-disabled:cursor-default peer-disabled:opacity-50"
          >
            选择{label} PDF
          </label>
        </div>
        <p className="break-all text-sm text-text-muted">{file?.name ?? "未选择文件"}</p>
        <button
          type="button"
          onClick={() => void updateDocument()}
          disabled={!file || updating}
          data-hover
          className="min-h-11 w-full rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 sm:w-auto"
        >
          更新{label} PDF
        </button>
        {feedback && (
          <p
            role={feedback.type === "error" ? "alert" : "status"}
            className={`text-sm leading-relaxed ${feedback.type === "error" ? "text-text" : "text-accent-strong"}`}
          >
            {feedback.text}
          </p>
        )}
      </div>
    </section>
  );
}

export default function DocumentDownloadPanel({ onUploading }: UploadState) {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<PanelStatus>({ type: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/documents", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error();
        const documents = await response.json() as DocumentStatuses;
        if (!controller.signal.aborted) setStatus({ type: "ready", documents });
      } catch {
        if (!controller.signal.aborted) setStatus({ type: "error" });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  if (status.type === "loading") return <p role="status" className="text-sm text-text-muted">正在加载下载资料…</p>;
  if (status.type === "error") {
    return (
      <div className="glass rounded-2xl p-4 text-sm text-text-muted">
        <p role="alert">下载资料加载失败。</p>
        <button
          type="button"
          className="mt-2 min-h-11 text-accent hover:underline"
          onClick={() => {
            setStatus({ type: "loading" });
            setAttempt((current) => current + 1);
          }}
        >
          重试加载下载资料
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p id="admin-document-help" className="text-sm leading-relaxed text-text-muted">
        单份 PDF 最大 {MAX_SIZE_MIB} MiB。点击「更新」后会发布新文件，替换访客下载的版本。
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <DocumentCard kind="resume" initial={status.documents.resume} onUploading={onUploading} />
        <DocumentCard kind="portfolio" initial={status.documents.portfolio} onUploading={onUploading} />
      </div>
    </div>
  );
}
