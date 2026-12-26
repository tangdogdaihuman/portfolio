"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { cleanupUploadedFiles, uploadImageToR2, type UploadedFile } from "@/lib/upload-client";
import { assetUsage, changeAsset, moveInArray, SOFTWARE_PRESETS, type UpdateDraft } from "@/components/admin/work-form-state";
import { gallerySelection, posterFor, type WorkAsset, type WorkDraft } from "@/lib/work-content";
import ConfirmDialog from "@/components/admin/confirm-dialog";

export interface UploadFailure {
  id: number;
  name: string;
  reason: string;
  file: File;
}

const UPLOAD_CONCURRENCY = 3;

export function useMultiFileUpload({ onUploaded }: { onUploaded: (files: UploadedFile[]) => void }) {
  const [uploading, setUploading] = useState(false);
  const [totalCount, setTotalCount] = useState(0);
  const [doneCount, setDoneCount] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [doneBytes, setDoneBytes] = useState(0);
  const [failures, setFailures] = useState<UploadFailure[]>([]);
  const runningBatchesRef = useRef(0);
  const failureIdRef = useRef(0);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const runBatch = useCallback(async (batch: File[]) => {
    if (batch.length === 0) return;
    if (runningBatchesRef.current === 0) {
      setTotalCount(0);
      setDoneCount(0);
      setTotalBytes(0);
      setDoneBytes(0);
    }
    runningBatchesRef.current += 1;
    setUploading(true);
    setTotalCount((count) => count + batch.length);
    setTotalBytes((bytes) => bytes + batch.reduce((sum, file) => sum + file.size, 0));

    const results: (UploadedFile | null)[] = new Array(batch.length).fill(null);
    let cursor = 0;
    const worker = async () => {
      while (cursor < batch.length) {
        const index = cursor;
        cursor += 1;
        const file = batch[index];
        try {
          results[index] = await uploadImageToR2(file, true);
        } catch (error) {
          const reason = error instanceof Error ? error.message : "上传失败";
          const failure = { id: ++failureIdRef.current, name: file.name, reason, file };
          setFailures((current) => [...current, failure]);
        } finally {
          setDoneCount((count) => count + 1);
          setDoneBytes((bytes) => bytes + file.size);
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(UPLOAD_CONCURRENCY, batch.length) }, () => worker()));
    } finally {
      runningBatchesRef.current -= 1;
      if (runningBatchesRef.current === 0) setUploading(false);
    }

    const succeeded = results.filter((file): file is UploadedFile => file !== null);
    if (succeeded.length === 0) return;
    if (mountedRef.current) onUploaded(succeeded);
    else void cleanupUploadedFiles(succeeded);
  }, [onUploaded]);

  const startUpload = useCallback((files: File[]) => {
    void runBatch(files);
  }, [runBatch]);

  const retryFailure = useCallback((id: number) => {
    if (runningBatchesRef.current > 0) return;
    const target = failures.find((failure) => failure.id === id);
    if (!target) return;
    setFailures((current) => current.filter((failure) => failure.id !== id));
    void runBatch([target.file]);
  }, [failures, runBatch]);

  const dismissFailure = useCallback((id: number) => {
    setFailures((current) => current.filter((failure) => failure.id !== id));
  }, []);

  return { uploading, totalCount, doneCount, totalBytes, doneBytes, failures, startUpload, retryFailure, dismissFailure };
}

