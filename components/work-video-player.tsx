"use client";

import { useEffect, useRef, useState } from "react";

export default function WorkVideoPlayer({ src, poster }: { src: string; poster?: string }) {
  const player = useRef<HTMLVideoElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"waiting" | "slow" | "ready" | "failed">("waiting");

  useEffect(() => {
    const video = player.current;
    return () => { video?.pause(); };
  }, [attempt]);

  useEffect(() => {
    if (status !== "waiting") return;
    const timer = window.setTimeout(() => setStatus("slow"), 10000);
    return () => window.clearTimeout(timer);
  }, [status, attempt]);

  return (
    <div className="relative flex h-[min(78dvh,60vw)] min-h-48 w-[96vw] items-center justify-center overflow-hidden rounded-lg bg-black text-white">
      <video
        ref={player}
        key={attempt}
        controls
        playsInline
        autoPlay
        src={src}
        poster={poster}
        className="h-full w-full object-contain"
        onCanPlay={() => setStatus("ready")}
        onPlaying={() => setStatus("ready")}
        onWaiting={() => setStatus("waiting")}
        onError={() => setStatus("failed")}
      />
      {status !== "ready" && (
        <div className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center">
          <div className="inline-flex max-w-[75%] flex-wrap items-center justify-center gap-3 rounded-xl bg-black/80 px-4 py-3 text-sm">
            <span role="status">
              {status === "failed" ? "视频加载失败" : status === "slow" ? "加载较慢，可继续等待" : "正在加载视频…"}
            </span>
            {status !== "waiting" && (
              <button
                type="button"
                onClick={() => { setAttempt((i) => i + 1); setStatus("waiting"); }}
                className="pointer-events-auto rounded-full bg-white px-4 py-2 text-black"
              >
                重新播放
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
