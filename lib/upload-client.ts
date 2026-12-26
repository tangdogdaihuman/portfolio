import { formatBytes, getUploadLimitForType, IMMUTABLE_CACHE_CONTROL, MAX_CLEANUP_URLS } from "@/lib/upload-policy";

export interface UploadedFile {
  duration?: number;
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

async function readDuration(file: File) {
  if (typeof document === "undefined") return 0;
  const url = URL.createObjectURL(file);
  const player = document.createElement("video");
  try {
    return await new Promise<number>((resolve) => {
      const timer = window.setTimeout(() => resolve(0), 4500);
      const finish = () => {
        window.clearTimeout(timer);
        resolve(Number.isFinite(player.duration) && player.duration <= 86400 ? player.duration : 0);
      };
      player.preload = "metadata";
      player.onloadedmetadata = finish;
      player.onerror = finish;
      player.src = url;
    });
  } finally {
    player.removeAttribute("src");
    URL.revokeObjectURL(url);
  }
}

export async function cleanupUploadedFiles(files: Pick<UploadedFile, "imageUrl" | "thumbUrl">[]) {
  const urls = [...new Set(files.flatMap((file) => [file.imageUrl, file.thumbUrl]).filter(Boolean))];
  for (let index = 0; index < urls.length; index += MAX_CLEANUP_URLS) {
    await fetch("/api/upload/cleanup", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout?.(8000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ urls: urls.slice(index, index + MAX_CLEANUP_URLS) }),
    }).catch(() => {});
  }
}

export async function uploadImageToR2(file: File, draft = false): Promise<UploadedFile> {
  const requestId = createRequestId();
  const isVideo = file.type.startsWith("video/");
  const limit = getUploadLimitForType(file.type);
  if (limit && file.size > limit) {
    throw new Error(`文件过大，当前类型限制为 ${formatBytes(limit)}`);
  }
  const duration = isVideo ? readDuration(file) : 0;

  const presignedRes = await fetch("/api/upload/presigned", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout?.(30000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contentType: file.type, fileSize: file.size, requestId, draft }),
  });
  if (!presignedRes.ok) throw new Error(await readError(presignedRes, "获取上传地址失败"));
  const { uploadUrl, originalKey, imageUrl, thumbUrl = "", headers } = await presignedRes.json();
  if (draft && (!headers?.["x-amz-server-side-encryption-customer-key"] || !imageUrl.startsWith("/api/work-media/"))) {
    throw new Error("私有上传尚未就绪，未发送文件");
  }

  try {
    const uploadRes = await fetch(uploadUrl, {
      method: "PUT",
      redirect: "error",
      body: file,
      headers: {
        "Content-Type": file.type,
        "Cache-Control": draft ? "private, no-store" : IMMUTABLE_CACHE_CONTROL,
        ...headers,
      },
    });
    if (!uploadRes.ok) throw new Error(isVideo ? "上传视频失败" : "上传原图失败");

    const processRes = await fetch("/api/upload/process", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout?.(90000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ originalKey, requestId, draft }),
    });
    if (!processRes.ok) {
      throw new Error(await readError(processRes, isVideo ? "视频校验失败" : "生成缩略图失败"));
    }

    const data = await processRes.json();
    if (draft && (data.imageUrl !== imageUrl || data.thumbUrl !== thumbUrl)) {
      throw new Error("上传结果与私有素材不匹配，请重试");
    }
    return {
      duration: await duration,
      imageUrl: data.imageUrl,
      thumbUrl: data.thumbUrl,
      size: file.size,
      mediaType: isVideo ? "video" : "image",
      fileName: file.name.replace(/\.[^.]+$/, ""),
      originalFileName: file.name,
    };
  } catch (error) {
    await cleanupUploadedFiles([{ imageUrl, thumbUrl }]);
    if (error instanceof TypeError) throw new Error("上传未完成，请检查网络和存储服务的跨域设置后重试");
    throw error;
  }
}
