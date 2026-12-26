import { unstable_cache } from "next/cache";
import db from "@/lib/db";
import { rowToHomeWork } from "@/lib/work-mappers";
import type { HomeWork } from "@/lib/types";
import { groupProjects } from "@/lib/portfolio-browse";

const HOME_WORKS_SQL = `
  SELECT w.id, w.title, w.thumb_url, w.image_url AS cover_url, w.tags, w.work_date, w.pinned, w.size_weight,
         (SELECT COUNT(*) FROM work_images WHERE work_id = w.id) as image_count,
         json_array_length(w.presentation, '$.notes') > 0 AS has_notes,
         (SELECT wi.image_url FROM work_images wi WHERE wi.work_id = w.id AND wi.media_type = 'video'
           AND NOT EXISTS (SELECT 1 FROM json_each(w.presentation, '$.media') m
             WHERE json_extract(m.value, '$.id') = wi.id AND json_extract(m.value, '$.access') != 'gallery')
           ORDER BY wi.sort_order, wi.created_at LIMIT 1) AS first_video_url,
         (SELECT json_extract(m.value, '$.duration') FROM json_each(w.presentation, '$.media') m
          WHERE json_extract(m.value, '$.id') = json_extract(w.presentation, '$.videoId')) AS video_duration
  FROM works w
  ORDER BY w.pinned DESC, w.sort_order DESC, w.created_at DESC
`;

export async function loadHomeWorks(): Promise<HomeWork[]> {
  const result = await db.execute(HOME_WORKS_SQL);
  return groupProjects(result.rows.map((row) => rowToHomeWork(row as Record<string, unknown>)));
}

export const getHomeWorks = unstable_cache(loadHomeWorks, ["home-works-list"], {
  revalidate: 300,
  tags: ["works"],
});
