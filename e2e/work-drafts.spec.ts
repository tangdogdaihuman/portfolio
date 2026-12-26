import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { newNote } from "../components/admin/work-form-state";
import { blankDraft, type DraftRecord, type WorkDraft } from "../lib/work-content";
import type { Work, WorkImage } from "../lib/types";
import { newAdminApi } from "./admin-api";
import { cleanupWork, makeSource } from "./work-draft-helpers";

test("草稿仅登录后可读，保存可重试，跨会话续写不覆盖他人修改", async ({ baseURL, request }) => {
  const api = await newAdminApi(baseURL!);
  const second = await newAdminApi(baseURL!);
  const id = randomUUID();
  const url = `/api/work-drafts/${id}`;
  try {
    const content = { ...blankDraft(), title: `未完成的作品${id}`, notes: [newNote("ai")] };
    const data = { content, revision: null, baseUpdatedAt: null };
    expect((await request.get(url)).status()).toBe(401);
    expect((await request.get("/api/work-drafts")).status()).toBe(401);
    expect((await request.put(url, { headers: { origin: baseURL! }, data })).status()).toBe(401);
    expect((await api.put(url, { headers: { origin: "https://elsewhere.test" }, data })).status()).toBe(403);
    const first = await api.put(url, { data });
    expect(first.status(), await first.text()).toBe(200);
    const { revision } = await first.json();
    expect((await (await api.put(url, { data })).json()).revision).toBe(revision);
    const other = await second.get(url);
    expect(other.headers()["cache-control"]).toContain("no-store");
    expect(await other.json()).toMatchObject({ id, content, revision, synced: false });
    expect((await (await second.get("/api/work-drafts")).json())).toContainEqual(expect.objectContaining({ id, title: content.title }));
    expect((await request.get(`/api/works/${id}`)).status()).toBe(404);
    for (const path of ["/", "/api/works", "/sitemap.xml", `/work/${id}`, `/api/works/${id}/images`]) {
      const text = await (await request.get(path)).text();
      expect(text.includes(content.title)).toBe(false);
      if (path === "/sitemap.xml") expect(text.includes(id)).toBe(false);
    }
    expect((await api.post("/api/works", { data: { draftId: id, revision } })).status()).toBe(400);
    const next = await second.put(url, { data: { ...data, revision, content: { ...content, title: "另一窗口保存" } } });
    expect(next.ok()).toBeTruthy();
    expect((await api.put(url, { data: { ...data, revision } })).status()).toBe(409);
    expect((await api.delete(url, { data: { revision } })).status()).toBe(409);
    expect((await (await api.get(url)).json()).content.title).toBe("另一窗口保存");
    expect((await api.delete(url, { data: { revision: (await next.json()).revision } })).status()).toBe(200);
    expect(await (await api.get(url)).json()).toBeNull();
  } finally {
    await cleanupWork(api, id);
    await second.dispose();
    await api.dispose();
  }
});

