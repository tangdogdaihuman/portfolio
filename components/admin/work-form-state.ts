import { blankDraft, defaultMedia, workToDraft, type WorkAsset, type WorkDraft, type WorkNote } from "@/lib/work-content";
import type { Work, WorkImage } from "@/lib/types";
import { curateDetail } from "@/lib/portfolio-browse";
import type { UploadedFile } from "@/lib/upload-client";

export const SOFTWARE_PRESETS = [
  "Blender",
  "Maya",
  "3ds Max",
  "ZBrush",
  "Substance 3D Painter",
  "Substance 3D Designer",
  "Marmoset Toolbag",
  "Unreal Engine",
  "Unity",
  "Photoshop",
  "Marvelous Designer",
  "RizomUV",
] as const;


export function moveInArray<T>(arr: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= arr.length ||
    toIndex >= arr.length ||
    fromIndex === toIndex
  ) {
    return arr;
  }
  const updated = [...arr];
  const [moved] = updated.splice(fromIndex, 1);
  updated.splice(toIndex, 0, moved);
  return updated;
}


export type UpdateDraft = (next: Partial<WorkDraft> | ((current: WorkDraft) => WorkDraft)) => void;

export function fromWork(work: Work, images: WorkImage[]) {
  const content = curateDetail(work.id, workToDraft(work, images), !work.presentation);
  const presets = new Set<string>(SOFTWARE_PRESETS);
  return {
    ...content,
    software: content.software.filter((name) => presets.has(name)),
    softwareCustom: content.software.filter((name) => !presets.has(name)).join(", "),
  };
}

export function patchDraft(state: WorkDraft, patch: Parameters<UpdateDraft>[0]) {
  return typeof patch === "function" ? patch(state) : { ...state, ...patch };
}

export function appendUploadedFiles(state: WorkDraft, files: UploadedFile[]): WorkDraft {
  const added: WorkAsset[] = files.map((file) => ({
    ...defaultMedia(crypto.randomUUID()),
    imageUrl: file.imageUrl, thumbUrl: file.thumbUrl, imageSize: file.size, mediaType: file.mediaType,
    duration: file.duration ?? 0,
  }));
  const assets = [...state.assets, ...added];
  const cover = added.find((item) => item.mediaType === "image") ?? added[0];
  return { ...state, assets, coverId: state.coverId || cover?.id || "" };
}

export function assetUsage(state: WorkDraft, id: string) {
  const notes = state.notes.filter((note) => note.placements.some((item) => item.mediaId === id)).length;
  const videos = state.assets.filter((item) => item.posterId === id).length;
  return [notes ? `${notes} 条笔记` : "", videos ? `${videos} 个视频的海报` : ""].filter(Boolean).join("、");
}

export function changeAsset(state: WorkDraft, id: string, patch: Partial<WorkAsset> | null): WorkDraft {
  const assets = state.assets.flatMap((item) => {
    if (item.id === id) return patch ? [{ ...item, ...patch }] : [];
    return item.posterId === id && (!patch || patch.access === "private") ? [{ ...item, posterId: "" }] : [item];
  });
  const notes = patch ? state.notes : state.notes.map((note) => {
    const placements = note.placements.filter((p) => p.mediaId !== id);
    return placements.length === note.placements.length ? note : { ...note, placements, layout: "group" as const };
  });
  const gallery = assets.filter((item) => item.access === "gallery");
  const stillAvailable = (ref: string) => gallery.some((item) => item.id === ref);
  return {
    ...state, assets, notes,
    coverId: stillAvailable(state.coverId) ? state.coverId : gallery[0]?.id ?? "",
    heroId: stillAvailable(state.heroId) ? state.heroId : "",
    videoId: stillAvailable(state.videoId) ? state.videoId : "",
  };
}

export function newNote(kind: WorkNote["kind"]): WorkNote {
  return {
    id: crypto.randomUUID(), kind, title: "", first: "", second: "", publish: false,
    placements: [], parameters: [], layout: "group",
  };
}

export function copyDraft(content: WorkDraft): WorkDraft {
  const ids = new Map(content.assets.map((asset) => [asset.id, crypto.randomUUID()]));
  const remap = (id: string) => ids.get(id) ?? "";
  return {
    ...blankDraft(), ...content,
    coverId: remap(content.coverId), heroId: remap(content.heroId), videoId: remap(content.videoId),
    assets: content.assets.map((item) => ({ ...item, id: remap(item.id), posterId: remap(item.posterId) })),
    notes: content.notes.map((note) => ({
      ...note, id: crypto.randomUUID(),
      placements: note.placements.map((p) => ({ ...p, mediaId: remap(p.mediaId) })),
    })),
  };
}
