import type { Work, WorkImage } from "@/lib/types";
import { isVideoUrl } from "@/lib/upload-policy";

export const NOTE_TEMPLATES = {
  process: { name: "制作过程", first: "想解决什么问题？", second: "做了什么取舍？", labels: ["造型难点", "处理方法"] },
  research: { name: "技术实验", first: "想验证什么？", second: "怎么做的，结果如何？", labels: ["实验目的", "方法与观察"] },
  ai: { name: "AI 工作流", first: "AI 做了哪一步？", second: "你接手做了什么？", labels: ["AI 辅助", "个人制作"] },
  free: { name: "自由图文", first: "想让读者注意什么？", second: "补充说明", labels: ["", ""] },
} as const;

export interface WorkNote {
  id: string;
  kind: keyof typeof NOTE_TEMPLATES;
  title: string;
  first: string;
  second: string;
  publish: boolean;
  layout: "group" | "slider";
  placements: Array<{ mediaId: string; caption: string }>;
  parameters: Array<{ name: string; value: string; unit: string; condition: string }>;
}

export interface MediaInfo {
  id: string;
  caption: string;
  alt: string;
  posterId: string;
  duration: number;
  access: "gallery" | "note" | "private";
  featured: boolean;
}

export interface WorkAsset extends MediaInfo {
  imageUrl: string;
  thumbUrl: string;
  mediaType: "image" | "video";
  imageSize: number;
}

export interface WorkPresentation {
  subtitle: string;
  contribution: string;
  heroId: string;
  videoId: string;
  videoLabel: "动态演示" | "转台演示";
  notes: WorkNote[];
  media: MediaInfo[];
}

export interface WorkDraft extends Omit<WorkPresentation, "media"> {
  title: string;
  description: string;
  tags: string;
  software: string[];
  softwareCustom: string;
  workDate: string;
  sizeWeight: number;
  coverId: string;
  assets: WorkAsset[];
}

export interface DraftRecord {
  id: string;
  baseUpdatedAt: string | null;
  revision: string;
  updatedAt: string;
  synced: boolean;
  content: WorkDraft;
}

export type DraftSummary = Pick<DraftRecord, "id" | "baseUpdatedAt" | "updatedAt" | "synced"> & {
  title: string;
  privateCount: number;
};

export function blankDraft(): WorkDraft {
  return {
    title: "", description: "", subtitle: "", contribution: "", tags: "", software: [],
    softwareCustom: "", workDate: "", sizeWeight: 1, assets: [], coverId: "", heroId: "",
    videoId: "", videoLabel: "动态演示", notes: [],
  };
}

export function defaultMedia(id: string): MediaInfo {
  return { id, caption: "", alt: "", posterId: "", duration: 0, access: "gallery", featured: false };
}

export function noteHasContent(note: WorkNote) {
  return Boolean(note.first.trim() || note.second.trim() || note.placements.length ||
    note.parameters.some((p) => p.name.trim() && p.value.trim()));
}

export function workToDraft(work: Work, images: WorkImage[]): WorkDraft {
  const presentation = work.presentation;
  const byId = new Map(presentation?.media.map((item) => [item.id, item]));
  const assets = images.map((image) => {
    const id = image.id || `cover_${work.id}`;
    const mediaType = image.media_type === "video" || isVideoUrl(image.image_url) ? "video" : "image";
    return {
      ...(byId.get(id) ?? defaultMedia(id)),
      imageUrl: image.image_url,
      thumbUrl: image.thumb_url || image.image_url,
      mediaType,
      imageSize: image.id ? image.image_size || 0 : work.image_size || 0,
    } satisfies WorkAsset;
  });
  const cover = assets.find((item) => item.imageUrl === work.image_url && item.thumbUrl === work.thumb_url)
    ?? assets.find((item) => item.imageUrl === work.image_url)
    ?? assets.find((item) => item.thumbUrl === work.thumb_url)
    ?? assets[0];
  return {
    ...blankDraft(),
    title: work.title,
    description: work.description,
    subtitle: presentation?.subtitle ?? "",
    contribution: presentation?.contribution ?? "",
    tags: work.tags.join(", "),
    software: work.software,
    workDate: work.work_date || "",
    sizeWeight: work.size_weight ?? 1,
    coverId: cover?.id ?? "",
    heroId: presentation?.heroId ?? "",
    videoId: presentation?.videoId ?? "",
    videoLabel: presentation?.videoLabel ?? "动态演示",
    assets,
    notes: presentation?.notes ?? [],
  };
}

