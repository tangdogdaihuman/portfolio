"use client";

import { useEffect } from "react";

// Keep this list in sync with the Google Fonts text subset in app/fonts/noto-serif-sc-display.woff2.
const DISPLAY_GLYPHS = "唐子航硬表面建模风格化角色游戏美术三维艺家作品集关于我联系有项目？一起创造教育经历专业技能实习迷彩白膜京乐春水年月日“”";
const FULL_STYLESHEET = "https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400..800&display=swap";

export default function DeferredFontStylesheet({ text }: { text: string }) {
  const needsFullFont = [...text].some((character) => /\p{Script=Han}/u.test(character) && !DISPLAY_GLYPHS.includes(character));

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
