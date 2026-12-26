import { expect, test } from "@playwright/test";
import { browseProjects, curateDetail, groupProjects, hasProject } from "../lib/portfolio-browse";
import { blankDraft, defaultMedia, gallerySelection, posterFor, selectPublicContent } from "../lib/work-content";
import type { HomeWork } from "../lib/types";

function project(id: string, title: string, tag: string, date: string): HomeWork {
  return { id, title, tags: [tag], work_date: date, thumb_url: `https://example.test/${id}.webp`, pinned: false, size_weight: 1 };
}

test("PP-19 的版本保持原地址，首页首选迷彩并保留整组分类", () => {
  const camo = project("o566q9gfzg1u6jt025mg6dwf", 'PP-19-01"Vityaz"迷彩', "硬表面", "2026-03");
  const texture = project("s27ze3qj4e05gnjwdwvqfqhq", "PP-19-01“Vityaz”", "材质", "2026-02");
  const white = project("vbd0u8ppxe9r0v8cra5j6tfr", "PP-19-01“Vityaz”白膜", "结构", "2025-10");
  const other = project("unrelated", "PP-19-01", "材质", "2026-01");
  const grouped = groupProjects([{ ...white, pinned: true }, other, texture, camo]);
  expect(grouped.map((item) => item.id)).toEqual([camo.id, other.id]);
  expect(grouped[0]).toMatchObject({ pinned: true, title: "PP-19-01 · Vityaz", thumb_url: camo.thumb_url });
  expect(grouped[0].versions?.map((item) => item.label)).toEqual(["迷彩", "材质", "白模结构"]);
  expect([camo, white, texture].every((item) => hasProject(grouped[0], item.id))).toBe(true);
  expect(browseProjects(grouped, "材质", "oldest").map((item) => item.id)).toEqual([other.id, camo.id]);
  expect(groupProjects([white, texture])[0].id).toBe(texture.id);
});

test("旧作品首图与时长只跟随已核实的素材，作者指定的新版优先", () => {
  const id = "ocl6uief6242yx9nl3eu86o6";
  const cover = { ...defaultMedia("cover"), imageUrl: "/a.png", thumbUrl: "/a.webp", imageSize: 1, mediaType: "image" as const };
  const photo = { ...cover, id: "detail", thumbUrl: "/vpi77nmssonj3sgn3d8hv4z6.webp" };
  const clip = {
    ...defaultMedia("video"), imageUrl: "/uyz7n4t4wehujgxfyvtidq8a.mp4", thumbUrl: "/v.mp4", imageSize: 1, mediaType: "video" as const,
  };
  const input = { ...blankDraft(), title: "wuming", assets: [cover, photo, clip], coverId: cover.id };
  const legacy = curateDetail(id, input, true);
  expect(legacy.title).toBe("无名侠客");
  expect(gallerySelection(legacy).hero?.id).toBe(photo.id);
  expect(gallerySelection(legacy).cover?.id).toBe(cover.id);
  expect(gallerySelection(legacy).video?.duration).toBe(10);
  expect(gallerySelection(curateDetail(id, { ...input, heroId: cover.id }, false)).hero?.id).toBe(cover.id);
  expect(gallerySelection(curateDetail("unrelated", input, true)).video?.duration).toBe(0);
  const selected = selectPublicContent({ ...input, assets: [{ ...clip, posterId: photo.id }, { ...photo, access: "note" }] });
  expect(posterFor(selected.assets[0], selected)).toBe(photo.thumbUrl);
  expect(gallerySelection(selected).gallery).toHaveLength(1);
  expect(posterFor(clip, { ...input, assets: [clip] })).toBe("/og-default.jpg");
});
