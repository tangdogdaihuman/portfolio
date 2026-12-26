"use client";

import Image from "next/image";
import type { Work } from "@/lib/types";
import type { DraftSummary } from "@/lib/work-content";
import { isVideoUrl } from "@/lib/upload-policy";

export default function WorkList({
  works,
  drafts,
  onDraft,
  onDelete,
  onTogglePin,
  onEdit,
  onReorder,
  disabled = false,
}: {
  works: Work[];
  drafts: DraftSummary[];
  onDraft: (id: string, preview?: boolean) => void;
  onDelete: (work: Work) => void;
  onTogglePin: (work: Work) => void;
  onEdit: (id: string, preview?: boolean) => void;
  onReorder: (work: Work, direction: "up" | "down") => void;
  disabled?: boolean;
}) {
  const totalWeight = works.reduce((sum, work) => sum + (work.size_weight ?? 1), 0);
  const unpublished = drafts.filter((item) => !item.baseUpdatedAt);
  const action = "glass-chip min-h-10 rounded-full px-3.5 text-xs text-text-muted hover:text-text transition-colors disabled:opacity-50";

  return (
    <div className="space-y-3">
      {unpublished.map((draft) => (
        <div key={draft.id} className="glass flex flex-wrap items-center gap-2 rounded-[24px] p-4 md:p-5">
          <div className="min-w-0 basis-full sm:flex-1">
            <h3 className="font-display text-text truncate">{draft.title.trim() || "未命名作品"}</h3>
            <p className="mt-1 text-xs text-text-muted">
              <span className="text-accent">私有草稿</span> · {new Date(draft.updatedAt).toLocaleString("zh-CN")} 保存
            </p>
          </div>
          <button type="button" className={action} onClick={() => onDraft(draft.id, true)}>预览</button>
          <button type="button" className={action} onClick={() => onDraft(draft.id)}>继续编辑</button>
        </div>
      ))}
      {works.length === 0 && unpublished.length === 0 && (
        <p className="text-text-muted text-sm">暂无作品</p>
      )}
      {works.map((work, i) => {
        const draft = drafts.find((item) => item.id === work.id);
        const pending = draft && !draft.synced;
        const wgt = work.size_weight ?? 1;
        const wpct = totalWeight > 0 ? (wgt / totalWeight) * 100 : 0;
        const canMoveUp = i > 0 && works[i - 1].pinned === work.pinned;
        const canMoveDown = i < works.length - 1 && works[i + 1].pinned === work.pinned;

        return (
          <div
            key={work.id}
            className="glass rounded-[24px] p-4 md:p-5"
          >
            <div className="flex flex-wrap items-start gap-4 sm:flex-nowrap">
              {isVideoUrl(work.thumb_url) ? (
                <span className="glass-chip grid h-16 w-20 shrink-0 place-items-center rounded-xl text-sm">▶ 视频</span>
              ) : (
                <Image
                  src={work.thumb_url}
                  alt={work.title}
                  width={80}
                  height={64}
                  unoptimized
                  className="w-20 h-16 object-cover flex-shrink-0 rounded-xl"
                />
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-text truncate">{work.title}</h3>
                  {work.pinned && (
                    <span className="text-[10px] uppercase tracking-wider bg-accent text-on-accent px-2 py-0.5 rounded-full">
                      Top
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-text-muted">
                  已发布{pending && <span className="text-accent"> · 有未发布修改</span>}
                  {Boolean(draft?.privateCount) && " · 含私有内容"}
                </p>
                <div className="flex items-center gap-3 mt-1">
                  {work.work_date && (
                    <span className="text-xs text-accent">{work.work_date}</span>
                  )}
                  <p className="text-text-muted text-sm truncate">{work.description}</p>
                </div>
                {work.tags.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {work.tags.map((tag) => (
                      <span
                        key={tag}
                        className="max-w-full break-all text-[11px] text-text-muted border border-border/60 px-2.5 py-0.5 rounded-full"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                <div className="mt-2 flex items-center gap-2">
                  <div className="glass-chip h-1.5 flex-1 overflow-hidden rounded-full">
                    <div className="h-full rounded-full bg-accent/60" style={{ width: `${Math.max(wpct, 1)}%` }} />
                  </div>
                  <span className="text-[10px] text-text-muted">{wgt.toFixed(1)} / {wpct.toFixed(1)}%</span>
                </div>
              </div>
              <div className="flex basis-full flex-wrap gap-1.5 sm:shrink-0 sm:basis-auto sm:flex-col">
                <div className="glass-chip inline-flex overflow-hidden rounded-full">
                  <button
                    onClick={() => onReorder(work, "up")}
                    disabled={disabled || !canMoveUp}
                    title={i > 0 && !canMoveUp ? "置顶作品和普通作品分开排序" : undefined}
                    className="min-h-10 min-w-10 text-xs text-text-muted hover:text-accent disabled:opacity-30"
                    aria-label="上移排序"
                  >
                    ↑
                  </button>
                  <button
                    onClick={() => onReorder(work, "down")}
                    disabled={disabled || !canMoveDown}
                    title={i < works.length - 1 && !canMoveDown ? "置顶作品和普通作品分开排序" : undefined}
                    className="min-h-10 min-w-10 border-l border-border/60 text-xs text-text-muted hover:text-accent disabled:opacity-30"
                    aria-label="下移排序"
                  >
                    ↓
                  </button>
                </div>
                <button type="button" disabled={disabled} onClick={() => onTogglePin(work)} className="glass-chip min-h-10 rounded-full px-3.5 text-xs text-text-muted hover:text-text transition-colors disabled:opacity-50">{work.pinned ? "取消置顶" : "置顶"}</button>
                <div className="flex gap-1">
                  <button type="button" disabled={disabled} onClick={() => onEdit(work.id, true)} className={action}>预览</button>
                  <button type="button" disabled={disabled} onClick={() => onEdit(work.id)} className={action}>{pending ? "继续编辑" : "编辑"}</button>
                </div>
                <button type="button" disabled={disabled} onClick={() => onDelete(work)} className="min-h-10 rounded-full border border-red-400/30 px-3.5 text-xs text-red-300/80 hover:border-red-400/50 hover:text-red-300 transition-colors disabled:opacity-50">删除</button>
              </div>
            </div>
            <div className="mt-4 text-xs text-text-muted">
              展示权重分布
            </div>
          </div>
        );
      })}
    </div>
  );
}
