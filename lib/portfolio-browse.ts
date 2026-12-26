import type { HomeWork } from "@/lib/types";
import type { WorkDraft } from "@/lib/work-content";
import { isVideoUrl } from "@/lib/upload-policy";

export type SortMode = "default" | "newest" | "oldest";

const VERSIONS = [
  { id: "o566q9gfzg1u6jt025mg6dwf", label: "迷彩" },
  { id: "s27ze3qj4e05gnjwdwvqfqhq", label: "材质" },
  { id: "vbd0u8ppxe9r0v8cra5j6tfr", label: "白模结构" },
];

const WUMING = "ocl6uief6242yx9nl3eu86o6";
const IRIS = "aqnd35t3mkuo1e8hxqopb8dt";

export function legacyVideoDuration(id: string, url: string) {
  return id === WUMING && url.endsWith("/uyz7n4t4wehujgxfyvtidq8a.mp4") ? 10 : 0;
}

const LEGACY_PICKS: Record<string, Array<[string, string]>> = {
  [IRIS]: [
    ["a14m5mhjwcd8zkqn9xc29amq", "角膜与虹膜"],
    ["ya8anbivssujof3vgitlxt53", "侧面反射"],
    ["jupz4xa0y9ogv4ljfrpm9273", "虹膜全貌"],
    ["ccw2w8x5iwdgeti23oyblwa5", "纤维走向"],
  ],
  [WUMING]: [
    ["vpi77nmssonj3sgn3d8hv4z6", "服装与佩刀"],
    ["q5pq3pcmpwm6yfimvi114gyr", "腰间配饰"],
    ["chichuwfah125hwnplh8cdhj", "衣领与织纹"],
    ["i635g152xymsb18wouz7jec1", "模型线框"],
  ],
};

export function projectName(id: string, title: string) {
  if (id === IRIS && title === "ahoge_to_Iris") return { title: "虹膜研究", subtitle: "Iris Study" };
  if (id === WUMING && title.toLowerCase() === "wuming") return { title: "无名侠客", subtitle: "Wuming" };
  if (VERSIONS.some((v) => v.id === id) && /^PP-19-01(?:\s*[“"]Vityaz[”"]\s*(白膜|白模|迷彩)?)?$/i.test(title)) {
    return { title: "PP-19-01", subtitle: "Vityaz" };
  }
  return { title, subtitle: "" };
}

export function projectPageTitle(id: string, title: string) {
  const name = projectName(id, title);
  const version = VERSIONS.find((item) => item.id === id);
  return version ? `${name.title} · ${version.label}` : name.title;
}

export function curateDetail(id: string, draft: WorkDraft, legacy: boolean): WorkDraft {
  const name = projectName(id, draft.title);
  const picks = legacy ? LEGACY_PICKS[id] : undefined;
  const primary = picks && draft.assets.find((asset) => asset.thumbUrl.endsWith(`/${picks[0][0]}.webp`));
  return {
    ...draft,
    title: name.title,
    subtitle: draft.subtitle || name.subtitle,
    heroId: draft.heroId || primary?.id || "",
    assets: draft.assets.map((asset) => {
      const pick = picks?.find(([key]) => asset.thumbUrl.endsWith(`/${key}.webp`));
      if (pick) return { ...asset, featured: true, caption: asset.caption || pick[1] };
      const duration = legacy && !asset.duration && legacyVideoDuration(id, asset.imageUrl);
      if (duration) return { ...asset, duration };
      return asset;
    }),
  };
}

export function groupProjects(works: HomeWork[]) {
  const variants = VERSIONS.filter((v) => works.some((work) => work.id === v.id));
  const series = works.filter((work) => variants.some((v) => v.id === work.id));
  const primary = series.find((work) => work.id === variants[0]?.id);
  const result: HomeWork[] = [];
  for (const work of works) {
    if (primary && series.includes(work)) {
      if (work !== series[0]) continue;
      const name = projectName(primary.id, primary.title);
      result.push({
        ...primary, title: name.subtitle ? `${name.title} · ${name.subtitle}` : name.title,
        tags: [...new Set(series.flatMap((item) => item.tags))],
        pinned: series.some((item) => item.pinned),
        versions: variants,
      });
    } else {
      result.push({ ...work, title: projectName(work.id, work.title).title });
    }
  }
  return result.map((item) => isVideoUrl(item.thumb_url) ? { ...item, thumb_url: "/og-default.jpg" } : item);
}

export function hasProject(work: HomeWork, id: string) {
  return work.id === id || Boolean(work.versions?.some((v) => v.id === id));
}

export function browseProjects(works: HomeWork[], tag: string | null, sort: SortMode) {
  const matches = tag ? works.filter((work) => work.tags.includes(tag)) : works;
  if (sort === "default") return matches;
  const collator = new Intl.Collator("zh", { numeric: true });
  return [...matches].sort((a, b) => {
    if (!a.work_date || !b.work_date) return Number(Boolean(b.work_date)) - Number(Boolean(a.work_date));
    return collator.compare(a.work_date, b.work_date) * (sort === "newest" ? -1 : 1);
  });
}

export interface BrowseState {
  tag: string | null;
  sort: SortMode;
  origin: string;
  destination: string;
  offset: number;
  scroll: number;
}

const KEY = "tzh.portfolio.return";

export function rememberBrowse(state: BrowseState | null) {
  try {
    if (state) sessionStorage.setItem(KEY, JSON.stringify(state));
    else sessionStorage.removeItem(KEY);
  } catch {}
}

export function readBrowse(): BrowseState | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (value && (value.tag === null || typeof value.tag === "string") &&
      ["default", "newest", "oldest"].includes(value.sort) &&
      typeof value.origin === "string" && typeof value.destination === "string" &&
      Number.isFinite(value.offset) && Number.isFinite(value.scroll)) return value;
  } catch {}
  return null;
}
