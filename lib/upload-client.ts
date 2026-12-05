import { formatBytes, getUploadLimitForType, IMMUTABLE_CACHE_CONTROL, MAX_CLEANUP_URLS } from "@/lib/upload-policy";

export interface UploadedFile {
  imageUrl: string;
  thumbUrl: string;
  size: number;
  mediaType: "image" | "video";
  // Kept for compatibility: filename without extension.
  fileName: string;
  originalFileName: string;
}

function createRequestId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (typeof data.message === "string") return data.message;
    return typeof data.error === "string" ? data.error : fallback;
  } catch {
    return fallback;
  }
}

export async function cleanupUploadedFiles(files: Pick<UploadedFile, "imageUrl" | "thumbUrl">[]) {
  const urls = [...new Set(files.flatMap((file) => [file.imageUrl, file.thumbUrl]).filter(Boolean))];
  for (let index = 0; index < urls.length; index += MAX_CLEANUP_URLS) {
    await fetch("/api/upload/cleanup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls: urls.slice(index, index + MAX_CLEANUP_URLS) }),
    }).catch(() => {});
  }
}

export async function uploadImageToR2(file: File): Promise<UploadedFile> {
  const requestId = createRequestId();
  const isVideo = file.type.startsWith("video/");
  const limit = getUploadLimitForType(file.type);
  if (limit && file.size > limit) {
    throw new Error(`文件过大，当前类型限制为 ${formatBytes(limit)}`);
  }

  const presignedRes = await fetch("/api/upload/presigned", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contentType: file.type, fileSize: file.size, requestId }),
  });
  if (!presignedRes.ok) throw new Error(await readError(presignedRes, "获取上传地址失败"));
  const { uploadUrl, originalKey, imageUrl, thumbUrl = "" } = await presignedRes.json();

  try {
    const uploadRes = await fetch(uploadUrl, {
      method: "PUT",
      body: file,
      headers: {
        "Content-Type": file.type,
        "Cache-Control": IMMUTABLE_CACHE_CONTROL,
      },
    });
    if (!uploadRes.ok) throw new Error(isVideo ? "上传视频失败" : "上传原图失败");

    const processRes = await fetch("/api/upload/process", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ originalKey, requestId }),
    });
    if (!processRes.ok) {
      throw new Error(await readError(processRes, isVideo ? "视频校验失败" : "生成缩略图失败"));
    }

    const data = await processRes.json();
    return {
      imageUrl: data.imageUrl,
      thumbUrl: data.thumbUrl,
      size: file.size,
      mediaType: isVideo ? "video" : "image",
      fileName: file.name.replace(/\.[^.]+$/, ""),
      originalFileName: file.name,
    };
  } catch (error) {
    await cleanupUploadedFiles([{ imageUrl, thumbUrl }]);
    throw error;
  }
}
