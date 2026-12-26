"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent } from "react";
import ThemeToggle from "@/components/theme-toggle";
import WorkDetailGallery from "@/components/work-detail-gallery";
import WorkJournal from "@/components/work-journal";
import { gallerySelection, posterFor, commaList, type WorkDraft, type WorkAsset } from "@/lib/work-content";
import { browseProjects, hasProject, readBrowse, rememberBrowse, type BrowseState } from "@/lib/portfolio-browse";
import type { HomeWork } from "@/lib/types";
import "./work-showcase.css";

const pad = (n: number) => String(n).padStart(2, "0");

export function WorkIcon({ icon, size = 18 }: {
  icon: "back" | "next" | "down" | "zoom" | "play" | "grid" | "plus" | "minus" | "left" | "right";
  size?: number;
}) {
  const paths = {
    back: "M20 12H4m7-7-7 7 7 7",
    next: "M4 12h16m-7-7 7 7-7 7",
    down: "M12 4v16m-7-7 7 7 7-7",
    zoom: "M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4",
    play: "M6 4v16l13-8z",
    grid: "M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z",
    plus: "M4 12h16M12 4v16",
    minus: "M4 12h16",
    left: "m15 5-7 7 7 7",
    right: "m9 5 7 7-7 7",
  };
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill={icon === "play" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[icon]} />
    </svg>
  );
}

function Thumb({ asset, src, selected, onPick, index, initial }: {
  asset: WorkAsset;
  src: string;
  selected: boolean;
  onPick: () => void;
  index: number;
  initial: boolean;
}) {
  const ref = useRef<HTMLAnchorElement>(null);
  const [nearby, setNearby] = useState(initial);
  useEffect(() => {
    if (selected || nearby || !ref.current) return;
    if (!window.IntersectionObserver) {
      const frame = requestAnimationFrame(() => setNearby(true));
      return () => cancelAnimationFrame(frame);
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setNearby(true);
        observer.disconnect();
      }
    }, { rootMargin: "0px 42px" });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [selected, nearby]);
  return (
    <MediaTrigger
      ref={ref}
      href={asset.imageUrl}
      className="folio-thumb"
      aria-pressed={selected}
      aria-label={`选择第 ${index + 1} 项${asset.mediaType === "video" ? "视频" : "图片"} ${asset.caption}`}
      onActivate={onPick}
    >
      {(nearby || selected) && <Image src={src} alt="" fill unoptimized draggable={false} fetchPriority="low" />}
      {asset.mediaType === "video" && <span><WorkIcon icon="play" size={15} /></span>}
    </MediaTrigger>
  );
}

function MediaTrigger({ onActivate, ...link }: ComponentPropsWithRef<"a"> & {
  href: string;
  onActivate: (trigger: HTMLElement) => void;
}) {
  return (
    <a {...link} target="_blank" rel="noopener noreferrer" role="button"
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onActivate(event.currentTarget);
      }}
      onKeyDown={(event) => {
        if (event.key !== " ") return;
        event.preventDefault();
        if (!event.repeat) onActivate(event.currentTarget);
      }} />
  );
}

function GalleryArrow({ strip, direction, disabled, onStep }: {
  strip?: boolean;
  direction: -1 | 1;
  disabled?: boolean;
  onStep: (direction: -1 | 1) => void;
}) {
  const left = direction === -1;
  const label = strip ? (left ? "向左滚动缩略图" : "向右滚动缩略图") : (left ? "上一张主图" : "下一张主图");
  return (
    <button type="button" className={strip ? "folio-scroll" : "folio-step"} aria-label={label}
      data-side={left ? "left" : "right"} disabled={disabled} onClick={() => onStep(direction)}>
      <WorkIcon icon={left ? "left" : "right"} size={strip ? 17 : 22} />
    </button>
  );
}

