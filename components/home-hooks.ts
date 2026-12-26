import { useCallback, useEffect, useRef, useState } from "react";
import type { HomeWork, Section } from "@/lib/types";
import { readBrowse, rememberBrowse, type SortMode } from "@/lib/portfolio-browse";

const WORKS_REFRESH_MIN_INTERVAL = 30000;
const META_REFRESH_MIN_INTERVAL = 600000;

async function loadPublicData<T>(path: string): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(path, { credentials: "omit", signal: controller.signal });
    if (!response.ok) throw new Error("Refresh failed");
    return await response.json() as T;
  } finally {
    window.clearTimeout(timer);
  }
}

export function usePortfolioBrowse(works: HomeWork[]) {
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<SortMode>("default");
  const [animateGrid, setAnimateGrid] = useState(false);

  useEffect(() => {
    const saved = readBrowse();
    if (!saved || !works.length) return;
    if (!history.state?.portfolioReturn && location.hash !== "#works" && saved.destination !== "works") {
      rememberBrowse(null);
      return;
    }
    let frame = 0;
    let observer: ResizeObserver | undefined;
    const stop = () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
    const go = (y: number) => {
      if (window.__lenis) window.__lenis.scrollTo(y, { immediate: true, force: true });
      else window.scrollTo({ top: y, behavior: "instant" });
    };
    frame = requestAnimationFrame(() => {
      setActiveTag(works.some((work) => saved.tag && work.tags.includes(saved.tag)) ? saved.tag : null);
      setSortMode(saved.sort);
      frame = requestAnimationFrame(() => {
        rememberBrowse(null);
        const card = Array.from(document.querySelectorAll<HTMLElement>("[data-work-id]")).find(
          (item) => item.dataset.workId === saved.origin
        );
        if (!card) {
          go(saved.scroll);
          return;
        }
        const box = card.closest("[data-work-card]") ?? card;
        const align = () => go(window.scrollY + box.getBoundingClientRect().top - saved.offset);
        card.focus({ preventScroll: true });
        align();
        observer = new ResizeObserver(align);
        const area = document.getElementById("works");
        if (area) observer.observe(area);
      });
    });
    const timer = window.setTimeout(stop, 1800);
    const events = ["wheel", "pointerdown", "touchstart", "keydown"];
    events.forEach((event) => window.addEventListener(event, stop, { once: true, passive: true }));
    return () => {
      stop();
      window.clearTimeout(timer);
      events.forEach((event) => window.removeEventListener(event, stop));
    };
  }, [works]);

  const rememberCard = (card: HTMLAnchorElement, id: string) => {
    const box = card.closest("[data-work-card]") ?? card;
    rememberBrowse({
      tag: activeTag, sort: sortMode, origin: id, destination: id,
      scroll: window.scrollY, offset: box.getBoundingClientRect().top,
    });
    history.replaceState({ ...history.state, portfolioReturn: true }, "");
  };
  return {
    activeTag, sortMode, animateGrid, rememberCard,
    setActiveTag: (tag: string | null) => { setAnimateGrid(true); setActiveTag(tag); },
    setSortMode: (sort: SortMode) => { setAnimateGrid(true); setSortMode(sort); },
  };
}