export function selectPublicContent(draft: WorkDraft): WorkDraft {
  const available = draft.assets.filter((asset) => asset.access !== "private");
  const notes = draft.notes.filter((note) => note.publish).map((note) => ({
    ...note,
    placements: note.placements.filter((p) => available.some((asset) => asset.id === p.mediaId)),
    parameters: note.parameters.filter((p) => p.name.trim() && p.value.trim()),
  })).filter(noteHasContent);
  const needed = new Set(notes.flatMap((note) => note.placements.map((p) => p.mediaId)));
  for (const asset of available) {
    if (asset.access === "gallery") needed.add(asset.id);
  }
  for (const asset of available) {
    if (needed.has(asset.id) && asset.mediaType === "video" && asset.posterId) needed.add(asset.posterId);
  }
  const assets = available.filter((asset) => needed.has(asset.id));
  return { ...draft, notes, assets };
}

export function getPresentation(content: WorkDraft): WorkPresentation {
  const { subtitle, contribution, heroId, videoLabel, notes, assets } = content;
  const videoId = gallerySelection(content).video?.id ?? "";
  return {
    subtitle, contribution, heroId, videoId, videoLabel, notes,
    media: assets.map(({ id, caption, alt, duration, posterId, featured, access }) =>
      ({ id, caption, alt, duration, posterId, featured, access })),
  };
}

export function gallerySelection(content: WorkDraft) {
  const gallery = content.assets.filter((asset) => asset.access === "gallery");
  const cover = gallery.find((asset) => asset.id === content.coverId) ?? gallery[0];
  const hero = gallery.find((asset) => asset.id === content.heroId)
    ?? (cover?.mediaType === "image" ? cover : gallery.find((asset) => asset.mediaType === "image") ?? cover);
  const video = gallery.find((asset) => asset.mediaType === "video" && asset.id === content.videoId)
    ?? gallery.find((asset) => asset.mediaType === "video");
  return { gallery, cover, hero, video };
}

export function posterFor(asset: WorkAsset, content: WorkDraft) {
  if (asset.mediaType === "image") return asset.thumbUrl || asset.imageUrl;
  const poster = content.assets.find((entry) => entry.id === asset.posterId && entry.mediaType === "image");
  if (poster) return poster.thumbUrl || poster.imageUrl;
  if (asset.thumbUrl && asset.thumbUrl !== asset.imageUrl && !isVideoUrl(asset.thumbUrl)) return asset.thumbUrl;
  return content.assets.find((entry) => entry.mediaType === "image" && entry.access === "gallery")?.thumbUrl ?? "/og-default.jpg";
}

export function publishIssue(draft: WorkDraft): string | null {
  if (!draft.title.trim() || !draft.description.trim()) return "请填写标题和简介";
  const { gallery } = gallerySelection(draft);
  if (!gallery.length) return "请至少选择一项放入公开画廊的图片或视频";
  if (!gallery.some((item) => item.id === draft.coverId)) return "请从公开画廊中选择首页封面";
  if (draft.heroId && !gallery.some((item) => item.id === draft.heroId && item.mediaType === "image")) return "请重新选择详情首图";
  if (draft.videoId && !gallery.some((item) => item.id === draft.videoId && item.mediaType === "video")) return "请重新选择主演示";
  const visible = new Map(draft.assets.filter((item) => item.access !== "private").map((item) => [item.id, item]));
  for (const note of draft.notes) {
    if (!note.publish || !noteHasContent(note)) continue;
    if (note.placements.some((p) => !visible.has(p.mediaId))) return "公开笔记引用了私有或已移除的素材，请重新选择";
    if (note.layout === "slider" && (note.placements.length !== 2 ||
      note.placements.some((p) => visible.get(p.mediaId)?.mediaType !== "image"))) return "滑块对比需要两张对齐的图片";
  }
  for (const item of selectPublicContent(draft).assets) {
    if (item.posterId && (item.mediaType !== "video" || visible.get(item.posterId)?.mediaType !== "image")) return "请重新选择可公开的视频海报";
  }
  return null;
}

export function commaList(input: string) {
  return [...new Set(input.split(/[,，]/).map((item) => item.trim()).filter(Boolean))];
}
