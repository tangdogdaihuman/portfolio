"use client";

import { useEffect, useId, useRef, type RefObject } from "react";

const DISPLACEMENT = 28;
const OPTICS_MEDIA = "(min-width: 768px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (forced-colors: none)";

function createBevelMap(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width / 2);
  canvas.height = Math.ceil(height / 2);
  const context = canvas.getContext("2d");
  if (!context) return null;

  const map = context.createImageData(canvas.width, canvas.height);
  const radius = height / 2;
  const halfSpine = Math.max(0, width / 2 - radius);
  const bevel = Math.min(12, radius * 0.5);

  for (let y = 0; y < canvas.height; y++) {
    const edgeY = (y + 0.5) * height / canvas.height - radius;
    for (let x = 0; x < canvas.width; x++) {
      const localX = (x + 0.5) * width / canvas.width - width / 2;
      const edgeX = localX - Math.max(-halfSpine, Math.min(halfSpine, localX));
      const distance = Math.hypot(edgeX, edgeY);
      const inset = radius - distance;
      const shoulder = inset > 0 ? Math.max(0, 1 - inset / bevel) : 0;
      const offset = shoulder * shoulder * (3 - 2 * shoulder) * 12;
      const strength = 255 * offset / (DISPLACEMENT * Math.max(1, distance));
      const index = (y * canvas.width + x) * 4;
      map.data[index] = 128 - edgeX * strength;
      map.data[index + 1] = 128 - edgeY * strength;
      map.data[index + 2] = 128;
      map.data[index + 3] = 255;
    }
  }

  context.putImageData(map, 0, 0);
  return canvas.toDataURL("image/png");
}

export default function HomeNavOptics({ navRef }: { navRef: RefObject<HTMLElement | null> }) {
  const filterId = useId();
  const mapRef = useRef<SVGFEImageElement>(null);

  useEffect(() => {
    const element = navRef.current;
    const image = mapRef.current;
    const filter = `url("#${filterId}")`;
    if (!element || !image || !/Chrom(?:e|ium)\//.test(navigator.userAgent) || !CSS.supports("backdrop-filter", filter)) return;

    const media = window.matchMedia(OPTICS_MEDIA);
    let frame = 0;
    let width = 0;
    let height = 0;
    let revision = 0;

    const refresh = () => {
      const current = ++revision;
      cancelAnimationFrame(frame);
      if (!media.matches) {
        element.removeAttribute("data-wet-glass");
        element.style.removeProperty("--home-nav-filter");
        return;
      }

      frame = requestAnimationFrame(async () => {
        const rect = element.getBoundingClientRect();
        if (rect.width < 1 || rect.height < 1) return;
        if (rect.width !== width || rect.height !== height) {
          const source = createBevelMap(rect.width, rect.height);
          if (!source) return;
          const preview = new Image();
          preview.src = source;
          try {
            await preview.decode();
          } catch {
            return;
          }
          if (current !== revision) return;
          width = rect.width;
          height = rect.height;
          image.setAttribute("width", String(width));
          image.setAttribute("height", String(height));
          image.setAttribute("href", source);
        }
        element.style.setProperty("--home-nav-filter", filter);
        element.setAttribute("data-wet-glass", "");
      });
    };

    const resize = new ResizeObserver(refresh);
    resize.observe(element);
    media.addEventListener("change", refresh);
    refresh();

    return () => {
      revision++;
      cancelAnimationFrame(frame);
      resize.disconnect();
      media.removeEventListener("change", refresh);
      element.removeAttribute("data-wet-glass");
      element.style.removeProperty("--home-nav-filter");
    };
  }, [filterId, navRef]);

  return (
    <svg aria-hidden="true" className="pointer-events-none absolute" width="0" height="0">
      <defs>
        <filter id={filterId} x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage ref={mapRef} preserveAspectRatio="none" result="bevel" />
          <feDisplacementMap in="SourceGraphic" in2="bevel" scale={DISPLACEMENT} xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
    </svg>
  );
}
