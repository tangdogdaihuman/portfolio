import { z } from "zod";
import { commaList, type WorkDraft, type WorkPresentation } from "@/lib/work-content";
import {
  fileSizeField, MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH, sizeWeightField, tagListField, urlField, workDateField,
} from "@/lib/validate/work-fields";

export const workIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const reference = z.union([workIdSchema, z.literal("")]);
const short = z.string().max(300);
const media = z.object({
  id: workIdSchema,
  caption: short,
  alt: short,
  posterId: reference,
  duration: z.number().finite().min(0).max(86400),
  access: z.enum(["gallery", "note", "private"]),
  featured: z.boolean(),
});
const note = z.object({
  id: workIdSchema,
  kind: z.enum(["process", "research", "ai", "free"]),
  title: z.string().max(MAX_TITLE_LENGTH),
  first: z.string().max(MAX_DESCRIPTION_LENGTH),
  second: z.string().max(MAX_DESCRIPTION_LENGTH),
  publish: z.boolean(),
  layout: z.enum(["group", "slider"]),
  placements: z.array(z.object({ mediaId: workIdSchema, caption: short })).max(24),
  parameters: z.array(z.object({ name: short, value: short, unit: short, condition: short })).max(50),
}).refine((entry) => new Set(entry.placements.map((p) => p.mediaId)).size === entry.placements.length);
const common = {
  subtitle: z.string().max(MAX_TITLE_LENGTH),
  contribution: short,
  heroId: reference,
  videoId: reference,
  videoLabel: z.enum(["动态演示", "转台演示"]),
  notes: z.array(note).max(100),
};
const presentation = z.object({ ...common, media: z.array(media).max(300) }) satisfies z.ZodType<WorkPresentation>;

export function parsePresentation(value: unknown): WorkPresentation | undefined {
  if (!value || value === "{}" || typeof value !== "string") return undefined;
  return presentation.parse(JSON.parse(value));
}

const asset = media.extend({
  imageUrl: urlField,
  thumbUrl: urlField,
  mediaType: z.enum(["image", "video"]),
  imageSize: fileSizeField,
});

export const draftSchema = z.object({
  ...common,
  title: z.string().max(MAX_TITLE_LENGTH),
  description: z.string().max(MAX_DESCRIPTION_LENGTH),
  tags: z.string().max(2000),
  software: z.array(z.string().max(100)).max(40),
  softwareCustom: z.string().max(2000),
  workDate: workDateField,
  sizeWeight: sizeWeightField,
  coverId: reference,
  assets: z.array(asset).max(300),
}).refine((draft) => {
  const ids = new Set(draft.assets.map((item) => item.id));
  return ids.size === draft.assets.length &&
    new Set(draft.notes.map((item) => item.id)).size === draft.notes.length &&
    draft.notes.every((item) => item.placements.every((p) => ids.has(p.mediaId))) &&
    draft.assets.every((item) => !item.posterId || ids.has(item.posterId));
}, "素材或笔记编号重复，或引用的素材已不存在") satisfies z.ZodType<WorkDraft>;

export function publishTags(draft: WorkDraft) {
  return z.object({ tags: tagListField, software: tagListField }).safeParse({
    tags: commaList(draft.tags),
    software: [...draft.software, ...commaList(draft.softwareCustom)],
  });
}

export const saveDraftSchema = z.object({
  revision: z.uuid().nullable(),
  baseUpdatedAt: z.string().min(1).max(50).nullable(),
  content: draftSchema,
});

export const publishDraftSchema = z.object({
  draftId: workIdSchema,
  revision: z.uuid(),
  expectedUpdatedAt: z.string().min(1).max(50).optional(),
});
