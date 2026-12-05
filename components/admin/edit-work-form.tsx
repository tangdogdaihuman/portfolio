"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cleanupUploadedFiles, type UploadedFile } from "@/lib/upload-client";
import { UPLOAD_LIMIT_HINT } from "@/lib/upload-policy";
import type { Work, WorkImage } from "@/lib/types";
import {
  SOFTWARE_PRESETS,
  createEditWorkFormState,
  mergeSoftwareValues,
  moveEditableImage,
  nextTempImageId,
  patchEditWorkFormState,
  removeEditableImage,
  type EditableImage,
  type EditWorkFormState,
} from "@/components/admin/work-form-state";
import {
  SoftwarePicker,
  SortableThumbGrid,
  UploadFailureList,
  UploadProgressBar,
  useMultiFileUpload,
} from "@/components/admin/work-form-shared";

export default function EditWorkForm({
  workId,
  onDone,
  onCancel,
  showMsg,
  onBusyChange,
  onDirtyChange,
}: {
  workId: string;
  onDone: () => void;
  onCancel: () => void;
  showMsg: (text: string, ok: boolean) => void;
  onBusyChange: (busy: boolean) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [form, setForm] = useState<EditWorkFormState>(createEditWorkFormState);

  const updateForm = (patch: Partial<EditWorkFormState>) => {
    setForm((current) => patchEditWorkFormState(current, patch));
  };

  const updateDraft = (patch: Partial<EditWorkFormState>) => {
    onDirtyChange(true);
    updateForm(patch);
  };

  const {
    title,
    description,
    tags,
    software,
    softwareCustom,
    workDate,
    sizeWeight,
    allImages,
    coverIndex,
    previewIndex,
    loading,
    loadError,
    saving,
    saveStep,
    baseUpdatedAt,
    conflict,
  } = form;

  const handledRef = useRef(false);
  const imagesRef = useRef<EditableImage[]>([]);

  const cleanupNewImages = useCallback((images: EditableImage[]) => {
    const newFiles = images.filter((image) => image.source === "new");
    if (newFiles.length === 0) return;
    void cleanupUploadedFiles(newFiles.map((image) => ({ imageUrl: image.image_url, thumbUrl: image.thumb_url })));
  }, []);

  useEffect(() => {
    imagesRef.current = allImages;
  }, [allImages]);

  useEffect(() => {
    return () => {
      if (handledRef.current) return;
      cleanupNewImages(imagesRef.current);
    };
  }, [cleanupNewImages]);

  const loadRequestRef = useRef<AbortController | null>(null);
  const load = useCallback(async (discardedImages: EditableImage[] = []) => {
    loadRequestRef.current?.abort();
    const request = new AbortController();
    loadRequestRef.current = request;
    try {
      const options = { cache: "no-store", signal: request.signal } as const;
      const workRes = await fetch(`/api/works/${workId}`, options);
      if (!workRes.ok) throw new Error("Could not load work");
      const work = await workRes.json() as Work;
      const imagesRes = await fetch(`/api/works/${workId}/images`, options);
      if (!imagesRes.ok) throw new Error("Could not load work media");
      const images = await imagesRes.json() as WorkImage[];
      if (request.signal.aborted) return;

      const softwareValues = (work.software || []).map((item) => item.trim()).filter(Boolean);
      let coverIndex = images.findIndex((image) => image.image_url === work.image_url && image.thumb_url === work.thumb_url);
      if (coverIndex < 0) coverIndex = images.findIndex((image) => image.image_url === work.image_url);
      if (coverIndex < 0) coverIndex = images.findIndex((image) => image.thumb_url === work.thumb_url);
      const loadedImages: EditableImage[] = images.map((image) => ({
        id: image.id || nextTempImageId(),
        image_url: image.image_url,
        thumb_url: image.thumb_url,
        source: "existing",
        size: image.id ? image.image_size || 0 : work.image_size || 0,
        media_type: image.media_type,
      }));

      cleanupNewImages(discardedImages);
      imagesRef.current = loadedImages;
      onDirtyChange(false);
      setForm({
        ...createEditWorkFormState(),
        loading: false,
        title: work.title || "",
        description: work.description || "",
        tags: (work.tags || []).join(","),
        software: softwareValues.filter((item) => SOFTWARE_PRESETS.includes(item as (typeof SOFTWARE_PRESETS)[number])),
        softwareCustom: softwareValues.filter((item) => !SOFTWARE_PRESETS.includes(item as (typeof SOFTWARE_PRESETS)[number])).join(", "),
        workDate: work.work_date || "",
        sizeWeight: work.size_weight ?? 1,
        baseUpdatedAt: work.updated_at || "",
        allImages: loadedImages,
        coverIndex: Math.max(coverIndex, 0),
      });
    } catch {
      if (request.signal.aborted) return;
      setForm((current) => patchEditWorkFormState(current, { loading: false, loadError: true }));
    }
  }, [cleanupNewImages, onDirtyChange, workId]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void load();
    });
    return () => {
      active = false;
      loadRequestRef.current?.abort();
    };
  }, [load]);

  const handleUploaded = useCallback((files: UploadedFile[]) => {
    onDirtyChange(true);
    setForm((current) => patchEditWorkFormState(current, {
      allImages: [
        ...current.allImages,
        ...files.map((result) => ({
          id: nextTempImageId(),
          image_url: result.imageUrl,
          thumb_url: result.thumbUrl,
          source: "new" as const,
          size: result.size,
          media_type: result.mediaType,
        })),
      ],
    }));
  }, [onDirtyChange]);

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
    onBusyChange(uploading || saving);
  }, [onBusyChange, saving, uploading]);

  const uploadNewFiles = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files || files.length === 0) return;
    const fileArray = Array.from(files);
    event.target.value = "";
    startUpload(fileArray);
  };

  const removeImage = (index: number) => {
    const removed = allImages[index];
    if (removed?.source === "new") {
      cleanupUploadedFiles([{ imageUrl: removed.image_url, thumbUrl: removed.thumb_url }]).catch(() => {});
    }
    onDirtyChange(true);
    setForm((current) => removeEditableImage(current, index));
  };

  const handleCancel = () => {
    if (uploading || saving) {
      showMsg("请等待当前操作完成后再取消", false);
      return;
    }
    if (handledRef.current) return;
    handledRef.current = true;
    cleanupNewImages(allImages);
    onCancel();
  };

  const reloadAfterConflict = () => {
    updateForm({ loading: true, loadError: false });
    void load(allImages);
  };

  const handleSave = async () => {
    if (saving || loading || conflict) return;
    if (uploading) {
      showMsg("请等待上传完成后再保存", false);
      return;
    }
    const cleanTitle = title.trim();
    const cleanDescription = description.trim();
    if (!cleanTitle || !cleanDescription || allImages.length === 0) {
      showMsg("请保留标题、简介和至少一张图片", false);
      return;
    }

    updateForm({ saving: true, saveStep: "保存作品", conflict: false });

    const cover = allImages[coverIndex] || allImages[0];
    try {
      const saveRes = await fetch(`/api/works/${workId}/save`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: cleanTitle,
          description: cleanDescription,
          tags: tags.split(",").map((item) => item.trim()).filter(Boolean),
          software: mergeSoftwareValues(software, softwareCustom),
          workDate,
          imageUrl: cover.image_url,
          thumbUrl: cover.thumb_url,
          imageSize: cover.size,
          sizeWeight,
          ...(baseUpdatedAt ? { expectedUpdatedAt: baseUpdatedAt } : {}),
          images: allImages
            .filter((image) => image.image_url)
            .map((image, index) => ({
              imageUrl: image.image_url,
              thumbUrl: image.thumb_url,
              mediaType: image.media_type,
              imageSize: image.size,
              sortOrder: index,
            })),
        }),
      });

      if (!saveRes.ok) {
        if (saveRes.status === 409) {
          updateForm({ saving: false, saveStep: "", conflict: true });
        } else {
          showMsg("保存作品失败", false);
          updateForm({ saving: false, saveStep: "" });
        }
        return;
      }

      const saveBody = await saveRes.json().catch(() => null) as { updatedAt?: string } | null;
      handledRef.current = true;
      updateForm({
        saving: false,
        saveStep: "",
        ...(saveBody?.updatedAt ? { baseUpdatedAt: saveBody.updatedAt } : {}),
      });

      showMsg("已保存", true);
      onDone();
    } catch {
      showMsg("保存过程中出现网络错误，请重试", false);
      updateForm({ saving: false, saveStep: "" });
    }
  };

  if (loading) return <p role="status" className="text-text-muted text-sm">正在加载作品…</p>;

  if (loadError && !conflict) return (
    <div className="glass space-y-3 rounded-2xl p-4 text-sm text-text-muted">
      <p role="alert">加载作品失败，请重试</p>
      <div className="flex gap-4">
        <button type="button" onClick={handleCancel} className="hover:text-text">← 返回</button>
        <button type="button" onClick={reloadAfterConflict} className="text-accent hover:underline">重试加载作品</button>
      </div>
    </div>
  );

  return (
    <fieldset disabled={saving} aria-busy={saving} className="glass min-w-0 space-y-5 rounded-[28px] p-5 md:p-7">
      <div className="flex items-center gap-4 mb-2">
        <button onClick={handleCancel} className="text-sm text-text-muted hover:text-text">← 返回</button>
        <span className="text-sm text-text">编辑作品</span>
      </div>
      {conflict && (
        <div className="flex items-center gap-3 rounded-2xl border border-red-400/30 bg-red-400/10 px-4 py-3" role="alert">
          <span className="flex-1 text-sm text-text-muted">
            {loadError ? "加载最新作品失败，草稿仍保留在此页。" : "检测到他人已修改该作品，当前编辑内容已过期。"}
          </span>
          <button
            type="button"
            onClick={reloadAfterConflict}
            disabled={uploading}
            className="text-sm text-accent hover:underline"
          >
            放弃本地修改并重新加载
          </button>
        </div>
      )}
      <div>
        <label htmlFor="edit-work-title" className="block text-sm text-text-muted mb-1">标题</label>
        <input id="edit-work-title" value={title} onChange={(event) => updateDraft({ title: event.target.value })} className="glass-chip w-full rounded-2xl px-4 py-3 text-sm text-text transition-colors focus:border-accent/50 focus:outline-none" />
      </div>
      <div>
        <label htmlFor="edit-work-description" className="block text-sm text-text-muted mb-1">简介</label>
        <textarea id="edit-work-description" value={description} onChange={(event) => updateDraft({ description: event.target.value })} rows={4} className="glass-chip w-full rounded-2xl px-4 py-3 text-sm text-text transition-colors focus:border-accent/50 focus:outline-none resize-y" />
      </div>
      <div>
        <label htmlFor="edit-work-tags" className="block text-sm text-text-muted mb-1">标签</label>
        <input id="edit-work-tags" value={tags} onChange={(event) => updateDraft({ tags: event.target.value })} className="glass-chip w-full rounded-2xl px-4 py-3 text-sm text-text transition-colors focus:border-accent/50 focus:outline-none" />
      </div>
      <div>
        <span className="block text-sm text-text-muted mb-2">使用软件（可多选）</span>
        <SoftwarePicker
          software={software}
          softwareCustom={softwareCustom}
          customInputId="edit-work-software-custom"
          onChange={(patch) => updateDraft(patch)}
        />
      </div>
      <div>
        <label htmlFor="edit-work-date" className="block text-sm text-text-muted mb-1">时间</label>
        <input id="edit-work-date" value={workDate} onChange={(event) => updateDraft({ workDate: event.target.value })} className="glass-chip w-full rounded-2xl px-4 py-3 text-sm text-text transition-colors focus:border-accent/50 focus:outline-none" />
      </div>
      <div>
        <label htmlFor="edit-work-size-weight" className="block text-sm text-text-muted mb-1">
          展示权重 {sizeWeight.toFixed(1)}（0.5=紧凑 1.0=默认 2.0=大）
        </label>
        <input
          id="edit-work-size-weight"
          type="range"
          min="0.5"
          max="2.0"
          step="0.1"
          value={sizeWeight}
          onChange={(event) => updateDraft({ sizeWeight: parseFloat(event.target.value) })}
          className="w-full accent-accent"
        />
      </div>
      <div>
        <span className="block text-sm text-text-muted mb-1">所有图片 · 拖拽排序 · 单击缩略图预览原图（{allImages.length} 张）</span>
        <SortableThumbGrid
          files={allImages.map((image) => ({
            key: image.id,
            imageUrl: image.image_url,
            thumbUrl: image.thumb_url,
            mediaType: image.media_type,
          }))}
          coverIndex={coverIndex}
          previewIndex={previewIndex}
          disabled={saving}
          onPreview={(index) => updateForm({ previewIndex: index })}
          onCover={(index) => updateDraft({ coverIndex: index })}
          onRemove={removeImage}
          onMove={(fromIndex, toIndex) => {
            onDirtyChange(true);
            setForm((current) => moveEditableImage(current, fromIndex, toIndex));
          }}
        />
      </div>
      <div>
        <label id="edit-work-files-label" htmlFor="edit-work-files" className="block text-sm text-text-muted mb-1">添加新图片（{UPLOAD_LIMIT_HINT}）</label>
        <input id="edit-work-files" aria-labelledby="edit-work-files-label" type="file" accept="image/*,video/*" disabled={uploading} multiple onChange={uploadNewFiles} className="peer sr-only" />
        {uploading ? (
          <UploadProgressBar label="上传中" doneCount={doneCount} totalCount={totalCount} doneBytes={doneBytes} totalBytes={totalBytes} />
        ) : (
          <label htmlFor="edit-work-files" className="block cursor-pointer rounded-[24px] border-2 border-dashed border-border/70 px-6 py-6 text-center text-sm text-text-muted transition-colors hover:border-accent/50 hover:text-text peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent">
            点击选择（可多选）
          </label>
        )}
        <UploadFailureList failures={failures} onRetry={retryFailure} onDismiss={dismissFailure} retryDisabled={uploading} />
      </div>
      <div className="flex gap-3">
        <button onClick={handleSave} disabled={saving || uploading || conflict} className="min-h-11 rounded-full bg-accent px-8 py-2.5 text-sm font-medium text-on-accent shadow-[0_14px_36px_-10px_color-mix(in_srgb,var(--color-accent)_55%,transparent)] transition-[transform,box-shadow] duration-300 hover:scale-[1.02] active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50">{saving ? saveStep || "保存中..." : uploading ? "上传中..." : "保存修改"}</button>
        <button onClick={handleCancel} className="glass-chip rounded-full px-6 py-2.5 text-sm text-text-muted transition-colors hover:text-text">取消</button>
      </div>
    </fieldset>
  );
}
