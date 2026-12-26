export const MAX_IMAGE_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_VIDEO_UPLOAD_BYTES = 500 * 1024 * 1024;
export const MAX_CLEANUP_URLS = 50;
export const UPLOAD_LIMIT_HINT = "图片 ≤ 50MB，视频 ≤ 500MB";
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

const VIDEO_URL_PATTERN = /\.(mp4|webm|mov|avi|mkv)([?#].*)?$/i;
export const WORK_MEDIA_PREFIX = "/api/work-media/";

export function workMediaKey(url: string) {
  if (!url.startsWith(WORK_MEDIA_PREFIX)) return null;
  const key = url.slice(WORK_MEDIA_PREFIX.length);
  return ORIGINAL_OBJECT_PATTERN.test(key) || /^thumbnails\/[a-z0-9]+\.webp$/i.test(key) ? key : null;
}
const ORIGINAL_OBJECT_PATTERN = /^originals\/([a-z0-9]+)\.(jpg|jpeg|png|webp|avif|mp4|webm|mov|avi|mkv)$/i;

export function isVideoUrl(url: string): boolean {
  return VIDEO_URL_PATTERN.test(url);
}

export function getUploadThumbnailKey(originalKey: string): string | null {
  const match = ORIGINAL_OBJECT_PATTERN.exec(originalKey);
  if (!match) return null;
  return isVideoUrl(originalKey) ? originalKey : `thumbnails/${match[1]}.webp`;
}

export function getUploadLimitForType(contentType: string): number | null {
  if (contentType.startsWith("image/")) return MAX_IMAGE_UPLOAD_BYTES;
  if (contentType.startsWith("video/")) return MAX_VIDEO_UPLOAD_BYTES;
  return null;
}

export function formatBytes(bytes: number): string {
  const mb = bytes / 1024 / 1024;
  return `${Number.isInteger(mb) ? mb.toFixed(0) : mb.toFixed(1)}MB`;
}
