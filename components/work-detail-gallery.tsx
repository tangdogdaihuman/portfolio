"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { animate, LazyMotion, m, useMotionValue, useReducedMotion, type PanInfo } from "framer-motion";
import { loadMotionFeatures } from "@/components/motion-features";

interface GalleryImage {
  id: string;
  image_url: string;
  thumb_url?: string;
  media_type?: string;
}

const SWIPE_OFFSET_THRESHOLD = 68;
const SWIPE_VELOCITY_THRESHOLD = 520;
const SWIPE_SPRING = { type: "spring" as const, stiffness: 320, damping: 32, mass: 0.7 };

export default function WorkDetailGallery({
  workTitle,
  images,
}: {
  workTitle: string;
  images: GalleryImage[];
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [readyMap, setReadyMap] = useState<Record<string, true>>({});
  const [requestedImages, setRequestedImages] = useState<ReadonlySet<string>>(() => new Set());
  const [viewerWidth, setViewerWidth] = useState(0);
  const dragRef = useRef<{ sx: number; sy: number; px: number; py: number } | null>(null);
  const touchPanRef = useRef<{ x: number; y: number } | null>(null);
  const pinchRef = useRef<{
    distance: number;
    startZoom: number;
    centerX: number;
    centerY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const triggerRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const openerIndexRef = useRef<number | null>(null);
  const navigationRef = useRef<symbol | null>(null);
  const viewerFrameRef = useRef<HTMLDivElement>(null);
  const trackX = useMotionValue(0);
  const reduceMotion = useReducedMotion();

  const isOpen = openIndex !== null;
  const activeImage = openIndex !== null ? images[openIndex] : null;
  const activeIsVideo = activeImage?.media_type === "video";
  const prevImage = openIndex !== null && openIndex > 0 ? images[openIndex - 1] : null;
  const nextImage = openIndex !== null && openIndex < images.length - 1 ? images[openIndex + 1] : null;
  const slideItems = [
    prevImage ? { image: prevImage, index: (openIndex ?? 0) - 1 } : null,
    activeImage && openIndex !== null ? { image: activeImage, index: openIndex } : null,
    nextImage ? { image: nextImage, index: (openIndex ?? 0) + 1 } : null,
  ].filter((item): item is { image: GalleryImage; index: number } => item !== null);
  const activeSlideOffset = prevImage ? 1 : 0;
  const trackBaseX = -viewerWidth * activeSlideOffset;

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const markReady = useCallback((key: string) => {
    setReadyMap((current) => (current[key] ? current : { ...current, [key]: true }));
  }, []);

  useEffect(() => {
    const deferredImages = new Map<Element, string>();
    images.forEach((image, index) => {
      const trigger = triggerRefs.current[index];
      if (index > 0 && image.media_type !== "video" && trigger) {
        deferredImages.set(trigger, image.id || String(index));
      }
    });
    if (!deferredImages.size) return;

    if (typeof IntersectionObserver === "undefined") {
      const frame = requestAnimationFrame(() => {
        setRequestedImages((current) => new Set([...current, ...deferredImages.values()]));
      });
      return () => cancelAnimationFrame(frame);
    }

    const observer = new IntersectionObserver((entries) => {
      const nearbyImages: string[] = [];
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const key = deferredImages.get(entry.target);
        if (key !== undefined) nearbyImages.push(key);
        observer.unobserve(entry.target);
      }
      if (nearbyImages.length) {
        setRequestedImages((current) => new Set([...current, ...nearbyImages]));
      }
    }, { rootMargin: "450px 0px" });

    deferredImages.forEach((_, trigger) => observer.observe(trigger));
    return () => observer.disconnect();
  }, [images]);

  const setZoomSafe = useCallback((value: number) => {
    const nextZoom = Math.min(5, Math.max(1, value));
    if (nextZoom === 1) {
      resetView();
      return;
    }
    setZoom(nextZoom);
  }, [resetView]);

  const calcDistance = (
    a: { clientX: number; clientY: number },
    b: { clientX: number; clientY: number }
  ) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

  const calcMidpoint = (
    a: { clientX: number; clientY: number },
    b: { clientX: number; clientY: number }
  ) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });

  const navigate = useCallback(async (direction: -1 | 1) => {
    if (openIndex === null || navigationRef.current) return;
    const targetIndex = openIndex + direction;
    if (targetIndex < 0 || targetIndex >= images.length) return;

    const navigation = Symbol();
    navigationRef.current = navigation;
    if (viewerWidth > 0 && !reduceMotion) {
      await animate(trackX, trackBaseX - direction * viewerWidth, SWIPE_SPRING);
    }
    if (navigationRef.current !== navigation) return;
    navigationRef.current = null;
    setOpenIndex(targetIndex);
    resetView();
  }, [images.length, openIndex, reduceMotion, resetView, trackBaseX, trackX, viewerWidth]);

  const handleSwipeByDrag = useCallback(async (info: PanInfo) => {
    if (zoom > 1 || viewerWidth === 0 || navigationRef.current) return;
    const offsetX = info.offset.x;
    const velocityX = info.velocity.x;
    const hitOffset = Math.abs(offsetX) >= SWIPE_OFFSET_THRESHOLD;
    const hitVelocity = Math.abs(velocityX) >= SWIPE_VELOCITY_THRESHOLD;
    if (!hitOffset && !hitVelocity) {
      await animate(trackX, trackBaseX, SWIPE_SPRING);
      return;
    }

    if ((offsetX < 0 || velocityX < -SWIPE_VELOCITY_THRESHOLD) && nextImage) {
      await navigate(1);
      return;
    }

    if ((offsetX > 0 || velocityX > SWIPE_VELOCITY_THRESHOLD) && prevImage) {
      await navigate(-1);
      return;
    }

    await animate(trackX, trackBaseX, SWIPE_SPRING);
  }, [navigate, nextImage, prevImage, trackBaseX, trackX, viewerWidth, zoom]);

  const closeViewer = useCallback(() => {
    const restoreIndex = openerIndexRef.current;
    navigationRef.current = null;
    trackX.stop();
    setOpenIndex(null);
    resetView();
    if (restoreIndex !== null) {
      requestAnimationFrame(() => {
        triggerRefs.current[restoreIndex]?.focus();
      });
    }
  }, [resetView, trackX]);

  const openViewer = useCallback((index: number) => {
    openerIndexRef.current = index;
    setOpenIndex(index);
    resetView();
  }, [resetView]);

  useEffect(() => {
    if (openIndex === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeViewer();
      if (!(event.target instanceof HTMLVideoElement)) {
        if (event.key === "ArrowRight") void navigate(1);
        if (event.key === "ArrowLeft") void navigate(-1);
      }
      if (event.key === "Tab") {
        const dialog = closeButtonRef.current?.closest('[role="dialog"]');
        if (!dialog) return;
        const focusable = dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input, select, textarea, video[controls], [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (!dialog.contains(active)) {
          event.preventDefault();
          first.focus();
          return;
        }
        if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        } else if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [openIndex, closeViewer, navigate]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => closeButtonRef.current?.focus());
    return () => {
      document.body.style.overflow = prevOverflow;
      cancelAnimationFrame(frame);
    };
  }, [isOpen]);

  useEffect(() => {
    const viewer = viewerFrameRef.current;
    if (!viewer || !isOpen) return;

    const updateWidth = () => {
      setViewerWidth(viewer.getBoundingClientRect().width);
    };

    updateWidth();
    const resizeObserver = new ResizeObserver(updateWidth);
    resizeObserver.observe(viewer);

    return () => {
      resizeObserver.disconnect();
    };
  }, [isOpen]);

  useEffect(() => {
    if (openIndex === null) return;
    trackX.set(trackBaseX);
  }, [openIndex, trackBaseX, trackX]);

  return (
    <LazyMotion features={loadMotionFeatures}>
      <noscript>
        <style>{".gallery-thumbnail-placeholder { display: none; } .gallery-thumbnail { opacity: 1; transform: none; scale: 1; }"}</style>
      </noscript>
      <div className="space-y-8 md:space-y-14">
        {images.map((image, index) => {
          const imageKey = image.id || String(index);
          const isReady = Boolean(readyMap[imageKey]);
          const isVideo = image.media_type === "video";
          const isFirst = index === 0;
          const thumbnailAlt = `${workTitle} ${index + 1}`;
          const thumbnail = {
            src: image.thumb_url || image.image_url,
            width: 2400,
            height: 3000,
            unoptimized: true,
          };

          return (
            <figure key={imageKey} className="group">
              <button
                ref={(element) => { triggerRefs.current[index] = element; }}
                type="button"
                onClick={() => openViewer(index)}
                tabIndex={activeImage ? -1 : 0}
                aria-label={`查看${workTitle}第 ${index + 1} 个媒体`}
                className="relative block w-full cursor-zoom-in overflow-hidden rounded-[24px] border border-border/60 bg-surface/40 transition-colors duration-500 group-hover:border-accent/40"
              >
                {isVideo ? (
                  <video
                    src={`${image.image_url}#t=0.5`}
                    poster={image.thumb_url !== image.image_url ? image.thumb_url : undefined}
                    playsInline
                    muted
                    preload="metadata"
                    className="w-full h-auto"
                    onLoadedMetadata={() => markReady(imageKey)}
                  />
                ) : (
                  <>
                    {isFirst || requestedImages.has(imageKey) ? (
                      <>
                        {!isReady && <span className="gallery-thumbnail-placeholder skeleton absolute inset-0" aria-hidden="true" />}
                        <Image
                          {...thumbnail}
                          alt={thumbnailAlt}
                          ref={(element) => {
                            if (element?.complete && element.naturalWidth > 0) {
                              requestAnimationFrame(() => markReady(imageKey));
                            }
                          }}
                          className={`gallery-thumbnail relative w-full h-auto object-contain transition-[opacity,transform] duration-700 ease-out ${isReady ? "opacity-100 scale-100" : "opacity-0 scale-[1.015]"}`}
                          preload={isFirst}
                          onLoad={() => markReady(imageKey)}
                          onError={() => markReady(imageKey)}
                        />
                      </>
                    ) : (
                      <span className="gallery-thumbnail-placeholder block aspect-[4/5]" aria-hidden="true" />
                    )}
                    {!isFirst && (
                      <noscript>
                        <Image {...thumbnail} alt={thumbnailAlt} loading="lazy" className="w-full h-auto object-contain" />
                      </noscript>
                    )}
                  </>
                )}
              </button>
              <figcaption className="meta-label mt-3.5 flex items-baseline justify-between">
                <span>
                  <span className="text-accent">{String(index + 1).padStart(2, "0")}</span>
                  <span className="text-text-muted/50"> / {String(images.length).padStart(2, "0")}</span>
                </span>
                <span className="hidden transition-colors duration-300 group-hover:text-accent sm:inline">
                  {isVideo ? "视频 · 点击播放" : "点击放大查看"}
                </span>
              </figcaption>
            </figure>
          );
        })}
      </div>

      {activeImage && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${workTitle} 图片查看器`}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-[var(--scrim)] backdrop-blur-xl"
          onClick={closeViewer}
        >
          <button
            ref={closeButtonRef}
            onClick={(event) => {
              event.stopPropagation();
              closeViewer();
            }}
            className="glass-strong absolute right-5 top-5 z-20 inline-flex h-11 w-11 items-center justify-center rounded-full text-text-muted transition-colors duration-300 hover:text-accent-strong"
            aria-label="关闭大图"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>

          {images.length > 1 && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                void navigate(-1);
              }}
              className="glass-strong absolute left-2 top-1/2 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-text-muted transition-colors duration-300 hover:text-accent-strong aria-disabled:opacity-40 md:left-4"
              aria-label="上一张"
              aria-disabled={!prevImage}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1"><polyline points="15 18 9 12 15 6" /></svg>
            </button>
          )}

          {images.length > 1 && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                void navigate(1);
              }}
              className="glass-strong absolute right-2 top-1/2 z-20 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-text-muted transition-colors duration-300 hover:text-accent-strong aria-disabled:opacity-40 md:right-4"
              aria-label="下一张"
              aria-disabled={!nextImage}
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1"><polyline points="9 18 15 12 9 6" /></svg>
            </button>
          )}

          {!activeIsVideo && (
            <div className="glass-chip meta-label absolute left-5 top-6 z-20 rounded-full px-4 py-2.5">
              双指缩放/平移 · 单指滑动切图
            </div>
          )}

          <div
            ref={viewerFrameRef}
            data-gallery-viewer
            className="relative w-[97vw] h-[97vh] overflow-hidden"
            onClick={(event) => event.stopPropagation()}
          >
            <m.div
              data-gallery-track
              drag={zoom > 1 || slideItems.length <= 1 ? false : "x"}
              dragConstraints={{
                left: trackBaseX - (nextImage ? viewerWidth : 0),
                right: trackBaseX + (prevImage ? viewerWidth : 0),
              }}
              dragElastic={0.08}
              dragMomentum={false}
              onDragEnd={(_, info) => { void handleSwipeByDrag(info); }}
              style={{ x: trackX, touchAction: zoom > 1 ? "none" : "pan-y" }}
              className="flex h-full"
            >
              {slideItems.map(({ image, index }) => {
                const isActive = index === openIndex;

                return (
                  <div
                    key={image.id || index}
                    data-gallery-slide={index}
                    aria-hidden={!isActive}
                    className="flex h-full w-[97vw] shrink-0 items-center justify-center"
                  >
                    {image.media_type === "video" ? (
                      isActive && (
                        <video
                          src={image.image_url}
                          poster={image.thumb_url !== image.image_url ? image.thumb_url : undefined}
                          controls
                          playsInline
                          className="max-w-[97vw] max-h-[97vh] object-contain select-none"
                        />
                      )
                    ) : (
                      <Image
                        src={image.image_url}
                        alt={workTitle}
                        width={2400}
                        height={3000}
                        unoptimized
                        sizes="97vw"
                        draggable={false}
                        className="max-w-[97vw] max-h-[97vh] object-contain select-none"
                      style={
                        isActive
                          ? {
                              transform: `scale(${zoom}) translate(${pan.x}px, ${pan.y}px)`,
                              cursor: zoom > 1 ? "grab" : "default",
                              touchAction: "none",
                            }
                          : { touchAction: "none" }
                      }
                      onWheel={isActive ? (event) => {
                        event.stopPropagation();
                        event.preventDefault();
                        setZoomSafe(zoom - event.deltaY * 0.001);
                      } : undefined}
                      onDoubleClick={isActive ? (event) => {
                        event.stopPropagation();
                        setZoom((currentZoom) => (currentZoom > 1 ? 1 : 2));
                        setPan({ x: 0, y: 0 });
                      } : undefined}
                      onMouseDown={isActive ? (event) => {
                        if (zoom <= 1) return;
                        event.stopPropagation();
                        event.preventDefault();
                        dragRef.current = { sx: event.clientX, sy: event.clientY, px: pan.x, py: pan.y };
                        (event.target as HTMLElement).style.cursor = "grabbing";

                        const onMove = (moveEvent: MouseEvent) => {
                          if (!dragRef.current) return;
                          setPan({
                            x: dragRef.current.px + (moveEvent.clientX - dragRef.current.sx) / zoom,
                            y: dragRef.current.py + (moveEvent.clientY - dragRef.current.sy) / zoom,
                          });
                        };

                        const onUp = () => {
                          dragRef.current = null;
                          window.removeEventListener("mousemove", onMove);
                          window.removeEventListener("mouseup", onUp);
                        };

                        window.addEventListener("mousemove", onMove);
                        window.addEventListener("mouseup", onUp);
                      } : undefined}
                      onTouchStart={isActive ? (event) => {
                        if (event.touches.length === 2) {
                          const midpoint = calcMidpoint(event.touches[0], event.touches[1]);
                          pinchRef.current = {
                            distance: calcDistance(event.touches[0], event.touches[1]),
                            startZoom: zoom,
                            centerX: midpoint.x,
                            centerY: midpoint.y,
                            startPanX: pan.x,
                            startPanY: pan.y,
                          };
                          touchPanRef.current = null;
                          return;
                        }
                        if (event.touches.length !== 1 || zoom <= 1) {
                          touchPanRef.current = null;
                          return;
                        }
                        const touch = event.touches[0];
                        touchPanRef.current = { x: touch.clientX, y: touch.clientY };
                      } : undefined}
                      onTouchMove={isActive ? (event) => {
                        if (event.touches.length === 2 && pinchRef.current) {
                          event.preventDefault();
                          const nextDistance = calcDistance(event.touches[0], event.touches[1]);
                          const scaleFactor = nextDistance / pinchRef.current.distance;
                          const nextZoom = Math.min(5, Math.max(1, pinchRef.current.startZoom * scaleFactor));
                          if (nextZoom === 1) {
                            resetView();
                            return;
                          }
                          const midpoint = calcMidpoint(event.touches[0], event.touches[1]);
                          setZoom(nextZoom);
                          setPan({
                            x: pinchRef.current.startPanX + (midpoint.x - pinchRef.current.centerX) / nextZoom,
                            y: pinchRef.current.startPanY + (midpoint.y - pinchRef.current.centerY) / nextZoom,
                          });
                          return;
                        }
                        if (event.touches.length !== 1 || zoom <= 1 || !touchPanRef.current) return;
                        event.preventDefault();
                        const touch = event.touches[0];
                        const prev = touchPanRef.current;
                        setPan((currentPan) => ({
                          x: currentPan.x + (touch.clientX - prev.x) / zoom,
                          y: currentPan.y + (touch.clientY - prev.y) / zoom,
                        }));
                        touchPanRef.current = { x: touch.clientX, y: touch.clientY };
                      } : undefined}
                      onTouchEnd={isActive ? (event) => {
                        if (pinchRef.current && event.touches.length < 2) {
                          pinchRef.current = null;
                          const remainingTouch = event.touches[0];
                          touchPanRef.current = remainingTouch && zoom > 1
                            ? { x: remainingTouch.clientX, y: remainingTouch.clientY }
                            : null;
                        }
                        if (event.touches.length === 0) {
                          touchPanRef.current = null;
                        }
                      } : undefined}
                      onClick={(event) => event.stopPropagation()}
                    />
                    )}
                  </div>
                );
              })}
            </m.div>
          </div>

          {!activeIsVideo && (
          <div className="glass-strong absolute bottom-16 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full p-1.5">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setZoomSafe(zoom - 0.25);
              }}
              className="h-10 w-10 rounded-full text-lg text-text-muted transition-colors duration-300 hover:text-accent-strong"
              aria-label="缩小"
            >
              −
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                resetView();
              }}
              className="h-10 rounded-full px-4 text-[0.65rem] uppercase tracking-[0.15em] text-text-muted transition-colors duration-300 hover:text-accent-strong"
            >
              重置
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setZoomSafe(zoom + 0.25);
              }}
              className="h-10 w-10 rounded-full text-lg text-text-muted transition-colors duration-300 hover:text-accent-strong"
              aria-label="放大"
            >
              +
            </button>
          </div>
          )}

          {openIndex !== null && images.length > 1 && (
            <div className="meta-label absolute bottom-7 left-1/2 -translate-x-1/2">
              <span className="text-accent">{String(openIndex + 1).padStart(2, "0")}</span>
              <span className="text-text-muted/50"> / {String(images.length).padStart(2, "0")}</span>
            </div>
          )}
        </div>
      )}
    </LazyMotion>
  );
}
