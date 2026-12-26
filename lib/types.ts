import type { WorkPresentation } from "@/lib/work-content";

export interface Work {
  id: string;
  title: string;
  description: string;
  image_url: string;
  thumb_url: string;
  tags: string[];
  software: string[];
  work_date: string;
  pinned: boolean;
  image_size: number;
  sort_order: number;
  size_weight: number;
  created_at: string;
  updated_at: string;
  image_count?: number;
  total_size?: number;
  presentation?: WorkPresentation;
}

export type HomeWork = Pick<
  Work,
  "id" | "title" | "thumb_url" | "tags" | "work_date" | "pinned" | "image_count" | "size_weight"
> & {
  has_video?: boolean;
  has_notes?: boolean;
  video_duration?: number;
  versions?: Array<{ id: string; label: string }>;
};

export interface WorkImage {
  id: string;
  work_id: string;
  image_url: string;
  thumb_url: string;
  media_type: string;
  sort_order: number;
  image_size: number;
  created_at: string;
}

export interface Section {
  id: string;
  title: string;
  content: string;
}

export interface VisitDailyPoint {
  date: string;
  visits: number;
  visitors: number;
  workVisits: number;
}

export interface VisitTopPage {
  path: string;
  title: string;
  visits: number;
}

export interface VisitRecord {
  id: string;
  path: string;
  title: string;
  referrer: string;
  network: number | null;
  device: "电脑" | "手机" | "平板" | "未知设备";
  platform: string;
  browser: string;
  createdAt: string;
}

export interface VisitStats {
  firstDate: string | null;
  totalVisits: number;
  uniqueVisitors: number;
  totalWorkVisits: number;
  todayVisits: number;
  todayVisitors: number;
  todayWorkVisits: number;
  weekVisits: number;
  weekVisitors: number;
  weekWorkVisits: number;
  daily: VisitDailyPoint[];
  topPages: VisitTopPage[];
  recent: VisitRecord[];
}
