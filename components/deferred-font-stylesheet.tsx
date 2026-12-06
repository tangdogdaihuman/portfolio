"use client";

import { useEffect } from "react";
import displayGlyphs from "@/app/fonts/noto-serif-sc-display.json";

const FULL_STYLESHEET = "https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400..800&display=swap";

export default function DeferredFontStylesheet({ text }: { text: string }) {
  const needsFullFont = [...text].some((character) => /\p{Script=Han}/u.test(character) && !displayGlyphs.includes(character));

  useEffect(() => {
    if (!needsFullFont || document.querySelector('link[data-deferred-font="noto-serif-sc"]')) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = FULL_STYLESHEET;
    link.setAttribute("data-deferred-font", "noto-serif-sc");
    document.head.appendChild(link);
  }, [needsFullFont]);

  return null;
}
