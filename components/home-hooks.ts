import { useCallback, useEffect, useRef, useState } from "react";
import type { HomeWork, Section } from "@/lib/types";

const WORKS_REFRESH_MIN_INTERVAL = 30000;
const META_REFRESH_MIN_INTERVAL = 600000;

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
    if (worksRefreshInFlightRef.current) return;
    if (!options?.force && now - lastWorksRefreshAtRef.current < WORKS_REFRESH_MIN_INTERVAL) return;
    worksRefreshInFlightRef.current = true;
    if (worksRef.current.length === 0) setLoadingWorks(true);
    const fetchMeta = Boolean(options?.force) || now - lastMetaRefreshAtRef.current >= META_REFRESH_MIN_INTERVAL;

    if (fetchMeta && !metaRefreshInFlightRef.current) {
      metaRefreshInFlightRef.current = true;
      void Promise.all([fetch("/api/intro"), fetch("/api/detail-sections")])
        .then(async ([introRes, sectionsRes]) => {
          if (!introRes.ok || !sectionsRes.ok) return;
          const [introData, nextSections] = await Promise.all([
            introRes.json() as Promise<{ content?: string; tagline?: string }>,
            sectionsRes.json() as Promise<Section[]>,
          ]);
          setIntro(introData.content || "");
          setTagline((introData.tagline || "").trim() || defaultTagline);
          setDetailSections(nextSections);
          setExpandedSection((current) => {
            if (current === null || nextSections.some((section) => section.id === current)) return current;
            return nextSections[0]?.id;
          });
          lastMetaRefreshAtRef.current = Date.now();
        })
        .catch(() => undefined)
        .finally(() => {
          metaRefreshInFlightRef.current = false;
        });
    }

    try {
      const worksRes = await fetch("/api/works");
      if (!worksRes.ok) throw new Error("refresh failed");

      const nextWorks = (await worksRes.json()) as HomeWork[];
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