test("一次发布只公开选中的笔记和配图，失败保留旧版，重试不重复创建", async ({ baseURL, request }) => {
  const api = await newAdminApi(baseURL!);
  const { id: source, draft } = await makeSource(api, 4);
  const id = randomUUID();
  const url = `/api/work-drafts/${id}`;
  const work = `/api/works/${id}`;
  const secret = `未公开的作者记录-${randomUUID()}`;
  const [a, b, noteOnly, hidden] = draft.assets;
  const privateNote = { ...newNote("ai"), first: secret, placements: [{ mediaId: hidden.id, caption: secret }] };
  const comparison = {
    ...newNote("research"), publish: true, first: "公开结果", layout: "slider" as const,
    placements: [{ mediaId: noteOnly.id, caption: "局部" }, { mediaId: a.id, caption: "全景" }],
    parameters: [{ name: "帧时间", value: "8", unit: "ms", condition: "本地" }, { name: secret, value: "", unit: "", condition: "" }],
  };
  let revision: string | null = null;
  let expectedUpdatedAt: string | undefined;
  const save = async (content: WorkDraft) => {
    const res = await api.put(url, { data: { content, revision, baseUpdatedAt: expectedUpdatedAt ?? null } });
    expect(res.status(), await res.text()).toBe(200);
    revision = (await res.json()).revision;
    return { draftId: id, revision, expectedUpdatedAt };
  };
  try {
    const base = {
      ...draft, title: `发布验证-${id}`, heroId: b.id, subtitle: "Study", contribution: "材质制作",
      assets: [a, { ...b, caption: "主图图注" }, { ...noteOnly, access: "note" as const }, { ...hidden, access: "private" as const, alt: secret }],
      notes: [privateNote, comparison, { ...newNote("process"), title: secret, publish: true }],
    };
    const publish = await save(base);
    expect((await request.get(work)).status()).toBe(404);
    const result = await api.post("/api/works", { data: publish });
    expect(result.status(), await result.text()).toBe(201);
    expectedUpdatedAt = (await result.json()).updatedAt;
    const replay = await api.post("/api/works", { data: publish });
    expect(replay.status()).toBe(200);
    expect(await replay.json()).toEqual({ id, updatedAt: expectedUpdatedAt });
    const list = await (await request.get("/api/works")).json() as Work[];
    const cards = list.filter((entry) => entry.id === id);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ title: base.title, has_notes: true });
    expect(cards[0]).not.toHaveProperty("presentation");
    const live = await (await request.get(work)).json() as Work;
    expect(live.presentation?.notes).toHaveLength(1);
    expect(live.presentation?.notes[0]).toMatchObject({ id: comparison.id, placements: comparison.placements });
    expect(live.presentation?.notes[0].parameters).toHaveLength(1);
    expect(live.presentation?.media.map((asset) => asset.id)).toEqual([a.id, b.id, noteOnly.id]);
    const response = await request.get(`/work/${id}`);
    expect(response.ok()).toBeTruthy();
    const html = await response.text();
    expect(html.includes("公开结果")).toBe(true);
    for (const path of ["/", "/api/works", "/sitemap.xml", work, work + "/images", `/work/${id}`]) {
      const text = await (await request.get(path)).text();
      expect(text.includes(secret)).toBe(false);
      expect(text.includes(hidden.id)).toBe(false);
    }
    expect((await (await api.get(url)).json()).content).toEqual(base);
    expect((await api.delete(work)).status()).toBe(409);
    const invalid = { ...base, title: "尚未公开", notes: [{ ...privateNote, publish: true }] };
    const failed = await save(invalid);
    expect((await api.put(work + "/save", { data: failed })).status()).toBe(400);
    expect((await (await request.get(work)).json()).title).toBe(base.title);
    expect((await (await api.get(url)).json()).content.title).toBe(invalid.title);
    const renewed = { ...base, title: "第二次公开", assets: [...base.assets].reverse() };
    const data = await save(renewed);
    expect((await api.put(work + "/save", { data: failed })).status()).toBe(409);
    expect((await api.put(work + "/save", { data: { ...data, expectedUpdatedAt: "outdated" } })).status()).toBe(409);
    const success = await api.put(work + "/save", { data });
    expect(success.status(), await success.text()).toBe(200);
    expect((await success.json()).updatedAt).not.toBe(expectedUpdatedAt);
    expect((await (await request.get(work)).json()).title).toBe(renewed.title);
    expect((await (await request.get(`/work/${id}`)).text()).includes(renewed.title)).toBe(true);
    expect((await (await request.get("/sitemap.xml")).text()).includes(id)).toBe(true);
    const images = await (await request.get(work + "/images")).json() as WorkImage[];
    expect(images.map((item) => item.id)).toEqual([noteOnly.id, b.id, a.id]);
    const adminWorks = await (await api.get("/api/works")).json() as Work[];
    const summary = adminWorks.find((entry) => entry.id === id);
    expect(summary).toMatchObject({ image_count: images.length, total_size: images.reduce((sum, item) => sum + item.image_size, 0) });
    expect(summary).not.toHaveProperty("presentation");
    expect((await api.put(work + "/save", { data })).status()).toBe(200);
    const changed = await api.put(work, { data: { title: "其他页面的新标题", expectedUpdatedAt: summary?.updated_at } });
    expect(changed.status()).toBe(200);
    expect((await api.put(work + "/save", { data })).status()).toBe(409);
    expect((await (await request.get(work)).json()).title).toBe("其他页面的新标题");
  } finally {
    await cleanupWork(api, id);
    await cleanupWork(api, source);
    await api.dispose();
  }
});

