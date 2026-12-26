"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

const trackedPaths = new Set<string>();
let previousPath = "";

function landingOrigin() {
  if (!document.referrer) return "";
  try {
    const source = new URL(document.referrer);
    if (source.protocol === "http:" || source.protocol === "https:") return source.origin;
  } catch {}
  return "";
}

async function track(path: string) {
  const internal = previousPath && previousPath !== path;
  previousPath = path;
  if (trackedPaths.has(path)) return;

  const key = `visit_tracked:${path}`;
  let pending: string | null = null;
  try { pending = sessionStorage.getItem(key); } catch {}
  if (pending === "1") return;
  const eventId = pending || window.crypto.randomUUID?.();
  try { if (eventId) sessionStorage.setItem(key, eventId); } catch {}
  trackedPaths.add(path);
  const referrer = internal ? window.location.origin : landingOrigin();
  try {
    const response = await fetch("/api/visits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, referrer, eventId }),
      keepalive: true,
    });
    if (response.ok) {
      try { sessionStorage.setItem(key, "1"); } catch {}
      return;
    }
  } catch {}
  trackedPaths.delete(path);
}

export default function VisitTracker() {
  const path = usePathname();
  useEffect(() => {
    if (path !== "/" && !path.startsWith("/work/")) return;
    const onVisible = () => {
      if (document.visibilityState !== "visible" || window.location.pathname !== path) return;
      document.removeEventListener("visibilitychange", onVisible);
      void track(path);
    };
    document.addEventListener("visibilitychange", onVisible);
    onVisible();
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [path]);

  return null;
}
