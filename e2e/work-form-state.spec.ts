import { expect, test } from "@playwright/test";
import type { UploadedFile } from "../lib/upload-client";
import { appendUploadedFiles, changeAsset, copyDraft, moveInArray, newNote, patchDraft } from "../components/admin/work-form-state";
import { blankDraft, publishIssue, selectPublicContent } from "../lib/work-content";

function makeFile(name: string): UploadedFile {
  return {
    imageUrl: `https://example.com/${name}.png`,
    thumbUrl: `https://example.com/${name}.webp`,
    size: 1024,
    mediaType: "image",
    fileName: name,
    originalFileName: `${name}.png`,
  };
}

test("上传完成后保留上传期间的最新表单输入", () => {
  const started = patchDraft(blankDraft(), { title: "old" });
  const latest = patchDraft(started, { title: "最新标题", tags: "角色,3D" });
  const completed = appendUploadedFiles(latest, [makeFile("cover")]);
  expect(completed.title).toBe("最新标题");
  expect(completed.tags).toBe("角色,3D");
  expect(completed.assets[0].imageUrl).toBe(makeFile("cover").imageUrl);
  expect(completed.coverId).toBe(completed.assets[0].id);
});

test("更改图序和移除其他素材后保留封面、首图与笔记引用", () => {
  const draft = appendUploadedFiles(blankDraft(), ["a", "b", "c"].map(makeFile));
  const [first, second, third] = draft.assets;
  const note = { ...newNote("ai"), placements: [{ mediaId: third.id, caption: "结果" }] };
  const moved = patchDraft(draft, {
    coverId: second.id, heroId: third.id, notes: [note], assets: moveInArray(draft.assets, 0, 2),
  });
  expect(moved.assets.map((item) => item.id)).toEqual([second.id, third.id, first.id]);
  const updated = changeAsset(moved, first.id, null);
  expect(updated.coverId).toBe(second.id);
  expect(updated.heroId).toBe(third.id);
  expect(updated.notes[0].placements[0].mediaId).toBe(third.id);
  const copy = copyDraft(updated);
  expect(copy.assets[0].id).not.toBe(second.id);
  expect(copy.notes[0].placements[0].mediaId).toBe(copy.assets[1].id);
  expect(copy.coverId).toBe(copy.assets[0].id);
});

test("未公开笔记、空章节和私有素材都留在草稿", () => {
  const draft = appendUploadedFiles(blankDraft(), ["public", "hidden"].map(makeFile));
  const hidden = draft.assets[1];
  const note = { ...newNote("research"), placements: [{ mediaId: hidden.id, caption: "私密" }] };
  const content = patchDraft(changeAsset(draft, hidden.id, { access: "private" }), {
    title: "研究", description: "实验", notes: [note, { ...newNote("process"), title: "暂存", publish: true }],
  });
  expect(selectPublicContent(content).notes).toEqual([]);
  expect(selectPublicContent(content).assets).toHaveLength(1);
  expect(publishIssue(content)).toBeNull();
  expect(publishIssue({ ...content, notes: [{ ...note, publish: true }] })).toContain("私有");
});