test("旧版完整保存与批量排序保留原素材编号，删除已引用图会被拦截", async ({ baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const { id: source, draft } = await makeSource(api);
  const id = randomUUID();
  const url = `/api/work-drafts/${id}`;
  const path = `/api/works/${id}`;
  try {
    const [a, b, c] = draft.assets;
    draft.notes = [{ ...newNote("free"), publish: true, first: "清楚的划痕", placements: [{ mediaId: b.id, caption: "局部图" }] }];
    const data = { revision: null, baseUpdatedAt: null, content: draft };
    const foreign = (await (await api.get(`/api/works/${source}/images`)).json())[0];
    const invalid = (assets: WorkDraft["assets"]) => api.put(url, { data: { ...data, content: { ...draft, assets } } });
    expect((await invalid([{ ...a, id: foreign.id }, b])).status()).toBe(400);
    expect((await invalid([a, b, b])).status()).toBe(400);
    expect((await invalid([a, c])).status()).toBe(400);
    expect((await invalid([a, b, { ...c, imageUrl: "https://example.test/not-in-library.png" }])).status()).toBe(400);
    const saved = await api.put(url, { data });
    expect(saved.ok()).toBeTruthy();
    const created = await api.post("/api/works", { data: { draftId: id, revision: (await saved.json()).revision } });
    expect(created.status()).toBe(201);
    const full = {
      title: draft.title, description: draft.description, imageUrl: a.imageUrl, thumbUrl: a.thumbUrl,
      images: [c, b, a], expectedUpdatedAt: (await created.json()).updatedAt,
    };
    const ids = async () => ((await (await api.get(path + "/images")).json()) as WorkImage[]).map((item) => item.id);
    expect((await api.put(path + "/save", { data: full })).ok()).toBeTruthy();
    expect(await ids()).toEqual([c.id, b.id, a.id]);
    expect((await api.put(path + "/images", { data: [b, a, c] })).ok()).toBeTruthy();
    expect(await ids()).toEqual([b.id, a.id, c.id]);
    expect((await api.delete(`/api/works/images/${b.id}`)).status()).toBe(409);
    expect((await api.put(path + "/images", { data: [a, c] })).status()).toBe(409);
    expect((await api.delete(path + "/images")).status()).toBe(409);
    expect((await (await api.get(path)).json()).presentation.notes).toEqual(draft.notes);
    expect((await api.delete(`/api/works/images/${c.id}`)).ok()).toBeTruthy();
    expect(await ids()).toEqual([b.id, a.id]);
    const published = await (await api.get(path)).json() as Work;
    expect(published.presentation?.media.some((item) => item.id === c.id)).toBe(false);
    const record = await (await api.get(url)).json() as DraftRecord;
    expect(record.content.assets.some((item) => item.id === c.id)).toBe(false);
  } finally {
    await cleanupWork(api, id);
    await cleanupWork(api, source);
    await api.dispose();
  }
});

test("只调整置顶和顺序后草稿能继续，旧稿不能覆盖新正文", async ({ baseURL }) => {
  const api = await newAdminApi(baseURL!);
  const { id, draft } = await makeSource(api);
  const path = `/api/works/${id}`;
  const url = `/api/work-drafts/${id}`;
  try {
    const work = await (await api.get(path)).json();
    const data = { content: draft, revision: null, baseUpdatedAt: work.updated_at };
    const saved = await api.put(url, { data });
    expect(saved.ok()).toBeTruthy();
    const pinned = await api.put(path, { data: { pinned: true, expectedUpdatedAt: work.updated_at } });
    const sorted = await api.put("/api/works/reorder", {
      data: { items: [{ id, sortOrder: 4, expectedUpdatedAt: (await pinned.json()).updatedAt }] },
    });
    const updated = (await sorted.json()).updated[0].updatedAt;
    const reopened = await (await api.get(url)).json() as DraftRecord;
    expect(reopened.baseUpdatedAt).toBe(updated);
    expect(reopened.content).toEqual(draft);
    expect((await api.put(path, { data: { title: "新版", expectedUpdatedAt: updated } })).ok()).toBeTruthy();
    expect((await api.put(url, { data: { ...data, revision: reopened.revision, baseUpdatedAt: updated } })).status()).toBe(409);
    const stale = await api.put(path + "/save", { data: { draftId: id, revision: reopened.revision, expectedUpdatedAt: updated } });
    expect(stale.status()).toBe(409);
    expect((await (await api.get(path)).json()).title).toBe("新版");
  } finally {
    await cleanupWork(api, id);
    await api.dispose();
  }
});
