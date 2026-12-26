import { randomUUID } from "node:crypto";
import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { blankDraft, defaultMedia, type WorkAsset, type WorkDraft } from "../lib/work-content";
import { ADMIN_SECRET, toAdminBaseURL } from "./admin-api";

const pixel = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

export async function makeSource(api: APIRequestContext, count = 3) {
  const title = `素材来源 ${randomUUID()}`;
  const images: WorkAsset[] = Array.from({ length: count }, (_, i) => ({
    ...defaultMedia(randomUUID()),
    imageUrl: `${pixel}#${i}`, thumbUrl: `${pixel}#thumb${i}`, imageSize: 42, mediaType: "image",
  }));
  const res = await api.post("/api/works", {
    data: { ...images[0], title, description: "原有简介", images },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { id } = await res.json();
  const draft: WorkDraft = {
    ...blankDraft(), title: "新作品", description: "新作品简介", assets: images, coverId: images[0].id,
  };
  return { id: id as string, title, draft };
}

export async function loginEditor(page: Page, baseURL: string, path: string) {
  const admin = toAdminBaseURL(baseURL);
  const response = await page.request.post(`${admin}/api/auth/login`, {
    headers: { origin: admin }, data: { key: ADMIN_SECRET },
  });
  expect(response.ok()).toBeTruthy();
  await page.addInitScript(() => localStorage.setItem("admin:last-maintenance", String(Date.now())));
  await page.goto(admin + path);
}

export async function cleanupWork(api: APIRequestContext, id: string) {
  const url = `/api/work-drafts/${id}`;
  const draft = await (await api.get(url)).json();
  if (draft) expect((await api.delete(url, { data: { revision: draft.revision } })).ok()).toBeTruthy();
  const removed = await api.delete(`/api/works/${id}`);
  expect([200, 404]).toContain(removed.status());
}
