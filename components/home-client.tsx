"use client";

import Image from "next/image";
import Link from "next/link";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  AnimatePresence,
  LazyMotion,
  MotionConfig,
  m,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionValue,
} from "framer-motion";
import type { HomeWork } from "@/lib/types";
import { getDocumentDownloadUrl } from "@/lib/document-downloads";
import { isVideoUrl } from "@/lib/upload-policy";
import ThemeToggle from "@/components/theme-toggle";
import DeferredFontStylesheet from "@/components/deferred-font-stylesheet";
import HomeNavOptics from "@/components/home-nav-optics";
import { EASE_OUT, SPRING_SOFT, Reveal } from "@/components/reveal";
import { useActiveHomeSection, useHomeDataRefresh, usePortfolioBrowse } from "@/components/home-hooks";
import { browseProjects, type SortMode } from "@/lib/portfolio-browse";
import { loadMotionFeatures } from "@/components/motion-features";

const DEFAULT_TAGLINE = "Hard Surface / Stylized Character / Game Art";

function subscribeCoarsePointer(callback: () => void) {
  const mq = window.matchMedia("(pointer: coarse)");
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
}

function getCoarsePointerSnapshot() {
  return window.matchMedia("(pointer: coarse)").matches;
}

function useCoarsePointer() {
  return useSyncExternalStore(subscribeCoarsePointer, getCoarsePointerSnapshot, () => false);
}

const SORT_OPTIONS: Array<{ value: SortMode; label: string }> = [
  { value: "default", label: "精选" },
  { value: "newest", label: "最新" },
  { value: "oldest", label: "最早" },
];

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const hex = entity[1]?.toLowerCase() === "x";
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return HTML_ENTITY_MAP[entity.toLowerCase()] ?? match;
  });
}

