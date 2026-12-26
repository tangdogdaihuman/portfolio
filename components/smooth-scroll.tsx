"use client";

import { useEffect } from "react";
import type Lenis from "lenis";

declare global {
  interface Window {
    __lenis?: Lenis;
  }
}

export default function SmoothScroll() {
  useEffect(() => {
    const native = window.matchMedia("(prefers-reduced-motion: reduce), (pointer: coarse)");
    let disposed = false;
    let lenis: Lenis | undefined;

    let raf = 0;
    const loop = (time: number) => {
      if (!lenis) return;
      lenis.raf(time);
      raf = requestAnimationFrame(loop);
    };

    const onAnchorClick = (event: MouseEvent) => {
      if (!lenis) return;
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href^="#"]') : null;
      if (!anchor || (anchor.target && anchor.target !== "_self") || anchor.hasAttribute("download")) return;
      const hash = anchor.getAttribute("href");
      if (!hash || hash === "#") return;
      let target: HTMLElement | null;
      try {
        target = document.getElementById(decodeURIComponent(hash.slice(1)));
      } catch {
        return;
      }
      if (!target) return;
      event.preventDefault();
      if (window.location.hash !== hash) window.history.pushState(null, "", hash);
      target.focus({ preventScroll: true });
      lenis.scrollTo(target, { offset: -72, duration: 1.4 });
    };
    const stop = () => {
      document.removeEventListener("click", onAnchorClick);
      cancelAnimationFrame(raf);
      lenis?.destroy();
      lenis = undefined;
      window.__lenis = undefined;
    };
    const update = () => {
      if (native.matches) {
        stop();
        return;
      }
      void import("lenis").then(({ default: Lenis }) => {
        if (disposed || native.matches || lenis) return;
        lenis = new Lenis({ lerp: 0.105, smoothWheel: true });
        window.__lenis = lenis;
        raf = requestAnimationFrame(loop);
        document.addEventListener("click", onAnchorClick);
      }).catch(stop);
    };
    native.addEventListener("change", update);
    update();
    return () => {
      disposed = true;
      native.removeEventListener("change", update);
      stop();
    };
  }, []);

  return null;
}
