import { unstable_cache } from "next/cache";
import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import db from "@/lib/db";
import type { Work, WorkImage } from "@/lib/types";
import WorkShowcase from "@/components/work-showcase";
import { curateDetail, projectName } from "@/lib/portfolio-browse";
import { getHomeWorks } from "@/lib/home-works";
import { workToDraft } from "@/lib/work-content";
import BackToTopButton from "@/components/back-to-top-button";
import VisitTracker from "@/components/visit-tracker";
import { rowToWork, rowToWorkImage } from "@/lib/work-mappers";
import { isVideoUrl } from "@/lib/upload-policy";
import DeferredFontStylesheet from "@/components/deferred-font-stylesheet";

export const revalidate = 300;

const getWork = cache(async (id: string): Promise<{ work: Work; images: WorkImage[] } | null> => {
  const load = unstable_cache(async () => {
    const [workResult, imageResult] = await db.batch([
      {
        sql: "SELECT * FROM works WHERE id = ?",
        args: [id],
      },
      {
        sql: "SELECT * FROM work_images WHERE work_id = ? ORDER BY sort_order ASC, created_at ASC",
        args: [id],
      },
    ], "read");

    if (workResult.rows.length === 0) return null;
    const work = rowToWork(workResult.rows[0] as Record<string, unknown>);

    const images = imageResult.rows.length > 0
      ? imageResult.rows.map((row) => rowToWorkImage(row as Record<string, unknown>))
      : [rowToWorkImage({
          work_id: id,
          image_url: work.image_url,
          thumb_url: work.thumb_url,
          image_size: work.image_size,
          created_at: work.created_at,
        })];

    return { work, images };
  }, [`work-data:${id}`], { revalidate: 300, tags: ["works", `work:${id}`] });

  return load();
});

export async function generateMetadata(
  { params }: { params: Promise<{ id: string }> }
): Promise<Metadata> {
  const { id } = await params;
  const data = await getWork(id);
  if (!data) return {};

  const path = `/work/${encodeURIComponent(id)}`;
  const name = projectName(id, data.work.title);
  const title = [name.title, data.work.presentation?.subtitle || name.subtitle].filter(Boolean).join(" · ");
  const description = Array.from([data.work.presentation?.contribution, data.work.description].filter(Boolean).join(" · ")).slice(0, 160).join("");
  const ogCover = [data.work.thumb_url, ...data.images.map((image) => image.thumb_url)]
    .find((url) => /^(?:https?:\/\/|\/api\/work-media\/)/i.test(url) && !isVideoUrl(url)) ?? "/og-default.jpg";

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "article",
      url: path,
      siteName: "Tang Zihang Portfolio",
      locale: "zh_CN",
      images: [{ url: ogCover, alt: title }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogCover],
    },
    alternates: { canonical: path },
  };
}

export default async function WorkDetailPage(
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const [data, projects] = await Promise.all([getWork(id), getHomeWorks()]);
  if (!data) notFound();

  const { work, images } = data;
  const content = curateDetail(id, workToDraft(work, images), !work.presentation);
  return (
    <main className="relative min-h-screen">
      <DeferredFontStylesheet text={`${content.title}制作笔记`} />
      <VisitTracker />
      <WorkShowcase key={id} id={id} content={content} projects={projects} />
      <BackToTopButton />
    </main>
  );
}
