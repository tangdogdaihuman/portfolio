"use client";

import type { MouseEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { setResolvedTheme, useResolvedTheme } from "@/lib/theme-client";

const sunIcon = (
  <>
    <circle cx="12" cy="12" r="4.2" />
    <line x1="12" y1="2.5" x2="12" y2="5" />
    <line x1="12" y1="19" x2="12" y2="21.5" />
    <line x1="2.5" y1="12" x2="5" y2="12" />
    <line x1="19" y1="12" x2="21.5" y2="12" />
    <line x1="5.2" y1="5.2" x2="6.9" y2="6.9" />
    <line x1="17.1" y1="17.1" x2="18.8" y2="18.8" />
    <line x1="5.2" y1="18.8" x2="6.9" y2="17.1" />
    <line x1="17.1" y1="6.9" x2="18.8" y2="5.2" />
  </>
);

const moonIcon = (
  <path d="M20.4 14.2A8.4 8.4 0 0 1 9.8 3.6a8.4 8.4 0 1 0 10.6 10.6Z" />
);

function clearTransitionStyles() {
  const root = document.documentElement;
  root.classList.remove("vt-theme");
  root.style.removeProperty("--vt-x");
  root.style.removeProperty("--vt-y");
}

export default function ThemeToggle({ className = "", flat = false }: { className?: string; flat?: boolean }) {
  const theme = useResolvedTheme();
  const [animated, setAnimated] = useState(false);
  const active = useRef<{ next: "light" | "dark"; transition?: ViewTransition } | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setAnimated(true));
    return () => {
      cancelAnimationFrame(frame);
      if (active.current) {
        active.current.transition?.skipTransition();
        active.current = null;
        clearTransitionStyles();
      }
    };
  }, []);

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    const root = document.documentElement;
    const previous = active.current;
    const dark = previous ? previous.next === "dark" : root.classList.contains("dark");
    const next = dark ? "light" : "dark";
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (previous || !document.startViewTransition || reduced) {
      if (previous) {
        active.current = null;
        previous.transition?.skipTransition();
        clearTransitionStyles();
      }
      setResolvedTheme(next);
      return;
    }

    const pending: NonNullable<typeof active.current> = { next };
    active.current = pending;
    const rect = event.currentTarget.getBoundingClientRect();
    root.style.setProperty("--vt-x", `${event.detail ? event.clientX : rect.left + rect.width / 2}px`);
    root.style.setProperty("--vt-y", `${event.detail ? event.clientY : rect.top + rect.height / 2}px`);
    root.classList.add("vt-theme");
    let applied = false;
    const finish = () => {
      if (active.current !== pending) return;
      active.current = null;
      clearTransitionStyles();
      if (!applied) setResolvedTheme(next);
    };
    try {
      const transition = document.startViewTransition(() => {
        if (active.current !== pending) return;
        setResolvedTheme(next);
        applied = true;
      });
      pending.transition = transition;
      void Promise.allSettled([transition.ready, transition.updateCallbackDone, transition.finished]).then(finish);
    } catch {
      finish();
    }
  };

  const light = theme === "light";
  const iconClass = `pointer-events-none absolute inset-0 m-auto h-4 w-4 ${
    animated
      ? "transition-[opacity,rotate,scale] duration-[400ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
      : ""
  }`;

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={light ? "切换为深色模式" : "切换为浅色模式"}
      aria-pressed={theme === "dark"}
      data-theme-toggle
      data-hover
      className={`${flat ? "chip" : "glass-chip"} relative inline-flex h-10 w-10 items-center justify-center overflow-hidden rounded-full text-text transition-transform duration-300 hover:scale-105 active:scale-95 ${className}`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`${iconClass} ${light ? "rotate-0 scale-100 opacity-100" : "-rotate-[70deg] scale-[0.6] opacity-0"}`}
      >
        {sunIcon}
      </svg>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`${iconClass} ${light ? "rotate-[70deg] scale-[0.6] opacity-0" : "rotate-0 scale-100 opacity-100"}`}
      >
        {moonIcon}
      </svg>
    </button>
  );
}
