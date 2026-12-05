"use client";

import { useEffect } from "react";

const trackedPaths = new Set<string>();

export default function VisitTracker() {
  useEffect(() => {
    const path = window.location.pathname;
    const dedupeKey = `visit_tracked:${path}`;
    if (trackedPaths.has(path)) return;
    try {
      if (sessionStorage.getItem(dedupeKey)) return;
      sessionStorage.setItem(dedupeKey, "1");
    } catch {}
    trackedPaths.add(path);

    let referrer = "";
    try {
      const source = new URL(document.referrer);
      if (source.protocol === "http:" || source.protocol === "https:") referrer = source.origin;
    } catch {}

    fetch("/api/visits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path, referrer }),
      keepalive: true,
    }).catch(() => {});
  }, []);

  return null;
}