export function UploadProgressBar({
  label,
  doneCount,
  totalCount,
  doneBytes,
  totalBytes,
}: {
  label: string;
  doneCount: number;
  totalCount: number;
  doneBytes: number;
  totalBytes: number;
}) {
  const percent = totalBytes > 0
    ? Math.min(100, (doneBytes / totalBytes) * 100)
    : totalCount > 0
      ? (doneCount / totalCount) * 100
      : 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs text-text-muted">
        <span>{label}</span>
        <span>{doneCount} / {totalCount}</span>
      </div>
      <div role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)} className="glass-chip h-2 overflow-hidden rounded-full">
        <div className="h-full rounded-full bg-accent transition-all duration-300 ease-out" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function UploadFailureList({
  failures,
  onRetry,
  onDismiss,
  retryDisabled,
}: {
  failures: UploadFailure[];
  onRetry: (id: number) => void;
  onDismiss: (id: number) => void;
  retryDisabled: boolean;
}) {
  if (failures.length === 0) return null;

  return (
    <ul className="mt-3 space-y-2 text-xs">
      {failures.map((failure) => (
        <li key={failure.id} className="flex items-center gap-3 rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-2.5">
          <span className="min-w-0 flex-1 break-words text-text-muted">{failure.name}：{failure.reason}</span>
          <button type="button" disabled={retryDisabled} onClick={() => onRetry(failure.id)} className="text-accent hover:underline disabled:opacity-50">
            重试
          </button>
          <button
            type="button"
            onClick={() => onDismiss(failure.id)}
            className="text-text-muted hover:text-text"
            aria-label={`移除 ${failure.name} 的失败记录`}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}

export function SoftwarePicker({
  software,
  softwareCustom,
  customInputId,
  onChange,
}: {
  software: string[];
  softwareCustom: string;
  customInputId: string;
  onChange: (patch: { software?: string[]; softwareCustom?: string }) => void;
}) {
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {SOFTWARE_PRESETS.map((name) => {
          const checked = software.includes(name);
          return (
            <button
              key={name}
              type="button"
              aria-pressed={checked}
              onClick={() => {
                onChange({ software: checked ? software.filter((item) => item !== name) : [...software, name] });
              }}
              className={`rounded-full border px-3.5 py-1.5 text-xs transition-colors ${
                checked
                  ? "border-accent/50 bg-accent/12 text-accent"
                  : "border-border/60 text-text-muted hover:text-text"
              }`}
            >
              {name}
            </button>
          );
        })}
      </div>
      <input
        id={customInputId}
        aria-label="自定义软件（逗号分隔）"
        value={softwareCustom}
        onChange={(event) => onChange({ softwareCustom: event.target.value })}
        className="glass-chip mt-2 w-full rounded-2xl px-4 py-3 text-sm text-text transition-colors placeholder:text-text-muted/50 focus:border-accent/50 focus:outline-none"
        placeholder="自定义软件（逗号分隔）"
      />
    </div>
  );
}

export function MediaThumb({ asset, draft }: { asset: WorkAsset; draft: WorkDraft }) {
  return (
    <>
      <Image src={posterFor(asset, draft)} alt="" fill unoptimized draggable={false} className="object-cover" />
      {asset.mediaType === "video" && <span className="studio-play">▶</span>}
    </>
  );
}

export function SortableThumbGrid({ draft, update, select, selectedId }: {
  draft: WorkDraft;
  update: UpdateDraft;
  select: (id: string) => void;
  selectedId: string;
}) {
  const [remove, setRemove] = useState<WorkAsset | null>(null);
  const dragId = useRef<string | null>(null);
  const { assets } = draft;
  const { hero, video } = gallerySelection(draft);
  const selected = assets.find((asset) => asset.id === selectedId) ?? assets[0];
  if (!selected) return null;
  const isVideo = selected.mediaType === "video";
  const inGallery = selected.access === "gallery";
  const usage = remove && assetUsage(draft, remove.id);
  const change = (patch: Partial<WorkAsset>) => update((current) => changeAsset(current, selected.id, patch));
  function move(from: number, to: number) {
    update((current) => ({ ...current, assets: moveInArray(current.assets, from, to) }));
  }

  return (
    <div className="studio-media">
      <div className="studio-tiles">
        {assets.map((asset, index) => (
          <div
            key={asset.id}
            draggable
            onDragStart={() => { dragId.current = asset.id; }}
            onDragEnd={() => { dragId.current = null; }}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const from = assets.findIndex((item) => item.id === dragId.current);
              dragId.current = null;
              if (from >= 0 && from !== index) move(from, index);
            }}
          >
            <button type="button" className="studio-tile" onClick={() => select(asset.id)}
              aria-label={`预览第 ${index + 1} 项媒体`} aria-pressed={selected.id === asset.id}>
              <MediaThumb asset={asset} draft={draft} />
              <span className="studio-mark">
                {[
                  asset.access === "private" && "私有", asset.access === "note" && "配图",
                  asset.id === draft.coverId && "封面", asset.id === hero?.id && asset.mediaType === "image" && "首图",
                  asset.id === video?.id && "演示",
                ].filter(Boolean).join(" · ") || index + 1}
              </span>
            </button>
            <div className="studio-tile-tools">
              <button type="button" disabled={!index} onClick={() => move(index, index - 1)} aria-label={`前移第 ${index + 1} 项媒体`}>←</button>
              <button type="button" disabled={asset.access !== "gallery"} onClick={() => update({ coverId: asset.id })}
                aria-label={`将第 ${index + 1} 项媒体设为封面`} title="首页封面" aria-pressed={draft.coverId === asset.id}>★</button>
              <button type="button" disabled={index === assets.length - 1} onClick={() => move(index, index + 1)} aria-label={`后移第 ${index + 1} 项媒体`}>→</button>
            </div>
          </div>
        ))}
      </div>
      <div className="studio-inspector">
        {isVideo ? (
          <video src={selected.imageUrl} preload="none" controls playsInline poster={posterFor(selected, draft)} aria-label="视频预览" />
        ) : (
          <Image src={selected.imageUrl} alt="原图预览" width={690} height={450} unoptimized />
        )}
        <div className="studio-row">
          <span>素材 {assets.indexOf(selected) + 1} / {assets.length}</span>
          <select aria-label="素材公开范围" value={selected.access}
            onChange={(e) => change({ access: e.target.value as WorkAsset["access"] })}>
            <option value="gallery">公开画廊</option>
            <option value="note">仅配图或海报</option>
            <option value="private">仅草稿</option>
          </select>
        </div>
        {selected.access !== "gallery" && (
          <p className="studio-hint">{selected.access === "note"
            ? "作为公开笔记的配图或视频海报时可见，平时不进画廊。"
            : "本稿发布时会排除这项素材。其他作品已经公开的副本或链接仍可访问。"}</p>
        )}
        {inGallery && (
          <div className="studio-options">
            <button type="button" aria-pressed={draft.coverId === selected.id}
              onClick={() => update({ coverId: selected.id })}>首页封面</button>
            {isVideo ? (
              <button type="button" aria-pressed={video?.id === selected.id}
                onClick={() => update({ videoId: selected.id })}>主演示</button>
            ) : (
              <button type="button" aria-pressed={hero?.id === selected.id}
                onClick={() => update({ heroId: selected.id })}>详情首图</button>
            )}
            <button type="button" aria-pressed={selected.featured} onClick={() => change({ featured: !selected.featured })}>重点展示</button>
          </div>
        )}
        {isVideo && (
          <>
            <label>视频海报
              <select value={selected.posterId} onChange={(e) => change({ posterId: e.target.value })}>
                <option value="">自动选择</option>
                {assets.map((item, i) => item.mediaType === "image" && item.access !== "private" && (
                  <option key={item.id} value={item.id}>{i + 1} · {item.caption || "图片"}</option>
                ))}
              </select>
            </label>
            <div className="studio-pair">
              {video?.id === selected.id && (
                <label>演示名称
                  <select value={draft.videoLabel} onChange={(e) => update({ videoLabel: e.target.value as WorkDraft["videoLabel"] })}>
                    <option>动态演示</option><option>转台演示</option>
                  </select>
                </label>
              )}
              <label>时长（秒）
                <input type="number" min="0" max="86400" step="any" value={selected.duration || ""} placeholder="选填"
                  onChange={(e) => change({ duration: Math.max(0, Math.min(86400, Number(e.target.value))) })} />
              </label>
            </div>
          </>
        )}
        <label>图注<input value={selected.caption} maxLength={300} placeholder="这张图值得留意什么？"
          onChange={(e) => change({ caption: e.target.value })} /></label>
        <label>替代文字<input value={selected.alt} maxLength={300} placeholder="为使用读屏工具的访客描述画面"
          onChange={(e) => change({ alt: e.target.value })} /></label>
        <button type="button" className="studio-text-action danger" onClick={() => setRemove(selected)}>从作品移除</button>
      </div>
      <ConfirmDialog open={Boolean(remove)} title="从作品移除素材"
        body={`${usage ? `这项素材还用于${usage}，移除后会一并解除这些引用。` : ""}已发布版本在再次发布前保持原样，其他作品不会受影响。`}
        confirmText="确认移除" onCancel={() => setRemove(null)} onConfirm={() => {
          if (remove) update((current) => changeAsset(current, remove.id, null));
          setRemove(null);
        }} />
    </div>
  );
}