export function useHomeDataRefresh({
  initialIntro,
  initialTagline,
  initialWorks,
  initialSections,
  initialLoadError,
  defaultTagline,
}: {
  initialIntro: string;
  initialTagline: string;
  initialWorks: HomeWork[];
  initialSections: Section[];
  initialLoadError: boolean;
  defaultTagline: string;
}) {
  const [intro, setIntro] = useState(initialIntro);
  const [tagline, setTagline] = useState(initialTagline || defaultTagline);
  const [detailSections, setDetailSections] = useState<Section[]>(initialSections);
  const [loadError, setLoadError] = useState(initialLoadError);
  const [loadingWorks, setLoadingWorks] = useState(false);
  const [expandedSection, setExpandedSection] = useState<string | null | undefined>(initialSections[0]?.id);
  const [works, setWorks] = useState<HomeWork[]>(initialWorks);
  const worksRef = useRef<HomeWork[]>(initialWorks);
  const worksRefreshInFlightRef = useRef(false);
  const metaRefreshInFlightRef = useRef(false);
  const lastWorksRefreshAtRef = useRef(0);
  const lastMetaRefreshAtRef = useRef(0);

  const refreshData = useCallback(async (options?: { force?: boolean }) => {
    const now = Date.now();
    if (!options?.force && document.visibilityState !== "visible") return;
    if (worksRefreshInFlightRef.current) return;
    if (!options?.force && now - lastWorksRefreshAtRef.current < WORKS_REFRESH_MIN_INTERVAL) return;
    worksRefreshInFlightRef.current = true;
    if (worksRef.current.length === 0) setLoadingWorks(true);
    const fetchMeta = Boolean(options?.force) || now - lastMetaRefreshAtRef.current >= META_REFRESH_MIN_INTERVAL;

    if (fetchMeta && !metaRefreshInFlightRef.current) {
      metaRefreshInFlightRef.current = true;
      const intro = loadPublicData<{ content: string; tagline?: string }>("/api/intro").then((data) => {
        if (typeof data.content !== "string") throw new Error("Invalid intro");
        setIntro(data.content);
        setTagline((data.tagline || "").trim() || defaultTagline);
      });
      const sections = loadPublicData<Section[]>("/api/detail-sections").then((items) => {
        if (!Array.isArray(items)) throw new Error("Invalid sections");
        setDetailSections(items);
        setExpandedSection((current) => {
          if (current === null || items.some((section) => section.id === current)) return current;
          return items[0]?.id;
        });
      });
      void Promise.allSettled([intro, sections])
        .then((results) => {
          if (results.every((result) => result.status === "fulfilled")) lastMetaRefreshAtRef.current = Date.now();
        })
        .finally(() => {
          metaRefreshInFlightRef.current = false;
        });
    }

    try {
      const nextWorks = await loadPublicData<HomeWork[]>("/api/works");
      if (!Array.isArray(nextWorks)) throw new Error("Invalid works");
      worksRef.current = nextWorks;
      setWorks(nextWorks);
      setLoadError(false);
      lastWorksRefreshAtRef.current = Date.now();
    } catch {
      setLoadError(true);
    } finally {
      setLoadingWorks(false);
      worksRefreshInFlightRef.current = false;
    }
  }, [defaultTagline]);

  useEffect(() => { const iv = setInterval(refreshData, 300000); return () => clearInterval(iv); }, [refreshData]);

  useEffect(() => {
    if (!initialLoadError) {
      lastWorksRefreshAtRef.current = Date.now();
      lastMetaRefreshAtRef.current = Date.now();
    }
  }, [initialLoadError]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") refreshData(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshData]);

  return {
    intro,
    tagline,
    detailSections,
    loadError,
    loadingWorks,
    expandedSection,
    setExpandedSection,
    works,
    refreshData,
  };
}

export function useActiveHomeSection(worksLength: number, detailSectionLength: number) {
  const [activeSection, setActiveSection] = useState<"works" | "about" | "contact">("works");

  useEffect(() => {
    const ids = ["works", "about", "contact"] as const;
    let raf = 0;
    let lastActive: "works" | "about" | "contact" = "works";

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            lastActive = entry.target.id as "works" | "about" | "contact";
          }
        }
        setActiveSection((current) => (current === lastActive ? current : lastActive));
      },
      { rootMargin: "-40% 0px -59% 0px" }
    );

    for (const id of ids) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }

    const updateBottom = () => {
      raf = 0;
      const scrollBottom = window.scrollY + window.innerHeight;
      const docHeight = document.documentElement.scrollHeight;
      if (scrollBottom >= docHeight - 24) {
        setActiveSection((current) => (current === "contact" ? current : "contact"));
      }
    };
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(updateBottom);
    };

    updateBottom();
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      observer.disconnect();
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, [worksLength, detailSectionLength]);

  return activeSection;
}
