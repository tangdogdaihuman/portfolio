"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { cleanupUploadedFiles, type UploadedFile } from "@/lib/upload-client";
import { UPLOAD_LIMIT_HINT } from "@/lib/upload-policy";
import {
  appendUploadedFiles,
  createEmptyWorkFormState,
  getIndexAfterRemoval,
  getMovedIndex,
  mergeSoftwareValues,
  moveUploadedFile,
  patchWorkFormState,
  removeUploadedFile,
  type WorkFormState,
} from "@/components/admin/work-form-state";
import {
  SoftwarePicker,
  SortableThumbGrid,
  UploadFailureList,
  UploadProgressBar,
  useMultiFileUpload,
} from "@/components/admin/work-form-shared";

export default function AddWorkForm({
  formState,
  setFormState,
  onDone,
  showMsg,
  onBusyChange,
}: {
  formState: WorkFormState;
  setFormState: Dispatch<SetStateAction<WorkFormState>>;
  onDone: () => void;
  showMsg: (text: string, ok: boolean) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [previewIndex, setPreviewIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const requestIdRef = useRef<string | null>(null);

  const {
    title,
    description,
    tags,
    software,
    softwareCustom,
    workDate,
    sizeWeight,
    uploadedFiles,
    coverIndex,
  } = formState;

  const updateForm = (patch: Partial<WorkFormState>) => {
    setFormState((current) => patchWorkFormState(current, patch));
  };

  const handleUploaded = useCallback((files: UploadedFile[]) => {
    setFormState((current) => appendUploadedFiles(current, files));
  }, [setFormState]);

  const {
    uploading,
    totalCount,
    doneCount,
    totalBytes,
    doneBytes,
    failures,
    startUpload,
    retryFailure,
    dismissFailure,
  } = useMultiFileUpload({ onUploaded: handleUploaded });

  useEffect(() => {
    onBusyChange(uploading || submitting);
  }, [onBusyChange, submitting, uploading]);

  const handleUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    const fileArray = Array.from(files);
    event.target.value = "";
    startUpload(fileArray);
  };

  const clearForm = () => {
    if (uploading) {
      showMsg("请等待上传完成后再清空", false);
      return;
    }
    if (uploadedFiles.length > 0) {
      void cleanupUploadedFiles(uploadedFiles);
    }
    setFormState(createEmptyWorkFormState());
    requestIdRef.current = null;
    setPreviewIndex(0);
  };

  const createWork = async () => {
    if (submitting || uploading) return;
    const cleanTitle = title.trim();
    const cleanDescription = description.trim();
    if (!cleanTitle || !cleanDescription || uploadedFiles.length === 0) {
      showMsg("请填写标题、简介，并上传至少一张图片", false);
      return;
    }

    setSubmitting(true);
    const cover = uploadedFiles[coverIndex] || uploadedFiles[0];

    try {
      requestIdRef.current ??= crypto.randomUUID();
      const res = await fetch("/api/works", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId: requestIdRef.current,
          title: cleanTitle,
          description: cleanDescription,
          tags: tags.split(",").map((item) => item.trim()).filter(Boolean),
          software: mergeSoftwareValues(software, softwareCustom),
          imageUrl: cover.imageUrl,
          thumbUrl: cover.thumbUrl,
          pinned: false,
          sortOrder: 0,
          workDate,
          imageSize: cover.size,
          sizeWeight,
          images: uploadedFiles.map((file, index) => ({
            imageUrl: file.imageUrl,
            thumbUrl: file.thumbUrl,
            mediaType: file.mediaType,
            imageSize: file.size,
            sortOrder: index,
          })),
        }),
      });

      if (!res.ok) {
        showMsg(`创建失败（${res.status}），已保留上传文件，可直接重试`, false);
        return;
      }

      showMsg("作品已发布", true);
      setFormState(createEmptyWorkFormState());
      requestIdRef.current = null;
      onDone();
    } catch {
      showMsg("发布失败，请检查网络后重试", false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <fieldset disabled={submitting} aria-busy={submitting} className="glass min-w-0 space-y-5 rounded-[28px] p-5 md:p-7">
      <div>
        <label id="add-work-files-label" htmlFor="add-work-files" className="block text-sm text-text-muted mb-1">
          图片（可多选，{UPLOAD_LIMIT_HINT}）
        </label>
        <input
          id="add-work-files"
          aria-labelledby="add-work-files-label"
          type="file"
          accept="image/*,video/*"
          disabled={uploading}
          multiple
          onChange={handleUpload}
          className="peer sr-only"
        />
        {uploading ? (
          <UploadProgressBar label="上传中" doneCount={doneCount} totalCount={totalCount} doneBytes={doneBytes} totalBytes={totalBytes} />
        ) : (
          <label htmlFor="add-work-files" className="block cursor-pointer rounded-[24px] border-2 border-dashed border-border/70 px-6 py-10 text-center text-sm text-text-muted transition-colors hover:border-accent/50 hover:text-text peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent">
            点击选择图片（可多选）
          </label>
        )}
        <UploadFailureList failures={failures} onRetry={retryFailure} onDismiss={dismissFailure} retryDisabled={uploading} />
        <div className="mt-4">
          <label htmlFor="add-work-size-weight" className="block text-sm text-text-muted mb-1">
            展示权重 {sizeWeight.toFixed(1)}（0.5=紧凑 1.0=默认 2.0=大）
          </label>
          <input
            id="add-work-size-weight"
            type="range"
            min="0.5"
            max="2.0"
            step="0.1"
            value={sizeWeight}
            onChange={(event) => updateForm({ sizeWeight: parseFloat(event.target.value) })}
            className="w-full accent-accent"
          />
        </div>
        {uploadedFiles.length > 0 && !uploading && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-text-muted">拖拽排序 · 单击缩略图预览原图 · 按钮设封面</p>
            <SortableThumbGrid
              files={uploadedFiles.map((file) => ({
                key: file.imageUrl,
                imageUrl: file.imageUrl,
                thumbUrl: file.thumbUrl,
                mediaType: file.mediaType,
              }))}
              coverIndex={coverIndex}
              previewIndex={previewIndex}
              disabled={submitting}
              onPreview={setPreviewIndex}
              onCover={(index) => updateForm({ coverIndex: index })}
              onRemove={(index) => {
                void cleanupUploadedFiles([uploadedFiles[index]]);
                setFormState((current) => removeUploadedFile(current, index));
                setPreviewIndex((current) => getIndexAfterRemoval(current, index));
              }}
              onMove={(fromIndex, toIndex) => {
                setFormState((current) => moveUploadedFile(current, fromIndex, toIndex));
                setPreviewIndex((current) => getMovedIndex(current, fromIndex, toIndex));
              }}
            />
          </div>
        )}
      </div>

      <div>
        <label htmlFor="add-work-title" className="block text-sm text-text-muted mb-1">标题</label>
        <input
          id="add-work-title"
          value={title}
          onChange={(event) => updateForm({ title: event.target.value })}
          className="glass-chip w-full rounded-2xl px-4 py-3 text-sm text-text transition-colors placeholder:text-text-muted/50 focus:border-accent/50 focus:outline-none"
          placeholder="作品名称"
        />
      </div>

      <div>
        <label htmlFor="add-work-description" className="block text-sm text-text-muted mb-1">简介</label>
        <textarea
          id="add-work-description"
          value={description}
          onChange={(event) => updateForm({ description: event.target.value })}
          rows={4}
          className="glass-chip w-full rounded-2xl px-4 py-3 text-sm text-text transition-colors placeholder:text-text-muted/50 focus:border-accent/50 focus:outline-none resize-y"
          placeholder="作品描述"
        />
      </div>

      <div>
        <label htmlFor="add-work-tags" className="block text-sm text-text-muted mb-1">
          标签（逗号分隔，如：角色,场景,3D）
        </label>
        <input
          id="add-work-tags"
          value={tags}
          onChange={(event) => updateForm({ tags: event.target.value })}
          className="glass-chip w-full rounded-2xl px-4 py-3 text-sm text-text transition-colors placeholder:text-text-muted/50 focus:border-accent/50 focus:outline-none"
          placeholder="标签"
        />
      </div>

      <div>
        <span className="block text-sm text-text-muted mb-2">使用软件（可多选）</span>
        <SoftwarePicker
          software={software}
          softwareCustom={softwareCustom}
          customInputId="add-work-software-custom"
          onChange={(patch) => updateForm(patch)}
        />
      </div>

      <div>
        <label htmlFor="add-work-date" className="block text-sm text-text-muted mb-1">
          时间（如：2024 年 3 月 / 2025 暑期）
        </label>
        <input
          id="add-work-date"
          value={workDate}
          onChange={(event) => updateForm({ workDate: event.target.value })}
          className="glass-chip w-full rounded-2xl px-4 py-3 text-sm text-text transition-colors placeholder:text-text-muted/50 focus:border-accent/50 focus:outline-none"
          placeholder="时间"
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={createWork}
          disabled={submitting || uploading || uploadedFiles.length === 0}
          className="min-h-11 rounded-full bg-accent px-8 py-2.5 text-sm font-medium text-on-accent shadow-[0_14px_36px_-10px_color-mix(in_srgb,var(--color-accent)_55%,transparent)] transition-[transform,box-shadow] duration-300 hover:scale-[1.02] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
        >
          {submitting ? "提交中..." : uploadedFiles.length > 1 ? `发布作品（${uploadedFiles.length} 张图）` : "发布作品"}
        </button>
        {uploadedFiles.length > 0 && (
          <>
            <button
              type="button"
              onClick={clearForm}
              disabled={uploading || submitting}
              className="glass-chip rounded-full px-6 py-2.5 text-sm text-text-muted transition-colors hover:text-text disabled:pointer-events-none disabled:opacity-50"
            >
              清空表单
            </button>
            <span className="text-xs text-text-muted">{uploadedFiles.length} 张图片，单击缩略图可预览原图，封面用按钮单独设置</span>
          </>
        )}
      </div>
    </fieldset>
  );
}