function htmlToSafeText(html: string): string {
  const stripped = html
    .replace(/<\s*(script|style|iframe|object|embed|form|svg|math)[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\s*\/\s*p\s*>/gi, "\n")
    .replace(/<\s*p[^>]*>/gi, "")
    .replace(/<\s*(strong|b)\s*>/gi, "**")
    .replace(/<\s*\/\s*(strong|b)\s*>/gi, "**")
    .replace(/<\s*(em|i|u)\s*>/gi, "")
    .replace(/<\s*\/\s*(em|i|u)\s*>/gi, "")
    .replace(/<[^>]+>/g, "");
  return decodeHtmlEntities(stripped);
}

function renderBoldContent(text: string) {
  if (!text) return null;
  const safeText = htmlToSafeText(text);
  return safeText.split(/(\*\*.*?\*\*)/g).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={i} className="text-text font-medium">{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

const SiteNav = memo(function SiteNav({
  worksCount,
  sectionsCount,
  showAbout,
}: {
  worksCount: number;
  sectionsCount: number;
  showAbout: boolean;
}) {
  const [open, setOpen] = useState(false);
  const navRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const active = useActiveHomeSection(worksCount, sectionsCount);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const links: Array<{ id: "works" | "about" | "contact"; label: string }> = [
    { id: "works", label: "作品" },
    { id: "about", label: "关于" },
    { id: "contact", label: "联系" },
  ];
  const visibleLinks = links.filter((link) => showAbout || link.id !== "about");

  return (
    <header className="fixed top-4 left-1/2 z-[70] w-[calc(100%-2rem)] max-w-[42rem] -translate-x-1/2">
      <HomeNavOptics navRef={navRef} />
      <nav
        ref={navRef}
        aria-label="主导航"
        className="home-glass-nav flex items-center justify-between gap-2 rounded-full py-1.5 pl-5 pr-1.5"
      >
        <span aria-hidden="true" className="home-glass-rain"><i /><i /><i /></span>
        <a href="#" data-hover className="relative font-display text-[0.95rem] tracking-wide text-text">
          TZH<span className="text-accent">.</span>
        </a>
        <div className="home-nav-segments absolute left-1/2 hidden -translate-x-1/2 items-center gap-0.5 rounded-full p-0.5 md:flex">
          {visibleLinks.map((link) => (
            <a
              key={link.id}
              href={`#${link.id}`}
              aria-current={active === link.id ? "location" : undefined}
              data-hover
              className="home-nav-link relative inline-flex min-h-9 items-center rounded-full px-4 text-[0.79rem] font-medium tracking-[0.12em] transition-colors"
            >
              {active === link.id && (
                <m.span
                  layoutId="nav-bubble"
                  transition={SPRING_SOFT}
                  className="home-nav-selected absolute inset-0 rounded-full"
                />
              )}
              <span className="relative">{link.label}</span>
            </a>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle flat className="home-glass-icon" />
          <button
            ref={menuButtonRef}
            type="button"
            aria-label={open ? "关闭导航菜单" : "打开导航菜单"}
            aria-expanded={open}
            aria-controls={open ? "home-mobile-navigation" : undefined}
            onClick={() => setOpen((value) => !value)}
            className="home-glass-icon chip inline-flex h-11 w-11 items-center justify-center rounded-full text-text md:hidden"
          >
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              {open ? (
                <>
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </>
              ) : (
                <>
                  <line x1="4" y1="8" x2="20" y2="8" />
                  <line x1="4" y1="16" x2="20" y2="16" />
                </>
              )}
            </svg>
          </button>
        </div>
      </nav>
      <AnimatePresence>
        {open && (
          <m.nav
            id="home-mobile-navigation"
            aria-label="移动导航"
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.35, ease: EASE_OUT }}
            className="home-control-surface mt-2 rounded-3xl p-2 md:hidden"
          >
            {visibleLinks.map((link) => (
              <a
                key={link.id}
                href={`#${link.id}`}
                aria-current={active === link.id ? "location" : undefined}
                onClick={() => setOpen(false)}
                className={`block rounded-2xl px-4 py-3.5 text-sm transition-colors ${
                  active === link.id ? "home-nav-selected text-text" : "home-nav-link"
                }`}
              >
                {link.label}
              </a>
            ))}
          </m.nav>
        )}
      </AnimatePresence>
    </header>
  );
});

function WorkThumbImage({ work, priority }: { work: HomeWork; priority: boolean }) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [readyUrl, setReadyUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const ready = readyUrl === work.thumb_url;

  useEffect(() => {
    const image = imageRef.current;
    if (image?.complete && image.naturalWidth > 0) {
      const frame = requestAnimationFrame(() => setReadyUrl(work.thumb_url));
      return () => cancelAnimationFrame(frame);
    }
  }, [work.thumb_url]);

  if (failedUrl === work.thumb_url) {
    return (
      <span className="flex aspect-[4/3] items-center justify-center px-5 text-center text-sm text-text-muted">
        预览加载失败，点击查看作品
      </span>
    );
  }

  return (
    <Image
      ref={imageRef}
      src={work.thumb_url}
      alt={work.title}
      width={1200}
      height={1500}
      unoptimized
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      sizes="(max-width: 768px) 92vw, (max-width: 1280px) 58vw, 44vw"
      className={`block h-auto w-full object-cover transition-opacity duration-700 ${
        ready ? "opacity-100" : "opacity-0"
      }`}
      onLoad={(event) => {
        if (event.currentTarget.naturalWidth > 0) setReadyUrl(work.thumb_url);
      }}
      onError={() => setFailedUrl(work.thumb_url)}
    />
  );
}

function WorkCard({ work, index, priority, rememberCard }: {
  work: HomeWork;
  index: number;
  priority: boolean;
  rememberCard: (card: HTMLAnchorElement, id: string) => void;
}) {
  return (
    <article className="group relative" data-work-card={work.id}>
      <div className="relative overflow-hidden rounded-[6px] border border-border/60 bg-surface/40 shadow-[0_18px_50px_-24px_rgba(0,0,0,0.45)] transition-[border-color,box-shadow] duration-500 group-hover:border-accent/35 group-hover:shadow-[0_28px_70px_-24px_color-mix(in_srgb,var(--color-accent)_35%,transparent)]">
        <div className="overflow-hidden">
          <div className="transition-transform duration-[1.1s] ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.05]">
            <WorkThumbImage work={work} priority={priority} />
          </div>
        </div>
        <span aria-hidden="true" className="meta-label pointer-events-none absolute left-3 top-3 rounded bg-black/55 px-2 py-1 text-[0.68rem] tracking-[0.2em] text-white!">
          №&nbsp;{String(index + 1).padStart(2, "0")}
        </span>
        {((work.versions?.length ?? 0) > 1 || work.has_video || work.has_notes) && (
          <span className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap gap-3 rounded-md bg-black/75 px-3 py-1.5 text-xs font-medium text-white transition-opacity group-hover:md:opacity-0">
            {work.versions && work.versions.length > 1 && <span>{work.versions.length} 个版本</span>}
            {work.has_video && <span>▶ {work.video_duration ? `${Math.round(work.video_duration)} 秒` : "动态演示"}</span>}
            {work.has_notes && <span>制作笔记</span>}
          </span>
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-black/0 to-transparent opacity-0 transition-opacity duration-500 group-hover:opacity-100"
        />
        <div aria-hidden="true" className="work-card-hover pointer-events-none absolute inset-x-4 bottom-4">
          <div className="panel-strong flex translate-y-3 items-center justify-between gap-3 rounded-[6px] px-4 py-3 opacity-0 transition-[transform,opacity] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:translate-y-0 group-hover:opacity-100">
            <span className="truncate text-sm font-medium text-text">{work.title}</span>
            <span className="meta-label shrink-0 text-text-muted!">查看 ↗</span>
          </div>
        </div>
        {work.pinned && (
          <span className="chip absolute right-3 top-3 rounded-full px-3 py-1.5 text-[0.58rem] font-medium tracking-[0.2em] text-accent-strong">
            FEATURED
          </span>
        )}
      </div>
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2 px-1">
        <h3 className="font-display min-w-0 text-[clamp(1.4rem,2.6vw,2.2rem)] font-extrabold leading-tight text-text transition-colors [overflow-wrap:anywhere] group-hover:text-accent-strong">
          <Link
            href={`/work/${work.id}`}
            data-work-id={work.id}
            prefetch={false}
            onClick={(event) => {
              if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) rememberCard(event.currentTarget, work.id);
            }}
            data-cursor="查看"
            className="after:absolute after:inset-0 after:z-10 after:rounded-[6px] focus-visible:after:outline-2 focus-visible:after:outline-accent"
            aria-label={work.title}
            aria-describedby={`work-info-${work.id}`}
          >
            {work.title}
          </Link>
        </h3>
        <div id={`work-info-${work.id}`} className="meta-label flex min-w-0 flex-wrap items-baseline gap-3 pb-1 [overflow-wrap:anywhere]">
          {work.tags.slice(0, 1).map((tag) => (
            <span key={tag}>{tag}</span>
          ))}
          {work.work_date && <span>{work.work_date}</span>}
        </div>
      </div>
    </article>
  );
}

function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setVisible(window.scrollY > window.innerHeight * 0.9);
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  const scrollTop = () => {
    if (window.__lenis) {
      window.__lenis.scrollTo(0, { duration: 1.4 });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  return (
    <AnimatePresence>
      {visible && (
        <m.button
          initial={{ opacity: 0, y: 18, scale: 0.85 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.9 }}
          transition={SPRING_SOFT}
          type="button"
          onClick={scrollTop}
          aria-label="回到顶部"
          data-hover
          className="panel-strong fixed bottom-6 right-6 z-[60] inline-flex h-11 w-11 items-center justify-center rounded-full text-text transition-transform duration-300 hover:scale-105 active:scale-95"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="18 15 12 9 6 15" />
          </svg>
        </m.button>
      )}
    </AnimatePresence>
  );
}

const WALL_NEAR_TILES = 24;
const WALL_FAR_TILES = 36;

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

function wallStride(len: number) {
  for (const stride of [5, 7, 11, 13]) {
    if (gcd(stride, len) === 1) return stride;
  }
  return 1;
}

function wallTiles(pool: HomeWork[], count: number, offset: number) {
  const stride = wallStride(pool.length);
  return Array.from({ length: count }, (_, i) => pool[(i * stride + offset) % pool.length]);
}

function subscribeNever() {
  return () => {};
}

function HeroWorkWall({ works, progress, coarse }: { works: HomeWork[]; progress: MotionValue<number>; coarse: boolean }) {
  const mounted = useSyncExternalStore(subscribeNever, () => true, () => false);
  const pool = useMemo(() => works.filter((work) => work.thumb_url && !isVideoUrl(work.thumb_url)), [works]);
  const near = useMemo(() => wallTiles(pool, WALL_NEAR_TILES, 0), [pool]);
  const far = useMemo(() => wallTiles(pool, WALL_FAR_TILES, 2), [pool]);
  const nearY = useTransform(progress, [0, 1], [0, -340]);
  const farY = useTransform(progress, [0, 1], [0, -60]);
  const nearScale = useTransform(progress, [0, 1], [1, 1.14]);
  const farScale = useTransform(progress, [0, 1], [1, 1.05]);
  const nearRotate = useTransform(progress, [0, 1], [0, -2.5]);
  const wallFade = useTransform(progress, [0, 1], [1, 0.3]);

  if (pool.length === 0) return null;

  return (
    <div aria-hidden="true" className="wall-stage">
      {mounted && !coarse && (
        <m.div style={{ y: farY, scale: farScale, opacity: wallFade }} className="absolute inset-0">
          <div className="wall-layer wall-layer-far">
            <div className="wall-drift-far grid h-full grid-cols-6 content-start gap-2.5">
              {far.map((work, i) => (
                <Image
                  key={`far-${i}`}
                  src={work.thumb_url}
                  alt=""
                  width={600}
                  height={800}
                  unoptimized
                  loading="lazy"
                  sizes="(max-width: 767px) 34vw, 14vw"
                  className="aspect-[3/4] h-auto w-full rounded-[4px] border border-border object-cover shadow-[0_14px_40px_-18px_rgba(0,0,0,0.55)]"
                />
              ))}
            </div>
          </div>
        </m.div>
      )}
      <m.div style={{ y: nearY, scale: nearScale, rotate: nearRotate, opacity: wallFade }} className="absolute inset-0">
        <div className="wall-layer">
          <div className="wall-drift grid h-full grid-cols-3 content-start gap-2 md:grid-cols-4 md:gap-3">
            {near.map((work, i) => (
              <Image
                key={`near-${i}`}
                src={work.thumb_url}
                alt=""
                width={600}
                height={800}
                unoptimized
                loading={i < 4 ? "eager" : "lazy"}
                sizes="(max-width: 767px) 34vw, 19vw"
                className="aspect-[3/4] h-auto w-full rounded-[4px] border border-border object-cover shadow-[0_18px_50px_-20px_rgba(0,0,0,0.6)]"
              />
            ))}
          </div>
        </div>
      </m.div>
      <div className="wall-scrim" />
    </div>
  );
}

export default function HomeClient({
  initialIntro,
  initialTagline,
  initialWorks,
  initialSections,
  initialLoadError,
}: {
  initialIntro: string;
  initialTagline: string;
  initialWorks: HomeWork[];
  initialSections: { id: string; title: string; content: string }[];
  initialLoadError: boolean;
}) {
  const {
    intro,
    tagline,
    detailSections,
    loadError,
    loadingWorks,
    expandedSection,
    setExpandedSection,
    works,
    refreshData,
  } = useHomeDataRefresh({
    initialIntro,
    initialTagline,
    initialWorks,
    initialSections,
    initialLoadError,
    defaultTagline: DEFAULT_TAGLINE,
  });

  const { activeTag, setActiveTag, sortMode, setSortMode, animateGrid, rememberCard } = usePortfolioBrowse(works);
  const [heroTitleSettled, setHeroTitleSettled] = useState(false);
  const heroRef = useRef<HTMLDivElement>(null);
  const isCoarsePointer = useCoarsePointer();

  const tags = useMemo(() => [...new Set(works.flatMap((w) => w.tags))], [works]);
  const sorted = useMemo(() => browseProjects(works, activeTag, sortMode), [works, activeTag, sortMode]);

  const { scrollYProgress } = useScroll({ target: heroRef, offset: ["start start", "end start"] });
  const reduceMotion = useReducedMotion();
  const zeroProgress = useMotionValue(0);
  const heroProgress = reduceMotion ? zeroProgress : scrollYProgress;
  const heroOpacity = useTransform(heroProgress, [0, 0.55], [1, 0]);
  const heroScale = useTransform(heroProgress, [0, 0.55], [1, 0.94]);
  const heroBlur = useTransform(heroProgress, [0, 0.55], [0, 10]);
  const heroFilter = useTransform(heroBlur, (v) => `blur(${v}px)`);

  const introLines = useMemo(() => intro.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 6), [intro]);
  const showAbout = introLines.length > 0 || detailSections.length > 0;

  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={loadMotionFeatures}>
        <DeferredFontStylesheet text={detailSections.map(({ title }) => title).join("")} />
        <SiteNav worksCount={works.length} sectionsCount={detailSections.length} showAbout={showAbout} />

        <main className="relative">
          <section ref={heroRef} className="relative flex min-h-svh flex-col justify-center overflow-hidden px-5 md:px-12">
            <HeroWorkWall works={works} progress={heroProgress} coarse={isCoarsePointer} />
            <m.div
              style={isCoarsePointer ? { opacity: heroOpacity } : { opacity: heroOpacity, scale: heroScale, filter: heroFilter }}
              className="relative z-10 w-full"
            >
              <div className="meta-label flex items-center justify-between gap-4 border-b border-border/50 pb-4">
                <m.span
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.7, delay: 0.15, ease: EASE_OUT }}
                >
                  CG Artist Portfolio
                </m.span>
                <m.span
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.7, delay: 0.25, ease: EASE_OUT }}
                  className="chip rounded-full px-3.5 py-1.5"
                >
                  {String(works.length).padStart(2, "0")} Works — {new Date().getFullYear()}
                </m.span>
              </div>

              <h1
                className={`hero-title mt-10 md:mt-14 ${heroTitleSettled ? "" : "is-revealing"}`}
                aria-label="唐子航 Tang Zihang"
              >
                <span className={`block ${heroTitleSettled ? "" : "overflow-hidden"}`}>
                  <m.span
                    initial={{ y: "108%" }}
                    animate={{ y: 0 }}
                    transition={{ duration: 1.1, delay: 0.3, ease: EASE_OUT }}
                    className="hero-title-line font-display-sc block text-[clamp(4.4rem,16vw,12.5rem)] font-extrabold leading-[0.98] tracking-[-0.02em] text-text"
                  >
                    唐子航
                  </m.span>
                </span>
                <span className={`mt-1 block ${heroTitleSettled ? "" : "overflow-hidden"}`}>
                  <m.span
                    initial={{ y: "108%" }}
                    animate={{ y: 0 }}
                    transition={{ duration: 1.1, delay: 0.42, ease: EASE_OUT }}
                    onAnimationComplete={() => setHeroTitleSettled(true)}
                    className="hero-title-line font-display block text-[clamp(2.6rem,9.5vw,7.2rem)] uppercase leading-[1.02] tracking-[0.01em] text-text"
                  >
                    Tang <span className="text-accent">Zihang</span>
                  </m.span>
                </span>
              </h1>

              <m.p
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.8, delay: 0.62, ease: EASE_OUT }}
                className="meta-label mt-7 tracking-[0.3em]! text-accent-strong!"
              >
                {tagline}
              </m.p>

              <div className="mt-10 flex flex-wrap items-center gap-3">
                <m.a
                  href="#works"
                  data-hover
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.8, delay: 0.95, ease: EASE_OUT }}
                  className="inline-flex min-h-12 items-center gap-2.5 rounded-full bg-accent px-7 text-[0.78rem] font-medium tracking-[0.14em] text-on-accent shadow-[0_14px_36px_-10px_color-mix(in_srgb,var(--color-accent)_55%,transparent)] transition-[transform,box-shadow] duration-400 hover:scale-[1.03] hover:shadow-[0_18px_44px_-10px_color-mix(in_srgb,var(--color-accent)_70%,transparent)] active:scale-[0.98]"
                >
                  浏览作品
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="5" y1="12" x2="19" y2="12" />
                    <polyline points="12 5 19 12 12 19" />
                  </svg>
                </m.a>
                <m.a
                  href="#contact"
                  data-hover
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.8, delay: 0.95, ease: EASE_OUT }}
                  className="home-control-surface inline-flex min-h-12 items-center rounded-full px-7 text-[0.78rem] font-medium tracking-[0.14em] text-text transition-transform duration-400 hover:scale-[1.03] active:scale-[0.98]"
                >
                  联系我
                </m.a>
              </div>

            </m.div>

            <m.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 1, delay: 1.4 }}
              className="absolute bottom-7 left-1/2 z-10 -translate-x-1/2"
            >
              <m.div style={{ opacity: heroOpacity }} className="flex flex-col items-center gap-3">
                <span className="meta-label">Scroll</span>
                <span className="relative block h-9 w-px overflow-hidden bg-border">
                  <span className="scroll-cue-dot absolute left-0 top-0 block h-2 w-px bg-text" />
                </span>
              </m.div>
            </m.div>
          </section>

          <div
            aria-hidden="true"
            className="relative overflow-hidden border-y border-border/50 py-4 md:py-5"
            style={{ background: "color-mix(in srgb, var(--theme-bg) 78%, transparent)" }}
          >
            <div className="animate-marquee inline-flex whitespace-nowrap will-change-transform">
              {[0, 1].map((dup) => (
                <span key={dup} className="inline-flex items-center">
                  {[
                    { text: "HARD SURFACE", outline: false },
                    { text: "硬表面建模", outline: true },
                    { text: "STYLIZED CHARACTER", outline: true },
                    { text: "风格化角色", outline: false },
                    { text: "GAME ART", outline: true },
                    { text: "游戏美术", outline: false },
                    { text: "3D ARTIST", outline: false },
                    { text: "三维艺术家", outline: true },
                  ].map((item) => (
                    <span key={item.text} className="inline-flex items-center">
                      <span
                        className="font-display mx-9 text-[clamp(1.35rem,3.4vw,2.6rem)] uppercase leading-none tracking-[0.03em]"
                        style={
                          item.outline
                            ? { color: "transparent", WebkitTextStroke: "1px var(--color-text-muted)" }
                            : { color: "var(--color-text)" }
                        }
                      >
                        {item.text}
                      </span>
                      <span className="text-[0.7rem] text-accent">●</span>
                    </span>
                  ))}
                </span>
              ))}
            </div>
          </div>

          <section id="works" tabIndex={-1} className="relative mx-auto max-w-[90rem] scroll-mt-20 px-5 pb-20 pt-7 md:px-8 md:pt-24">
            <Reveal>
              <div className="flex items-end justify-between gap-6">
                <div>
                  <p className="meta-label">01 / Selected Works</p>
                  <h2 className="font-display mt-3 font-extrabold text-[clamp(2.8rem,8vw,6.4rem)] leading-none text-text">作品集</h2>
                </div>
                <p className="meta-label chip hidden rounded-full px-3.5 py-1.5 md:block">
                  {String(sorted.length).padStart(2, "0")} / {String(works.length).padStart(2, "0")} 件
                </p>
              </div>
            </Reveal>

            {works.length > 0 && (
              <m.div
                initial={{ opacity: 0, y: 28 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-60px" }}
                transition={{ duration: 0.85, delay: 0.08, ease: EASE_OUT }}
                className="home-control-surface relative z-40 mt-5 flex flex-wrap items-center gap-2 rounded-[24px] p-2 md:mt-9 md:rounded-full"
              >
                  <div role="group" aria-label="作品分类" className="flex min-w-0 flex-wrap items-center gap-1.5 [overflow-wrap:anywhere]">
                    <button
                      type="button"
                      onClick={() => setActiveTag(null)}
                      aria-pressed={activeTag === null}
                      data-hover
                      className={`min-h-10 rounded-full px-4 text-[0.72rem] tracking-[0.1em] transition-colors duration-300 ${
                        activeTag === null
                          ? "bg-accent/15 text-accent-strong shadow-[inset_0_0_0_0.5px_color-mix(in_srgb,var(--color-accent)_45%,transparent)]"
                          : "text-text-muted hover:text-text"
                      }`}
                    >
                      全部
                    </button>
                    {tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => setActiveTag(activeTag === tag ? null : tag)}
                        aria-pressed={activeTag === tag}
                        data-hover
                        className={`min-h-10 rounded-full px-4 text-[0.72rem] tracking-[0.1em] transition-colors duration-300 ${
                          activeTag === tag
                            ? "bg-accent/15 text-accent-strong shadow-[inset_0_0_0_0.5px_color-mix(in_srgb,var(--color-accent)_45%,transparent)]"
                            : "text-text-muted hover:text-text"
                        }`}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                  <span className="flex-1" />
                  <div role="group" aria-label="作品排序" className="chip relative flex rounded-full p-1">
                    {SORT_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={sortMode === option.value}
                        onClick={() => setSortMode(option.value)}
                        data-hover
                        className={`relative min-h-9 rounded-full px-4 text-[0.7rem] tracking-[0.1em] transition-colors duration-300 ${
                          sortMode === option.value ? "text-text" : "text-text-muted hover:text-text"
                        }`}
                      >
                        {sortMode === option.value && (
                          <m.span
                            layoutId="sort-bubble"
                            transition={SPRING_SOFT}
                            className="absolute inset-0 rounded-full border border-accent/40 bg-accent/12"
                          />
                        )}
                        <span className="relative">{option.label}</span>
                      </button>
                    ))}
                  </div>
              </m.div>
            )}

            <div className="mt-10 md:mt-14" aria-live="polite">
              {loadError && works.length > 0 && (
                <div className="panel mb-8 flex flex-wrap items-center justify-between gap-4 rounded-[20px] px-6 py-4">
                  <p className="meta-label tracking-[0.2em]! text-text-muted">内容更新失败，当前显示的是上次加载的结果</p>
                  <button
                    type="button"
                    onClick={() => refreshData({ force: true })}
                    data-hover
                    className="inline-flex min-h-10 items-center rounded-full border border-accent/40 px-5 text-[0.7rem] tracking-[0.12em] text-accent-strong transition-colors duration-300 hover:bg-accent/10"
                  >
                    重新加载
                  </button>
                </div>
              )}
              {loadingWorks ? (
                <div className="grid grid-cols-1 gap-x-8 gap-y-12 md:grid-cols-12" aria-hidden="true">
                  {[8, 4, 7, 5].map((span, i) => (
                    <div key={i} className={span >= 8 ? "md:col-span-8" : span >= 7 ? "md:col-span-7" : span >= 5 ? "md:col-span-5" : "md:col-span-4"}>
                      <div className="skeleton h-72 rounded-[6px] md:h-96" />
                      <div className="skeleton mt-4 h-3 w-1/2 rounded-full" />
                    </div>
                  ))}
                </div>
              ) : works.length === 0 ? (
                <div className="panel rounded-[10px] px-8 py-20 text-center">
                  <p className="meta-label tracking-[0.3em]!">
                    {loadError ? "内容暂时加载失败" : "作品集还没有公开作品"}
                  </p>
                  {loadError && (
                    <button
                      type="button"
                      onClick={() => refreshData({ force: true })}
                      data-hover
                      className="mt-6 inline-flex min-h-11 items-center rounded-full bg-accent px-6 text-[0.75rem] font-medium tracking-[0.12em] text-white transition-transform duration-300 hover:scale-[1.03] active:scale-[0.98]"
                    >
                      重试加载
                    </button>
                  )}
                </div>
              ) : sorted.length === 0 ? (
                <div className="panel rounded-[10px] px-8 py-20 text-center">
                  <p className="meta-label tracking-[0.3em]!">「{activeTag}」下还没有作品</p>
                  <button
                    type="button"
                    onClick={() => setActiveTag(null)}
                    data-hover
                    className="mt-6 inline-flex min-h-11 items-center rounded-full border border-accent/40 px-6 text-[0.72rem] tracking-[0.12em] text-accent-strong transition-colors duration-300 hover:bg-accent/10"
                  >
                    查看全部作品
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-x-8 gap-y-12 md:grid-cols-12 md:gap-y-24">
                  {sorted.map((work, i) => {
                    const weight = work.size_weight ?? 1;
                    const span = weight >= 1.5 ? 8 : weight >= 1 ? 7 : 5;
                    const spanClass = span >= 8 ? "md:col-span-8" : span >= 7 ? "md:col-span-7" : "md:col-span-5";
                    return (
                      <m.div
                        key={work.id}
                        layout={animateGrid && !reduceMotion && !isCoarsePointer}
                        initial={false}
                        transition={{ duration: 0.45, ease: EASE_OUT }}
                        className={`${spanClass} ${i % 3 === 1 ? "md:mt-20" : i % 3 === 2 ? "md:mt-8" : ""}`}
                      >
                        <WorkCard work={work} index={i} priority={i < 3} rememberCard={rememberCard} />
                      </m.div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {showAbout && (
            <section id="about" tabIndex={-1} className="relative mx-auto max-w-[90rem] scroll-mt-28 px-5 pb-24 md:px-8">
              <Reveal>
                <p className="meta-label">02 / About</p>
                <h2 className="font-display mt-3 font-extrabold text-[clamp(2.8rem,8vw,6.4rem)] leading-none text-text">关于我</h2>
              </Reveal>
              {introLines.length > 0 && (
                <Reveal delay={0.06}>
                  <div className="panel mt-10 max-w-3xl rounded-[10px] px-6 py-5 md:px-8 md:py-6">
                    <div className="space-y-3 border-l-2 border-accent/40 pl-5 md:pl-6">
                      {introLines.map((line, i) => (
                        <p key={`${i}-${line}`} className="text-base leading-[1.9] text-text-muted md:text-lg">
                          {line}
                        </p>
                      ))}
                    </div>
                  </div>
                </Reveal>
              )}
              <div className="mt-10 max-w-4xl space-y-4">
                {detailSections.map((section, i) => {
                  const isOpen = expandedSection === section.id;
                  return (
                    <m.div
                      key={section.id}
                      initial={{ opacity: 0, y: 28 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true, margin: "-60px" }}
                      transition={{ duration: 0.85, delay: i * 0.05, ease: EASE_OUT }}
                      className={`panel overflow-hidden rounded-[28px] transition-[border-color] duration-500 ${
                        isOpen ? "border-accent/35!" : ""
                      }`}
                    >
                        <button
                          type="button"
                          onClick={() => setExpandedSection(isOpen ? null : section.id)}
                          aria-expanded={isOpen}
                          aria-controls={`about-panel-${section.id}`}
                          data-hover
                          className="flex w-full items-center justify-between gap-4 px-6 py-6 text-left md:px-9 md:py-7"
                        >
                          <span className="flex items-baseline gap-4 md:gap-5">
                            <span className="meta-label text-accent!">{String(i + 1).padStart(2, "0")}</span>
                            <span
                              className={`font-display text-xl font-extrabold transition-colors duration-300 md:text-3xl ${
                                isOpen ? "text-accent-strong" : "text-text"
                              }`}
                            >
                              {section.title}
                            </span>
                          </span>
                          <m.span
                            animate={{ rotate: isOpen ? 45 : 0 }}
                            transition={SPRING_SOFT}
                            className={`chip inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl ${
                              isOpen ? "text-accent-strong" : "text-text-muted"
                            }`}
                          >
                            +
                          </m.span>
                        </button>
                        <AnimatePresence initial={false}>
                          {isOpen && (
                            <m.div
                              id={`about-panel-${section.id}`}
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: "auto", opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.5, ease: EASE_OUT }}
                              className="overflow-hidden"
                            >
                              <div className="px-6 pb-8 md:px-9">
                                <div className="border-l-2 border-accent/40 pl-5 text-base leading-[2] text-text-muted whitespace-pre-wrap md:pl-6 md:text-lg">
                                  {renderBoldContent(section.content)}
                                </div>
                              </div>
                            </m.div>
                          )}
                        </AnimatePresence>
                    </m.div>
                  );
                })}
              </div>
            </section>
          )}

          <section id="contact" tabIndex={-1} className="relative mx-auto max-w-[90rem] scroll-mt-28 px-5 pb-20 md:px-8">
            <Reveal>
              <p className="meta-label">03 / Contact</p>
              <h2 className="font-display mt-3 font-extrabold text-[clamp(2.8rem,8vw,6.4rem)] leading-none text-text">联系我</h2>
            </Reveal>
            <Reveal delay={0.06}>
              <p className="mt-10 max-w-2xl text-base leading-[1.9] text-text-muted md:text-lg">
                有项目合作、工作机会，或任何关于 3D 艺术的想法，欢迎随时联系。
              </p>
              <a
                href="mailto:1193662756@qq.com"
                data-cursor="写信"
                className="font-display mt-8 inline-block break-all text-[clamp(1.8rem,6vw,4.2rem)] leading-[1.05] text-text transition-colors duration-300 hover:text-accent-strong"
              >
                1193662756@qq.com
              </a>
              <div className="mt-10 flex flex-wrap items-center gap-3">
                <a
                  href={getDocumentDownloadUrl("resume")}
                  download="唐子航-简历.pdf"
                  data-cursor="下载"
                  className="inline-flex min-h-12 items-center gap-2.5 rounded-full bg-accent px-7 text-[0.78rem] font-medium tracking-[0.14em] text-on-accent shadow-[0_14px_36px_-10px_color-mix(in_srgb,var(--color-accent)_55%,transparent)] transition-[transform,box-shadow] duration-400 hover:scale-[1.03] hover:shadow-[0_18px_44px_-10px_color-mix(in_srgb,var(--color-accent)_70%,transparent)] active:scale-[0.98]"
                >
                  下载简历
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                </a>
                <a
                  href={getDocumentDownloadUrl("portfolio")}
                  download="唐子航-作品集.pdf"
                  data-cursor="下载"
                  className="panel inline-flex min-h-12 items-center gap-2.5 rounded-full px-7 text-[0.78rem] font-medium tracking-[0.14em] text-text transition-transform duration-400 hover:scale-[1.03] active:scale-[0.98]"
                >
                  作品集 PDF
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                </a>
              </div>
            </Reveal>
            <div className="mt-14 grid gap-x-14 md:grid-cols-2">
              <Reveal delay={0.14}>
                <div className="border-t border-border/60 py-6 md:py-7">
                  <p className="meta-label">微信 WeChat</p>
                  <p className="font-display mt-3 text-[clamp(1.25rem,2.4vw,1.9rem)] text-text">T15918177465</p>
                </div>
              </Reveal>
              <Reveal delay={0.18}>
                <div className="border-t border-border/60 py-6 md:py-7">
                  <p className="meta-label">电话 Phone</p>
                  <a
                    href="tel:15918177465"
                    data-hover
                    className="font-display mt-3 inline-block text-[clamp(1.25rem,2.4vw,1.9rem)] text-text transition-colors duration-300 hover:text-accent-strong"
                  >
                    15918177465
                  </a>
                </div>
              </Reveal>
              <Reveal delay={0.18}>
                <div className="border-t border-border/60 py-6 md:py-7">
                  <p className="meta-label">GitHub</p>
                  <a
                    href="https://github.com/tangdogdaihuman"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-hover
                    className="group font-display mt-3 inline-flex items-baseline gap-2.5 text-[clamp(1.25rem,2.4vw,1.9rem)] text-text transition-colors duration-300 hover:text-accent-strong"
                  >
                    tangdogdaihuman
                    <span className="text-[0.6em] text-text-muted transition-all duration-300 group-hover:-translate-y-1 group-hover:translate-x-1 group-hover:text-accent">↗</span>
                  </a>
                </div>
              </Reveal>
              <Reveal delay={0.26}>
                <div className="border-t border-border/60 py-6 md:py-7">
                  <p className="meta-label">ArtStation</p>
                  <a
                    href="https://www.artstation.com/uuey7"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-hover
                    className="group font-display mt-3 inline-flex items-baseline gap-2.5 text-[clamp(1.25rem,2.4vw,1.9rem)] text-text transition-colors duration-300 hover:text-accent-strong"
                  >
                    artstation.com/uuey7
                    <span className="text-[0.6em] text-text-muted transition-all duration-300 group-hover:-translate-y-1 group-hover:translate-x-1 group-hover:text-accent">↗</span>
                  </a>
                </div>
              </Reveal>
            </div>
          </section>

          <footer className="relative overflow-hidden border-t border-border/40">
            <div className="px-5 pb-14 pt-20 text-center md:pt-28">
              <Reveal>
                <p className="font-display-sc text-[clamp(0.95rem,2vw,1.4rem)] font-bold tracking-[0.5em] text-text-muted">
                  有项目？一起创造
                </p>
              </Reveal>
              <Reveal delay={0.08}>
                <p className="font-display mt-6 text-[clamp(3.6rem,15vw,14rem)] uppercase leading-[0.92] tracking-[0.01em] text-text">
                  Let&apos;s{" "}
                  <span style={{ color: "transparent", WebkitTextStroke: "1.5px var(--color-text)" }}>
                    Build
                  </span>
                </p>
              </Reveal>
              <Reveal delay={0.16}>
                <a
                  href="mailto:1193662756@qq.com"
                  data-hover
                  className="group mt-10 inline-flex min-h-13 items-center gap-3 rounded-full border border-border px-8 py-3.5 font-mono text-[0.72rem] uppercase tracking-[0.24em] text-text transition-colors duration-300 hover:border-accent/50 hover:text-accent-strong"
                >
                  1193662756@qq.com
                  <span className="transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5">↗</span>
                </a>
              </Reveal>
            </div>
            <div className="meta-label mx-auto flex max-w-[90rem] flex-col items-center justify-between gap-2 border-t border-border/40 px-5 py-8 md:flex-row md:px-8">
              <p>&copy; {new Date().getFullYear()} 唐子航 · Tang Zihang</p>
              <p className="hidden md:block">Hard Surface · Stylized Character · Game Art</p>
              <p>All Rights Reserved</p>
            </div>
          </footer>
        </main>

        <BackToTop />
      </LazyMotion>
    </MotionConfig>
  );
}