function ImageStage({ current, src, title, index, onOpen }: {
  current: WorkAsset;
  src: string;
  title: string;
  index: number;
  onOpen: (trigger: HTMLElement) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const video = current.mediaType === "video";
  return (
    <>
      <MediaTrigger
        href={current.imageUrl}
        className={video ? "folio-open" : "folio-open cursor-zoom-in"}
        aria-label={`${video ? "播放" : "查看"}${title}第 ${index + 1} 个媒体`}
        aria-haspopup="dialog"
        onActivate={onOpen}
      >
        {!failed && (
          <Image key={retry} src={src} alt={current.alt || current.caption || title} fill
            unoptimized loading="eager" fetchPriority="high" draggable={false} onError={() => setFailed(true)} />
        )}
        {failed && !video && <span>预览加载失败，点击查看原图</span>}
        <span className={video ? "folio-play" : "folio-zoom"}>
          <WorkIcon icon={video ? "play" : "zoom"} size={video ? 28 : 18} />
        </span>
      </MediaTrigger>
      {failed && !video && (
        <button type="button" className="folio-retry" onClick={() => { setFailed(false); setRetry((i) => i + 1); }}>
          重试加载
        </button>
      )}
    </>
  );
}

function Intro({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const characters = Array.from(text);
  const summary = characters.slice(0, 105).join("").split("\n").slice(0, 3).join("\n");
  const long = summary !== text;
  return (
    <div className="folio-intro">
      <p>{open || !long ? text : summary.trimEnd() + "…"}</p>
      {long && <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收起简介" : "展开完整简介"}</button>}
    </div>
  );
}

export interface PreviewFocus {
  noteId?: string;
  mediaId?: string;
}

interface ShowcaseProps {
  id: string;
  content: WorkDraft;
  projects: HomeWork[];
  preview?: boolean;
  focus?: PreviewFocus;
  onExitPreview?: () => void;
}

export default function WorkShowcase({ id, content, projects, preview = false, focus, onExitPreview }: ShowcaseProps) {
  const [browse, setBrowse] = useState<BrowseState | null>(null);
  const [selection, setSelection] = useState("");
  const [all, setAll] = useState(false);
  const [jump, setJump] = useState<PreviewFocus>();
  const strip = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState<"fit" | "start" | "middle" | "end" | null>(null);
  const scrollable = edge !== null && edge !== "fit";
  const { gallery, hero, video } = gallerySelection(content);
  const picks = gallery.filter((asset) => asset.featured || asset.id === hero?.id);
  const choice = picks.length > 1 && picks.length < gallery.length;
  const shown = choice && !all ? picks : gallery;
  const current = shown.find((asset) => asset.id === selection) ?? hero;
  const index = gallery.indexOf(current);
  const group = browse ? browseProjects(projects, browse.tag, browse.sort) : projects;
  const position = group.findIndex((project) => hasProject(project, id));
  const project = group[position];
  const next = group.length > 1 && position >= 0 ? group[(position + 1) % group.length] : undefined;
  const tags = commaList(content.tags);
  const software = commaList([...content.software, content.softwareCustom].join(","));
  const noteCount = content.notes.length;
  const slide = (asset: WorkAsset) => ({
    id: asset.id, image_url: asset.imageUrl, thumb_url: posterFor(asset, content),
    media_type: asset.mediaType, alt: asset.alt, caption: asset.caption,
  });

  useEffect(() => {
    if (preview) return;
    const state = readBrowse();
    if (!state || state.destination !== id) return;
    const frame = requestAnimationFrame(() => setBrowse(state));
    return () => cancelAnimationFrame(frame);
  }, [id, preview]);

  useEffect(() => {
    if (!preview || focus?.mediaId === undefined) return;
    const frame = requestAnimationFrame(() => {
      setAll(Boolean(focus.mediaId));
      setSelection(focus.mediaId ?? "");
    });
    return () => cancelAnimationFrame(frame);
  }, [preview, focus]);

  useEffect(() => {
    const row = strip.current;
    const frame = row?.parentElement;
    if (!row || !frame) return;
    const measure = () => {
      const remaining = row.scrollWidth - row.clientWidth - row.scrollLeft;
      if (row.scrollWidth <= frame.clientWidth + 1) setEdge("fit");
      else if (row.scrollLeft <= 1) setEdge("start");
      else setEdge(remaining <= 1 ? "end" : "middle");
    };
    const observer = new ResizeObserver(() => {
      const target = row.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (target) {
        const left = target.offsetLeft - (row.clientWidth - target.clientWidth) / 2;
        row.scrollTo({ left, behavior: "instant" });
      }
      measure();
    });
    observer.observe(row);
    row.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      row.removeEventListener("scroll", measure);
    };
  }, [current?.id, all, shown.length]);

  function stepMedia(direction: -1 | 1) {
    const to = (shown.indexOf(current) + direction + shown.length) % shown.length;
    setSelection(shown[to].id);
  }

  function scrollThumbs(direction: -1 | 1) {
    const row = strip.current;
    if (!row) return;
    const overlap = Math.min(row.firstElementChild?.clientWidth ?? 0, row.clientWidth / 2);
    row.scrollBy({
      left: direction * (row.clientWidth - overlap),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }

  function follow(destination: string) {
    if (!preview) rememberBrowse(browse ? { ...browse, destination } : null);
  }

  function keySelect(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const buttons = event.currentTarget.querySelectorAll<HTMLElement>(".folio-thumb");
    const from = Array.from(buttons).indexOf(event.target as HTMLElement);
    const to = event.key === "Home" ? 0 : event.key === "End" ? shown.length - 1
      : Math.max(0, Math.min(shown.length - 1, from + (event.key === "ArrowRight" ? 1 : -1)));
    buttons[to]?.focus({ preventScroll: true });
    setSelection(shown[to].id);
  }

  const back = preview ? (
    <button type="button" className="folio-back" onClick={onExitPreview}><WorkIcon icon="back" />返回编辑</button>
  ) : (
    <Link className="folio-back" prefetch={false} href="/#works" onClick={() => follow("works")}>
      <WorkIcon icon="back" />返回作品集
    </Link>
  );

  return (
    <article className="folio" data-work-showcase>
      <div className="folio-top">
        <nav className="folio-nav" aria-label="作品导航">
          {back}
          <span className="folio-brand font-display">TZH<span>.</span></span>
          <ThemeToggle flat />
        </nav>
      </div>
      <WorkDetailGallery workTitle={content.title} images={gallery.map(slide)}>
        {(open) => (
          <div className="folio-body">
            <section className="folio-main">
              <header className="folio-heading">
                <div className="folio-kicker">
                  {position >= 0 ? `${pad(position + 1)} / ${pad(group.length)}` : "WORK"}
                  {tags[0] && <span>{tags[0]}</span>}
                </div>
                <h1 className="font-display">{content.title || (preview ? "未命名作品" : "")}</h1>
                {content.subtitle && <p className="folio-subtitle font-display">{content.subtitle}</p>}
                {project?.versions && project.versions.length > 1 && (
                  <div className="folio-variants" aria-label="系列版本">
                    {project.versions.map((v) => (
                      <Link key={v.id} href={`/work/${v.id}`} aria-current={id === v.id ? "page" : undefined}
                        prefetch={false} target={preview ? "_blank" : undefined} onClick={() => follow(v.id)}>
                        {v.label}
                      </Link>
                    ))}
                  </div>
                )}
              </header>
              <figure className="folio-gallery" data-wide={Boolean(project?.versions?.length)}>
                {current ? (
                  <div className="folio-image" data-work-hero>
                    <ImageStage key={current.id + current.thumbUrl} current={current} src={posterFor(current, content)}
                      title={content.title} index={index} onOpen={(trigger) => open(index, trigger)} />
                    {shown.length > 1 && edge !== null && (
                      <>
                        <GalleryArrow direction={-1} onStep={stepMedia} />
                        <GalleryArrow direction={1} onStep={stepMedia} />
                      </>
                    )}
                  </div>
                ) : preview && <div className="folio-image folio-empty">选择图片或视频后，这里会显示首图</div>}
                {gallery.length > 1 && (
                  <div className="folio-rail">
                    <div className="folio-strip">
                      {scrollable && <GalleryArrow strip direction={-1} disabled={edge === "start"} onStep={scrollThumbs} />}
                      <div ref={strip} className="folio-thumbs" role="group" aria-label="切换作品视图" onKeyDown={keySelect}>
                        {shown.map((asset, slot) => (
                          <Thumb key={asset.id} asset={asset} src={posterFor(asset, content)} selected={asset.id === current.id}
                            index={gallery.indexOf(asset)} initial={slot < 4} onPick={() => setSelection(asset.id)} />
                        ))}
                      </div>
                      {scrollable && <GalleryArrow strip direction={1} disabled={edge === "end"} onStep={scrollThumbs} />}
                    </div>
                    {choice && (
                      <button type="button" className="folio-all" aria-expanded={all}
                        onClick={() => { setAll(!all); if (all) setSelection(""); }}>
                        <WorkIcon icon="grid" size={15} />{all ? "只看重点" : `全部 ${gallery.length}`}
                      </button>
                    )}
                  </div>
                )}
                {current && (current.caption || gallery.length > 1) && (
                  <figcaption aria-live="polite">
                    {gallery.length > 1 && <span><b>{pad(index + 1)}</b> / {pad(gallery.length)}</span>}
                    {current.caption}
                  </figcaption>
                )}
              </figure>
              <div className="folio-info">
                {content.contribution && <p className="folio-credit"><span>本人负责</span>{content.contribution}</p>}
                {content.description && <Intro text={content.description} />}
                {(video || noteCount > 0) && (
                  <div className="folio-actions">
                    {video && <MediaTrigger href={video.imageUrl} aria-haspopup="dialog"
                      onActivate={(trigger) => open(gallery.indexOf(video), trigger)}>
                      <WorkIcon icon="play" size={16} />{content.videoLabel}
                      {video.duration > 0 && <span>· {Math.max(1, Math.round(video.duration))} 秒</span>}
                    </MediaTrigger>}
                    {noteCount > 0 && <button type="button" onClick={() => setJump({ noteId: content.notes[0].id })}>
                      制作笔记<WorkIcon icon="down" size={16} />
                    </button>}
                  </div>
                )}
                {(content.workDate || software.length > 0 || tags.length > 1) && (
                  <div className="folio-meta">
                    {content.workDate && <span>{content.workDate}</span>}
                    {software.length > 0 && <span>{software.join(" / ")}</span>}
                    {tags.length > 1 && <span>{tags.slice(1).join(" · ")}</span>}
                  </div>
                )}
              </div>
            </section>
            {noteCount > 0 && (
              <WorkJournal workId={id} content={content} preview={preview} jump={jump} focus={focus}
                open={(index, trigger, items) => open(index, trigger, items.map(slide))} />
            )}
            <footer className="folio-footer">
              {back}
              {next && (
                <Link className="folio-next" href={`/work/${next.id}`} prefetch={false}
                  target={preview ? "_blank" : undefined} onClick={() => follow(next.id)}>
                  <Image src={next.thumb_url} alt="" unoptimized width={88} height={68} loading="lazy" />
                  <span><small>下一件作品</small><strong>{next.title}</strong></span>
                  <WorkIcon icon="next" size={22} />
                </Link>
              )}
            </footer>
          </div>
        )}
      </WorkDetailGallery>
    </article>
  );
}
