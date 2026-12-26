"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import WorkVideoPlayer from "@/components/work-video-player";
import { animate, LazyMotion, m, useMotionValue, useReducedMotion, type PanInfo } from "framer-motion";
import { loadMotionFeatures } from "@/components/motion-features";

interface GalleryImage {
  id: string;
  image_url: string;
  thumb_url?: string;
  media_type?: string;
  alt?: string;
  caption?: string;
}

const SWIPE_OFFSET_THRESHOLD = 68;
const SWIPE_VELOCITY_THRESHOLD = 520;
const SWIPE_SPRING = { type: "spring" as const, stiffness: 320, damping: 32, mass: 0.7 };

function limitPan(value: number, size: number, zoom: number) {
  const limit = size * (1 - 1 / zoom) / 2;
  return Math.max(-limit, Math.min(limit, value));
}

export default function WorkDetailGallery({
  workTitle,
  images: gallery,
  children,
}: {
  workTitle: string;
  images: GalleryImage[];
  children: (open: (index: number, trigger: HTMLElement, group?: GalleryImage[]) => void) => ReactNode;
}) {
  const [group, setGroup] = useState<GalleryImage[] | null>(null);
  const images = group ?? gallery;
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [failedOriginal, setFailedOriginal] = useState<string>();
  const [retry, setRetry] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [{ width: viewerWidth, height: viewerHeight }, setViewerSize] = useState({ width: 0, height: 0 });
  const dragRef = useRef<{ id: number; sx: number; sy: number; px: number; py: number } | null>(null);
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
  const [opener, setOpener] = useState<HTMLElement | null>(null);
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
  const clampPan = useCallback((x: number, y: number, scale: number) => ({
    x: limitPan(x, viewerWidth, scale),
    y: limitPan(y, viewerHeight, scale),
  }), [viewerWidth, viewerHeight]);
  const offset = clampPan(pan.x, pan.y, zoom);

  const resetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const setZoomSafe = useCallback((value: number) => {
    const nextZoom = Math.min(5, Math.max(1, value));
    if (nextZoom === 1) {
      resetView();
      return;
    }
    setZoom(nextZoom);
    setPan((current) => clampPan(current.x, current.y, nextZoom));
  }, [clampPan, resetView]);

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
    dragRef.current = null;
    pinchRef.current = null;
    touchPanRef.current = null;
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
      if (reduceMotion) trackX.set(trackBaseX);
      else await animate(trackX, trackBaseX, SWIPE_SPRING);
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

    if (reduceMotion) trackX.set(trackBaseX);
    else await animate(trackX, trackBaseX, SWIPE_SPRING);
  }, [navigate, nextImage, prevImage, reduceMotion, trackBaseX, trackX, viewerWidth, zoom]);

  const closeViewer = useCallback(() => {
    setOpener(null);
    navigationRef.current = null;
    trackX.stop();
    setOpenIndex(null);
    setGroup(null);
    dragRef.current = null;
    pinchRef.current = null;
    touchPanRef.current = null;
    setFailedOriginal(undefined);
    resetView();
    requestAnimationFrame(() => opener?.focus({ preventScroll: true }));
  }, [opener, resetView, trackX]);

  const openViewer = useCallback((index: number, trigger: HTMLElement, group?: GalleryImage[]) => {
    setGroup(group ?? null);
    setOpener(trigger);
    setOpenIndex(index);
    resetView();
  }, [resetView]);

  useEffect(() => {
    if (openIndex === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeViewer();
      if (!(event.target instanceof HTMLVideoElement) && !event.altKey && !event.metaKey && !event.ctrlKey &&
        (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
        event.preventDefault();
        void navigate(event.key === "ArrowRight" ? 1 : -1);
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

    const updateSize = () => {
      const { width, height } = viewer.getBoundingClientRect();
      setViewerSize({ width, height });
    };

    updateSize();
    const resizeObserver = new ResizeObserver(updateSize);
    resizeObserver.observe(viewer);

    return () => {
      resizeObserver.disconnect();
    };
  }, [isOpen]);

  useEffect(() => {
    const viewer = viewerFrameRef.current;
    if (!viewer || !isOpen || activeIsVideo) return;
    const onWheel = (event: WheelEvent) => {
      if (!(event.target instanceof HTMLImageElement) || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewerHeight : 1;
      setZoomSafe(zoom - event.deltaY * unit * 0.001);
    };
    viewer.addEventListener("wheel", onWheel, { passive: false });
    return () => viewer.removeEventListener("wheel", onWheel);
  }, [activeIsVideo, isOpen, setZoomSafe, viewerHeight, zoom]);

  useEffect(() => {
    if (openIndex === null) return;
    trackX.set(trackBaseX);
  }, [openIndex, trackBaseX, trackX]);

  return (
    <LazyMotion features={loadMotionFeatures}>
      {children(openViewer)}
      {activeImage && createPortal(
        <div
          data-lenis-prevent
          role="dialog"
          aria-modal="true"
          aria-label={`${workTitle} 媒体查看器`}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-bg/95 backdrop-blur-md"
          onClick={closeViewer}
        >
          <button
            type="button"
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
            <div className="glass-chip meta-label absolute left-3 top-6 z-20 rounded-full px-3 py-2.5">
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
              drag={activeIsVideo || zoom > 1 || slideItems.length <= 1 ? false : "x"}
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
                const original = isActive && failedOriginal !== image.id;

                return (
                  <div
                    key={image.id || index}
                    data-gallery-slide={index}
                    aria-hidden={!isActive}
                    className="flex h-full w-[97vw] shrink-0 items-center justify-center"
                  >
                    {image.media_type === "video" ? (
                      isActive && <WorkVideoPlayer src={image.image_url} poster={image.thumb_url} />
                    ) : (
                      <Image
                        key={retry}
                        src={original ? image.image_url : image.thumb_url || image.image_url}
                        onError={original ? () => setFailedOriginal(image.id) : undefined}
                        alt={image.alt || workTitle}
                        width={2400}
                        height={3000}
                        unoptimized
                        sizes="97vw"
                        draggable={false}
                        className="max-w-[97vw] max-h-[97vh] object-contain select-none"
                      style={
                        isActive
                          ? {
                              transform: `scale(${zoom}) translate(${offset.x}px, ${offset.y}px)`,
                              cursor: zoom > 1 ? "grab" : "default",
                              touchAction: "none",
                            }
                          : { touchAction: "none" }
                      }
                      onDoubleClick={isActive ? (event) => {
                        event.stopPropagation();
                        setZoom((currentZoom) => (currentZoom > 1 ? 1 : 2));
                        setPan({ x: 0, y: 0 });
                      } : undefined}
                      onPointerDown={isActive ? (event) => {
                        if (zoom <= 1 || event.pointerType === "touch" || event.button !== 0) return;
                        event.stopPropagation();
                        event.preventDefault();
                        event.currentTarget.setPointerCapture(event.pointerId);
                        event.currentTarget.style.cursor = "grabbing";
                        dragRef.current = { id: event.pointerId, sx: event.clientX, sy: event.clientY, px: offset.x, py: offset.y };
                      } : undefined}
                      onPointerMove={isActive ? (event) => {
                        const drag = dragRef.current;
                        if (!drag || event.pointerId !== drag.id) return;
                        setPan(clampPan(drag.px + (event.clientX - drag.sx) / zoom, drag.py + (event.clientY - drag.sy) / zoom, zoom));
                      } : undefined}
                      onLostPointerCapture={isActive ? (event) => {
                        if (dragRef.current?.id !== event.pointerId) return;
                        dragRef.current = null;
                        event.currentTarget.style.cursor = zoom > 1 ? "grab" : "default";
                      } : undefined}
                      onTouchStart={isActive ? (event) => {
                        if (event.touches.length === 2) {
                          const midpoint = calcMidpoint(event.touches[0], event.touches[1]);
                          pinchRef.current = {
                            distance: Math.max(1, calcDistance(event.touches[0], event.touches[1])),
                            startZoom: zoom,
                            centerX: midpoint.x,
                            centerY: midpoint.y,
                            startPanX: offset.x,
                            startPanY: offset.y,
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
                          const nextDistance = calcDistance(event.touches[0], event.touches[1]);
                          const scaleFactor = nextDistance / pinchRef.current.distance;
                          const nextZoom = Math.min(5, Math.max(1, pinchRef.current.startZoom * scaleFactor));
                          if (nextZoom === 1) {
                            resetView();
                            return;
                          }
                          const midpoint = calcMidpoint(event.touches[0], event.touches[1]);
                          setZoom(nextZoom);
                          setPan(clampPan(
                            pinchRef.current.startPanX + (midpoint.x - pinchRef.current.centerX) / nextZoom,
                            pinchRef.current.startPanY + (midpoint.y - pinchRef.current.centerY) / nextZoom,
                            nextZoom
                          ));
                          return;
                        }
                        if (event.touches.length !== 1 || zoom <= 1 || !touchPanRef.current) return;
                        const touch = event.touches[0];
                        const prev = touchPanRef.current;
                        setPan((currentPan) => clampPan(
                          currentPan.x + (touch.clientX - prev.x) / zoom,
                          currentPan.y + (touch.clientY - prev.y) / zoom,
                          zoom
                        ));
                        touchPanRef.current = { x: touch.clientX, y: touch.clientY };
                      } : undefined}
                      onTouchCancel={() => {
                        pinchRef.current = null;
                        touchPanRef.current = null;
                      }}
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

          {failedOriginal === activeImage.id && (
            <div className="glass-strong absolute left-1/2 top-24 z-20 flex -translate-x-1/2 items-center gap-3 rounded-xl px-4 py-2 text-sm whitespace-nowrap">
              <span role="status">原图加载失败</span>
              <button type="button" className="min-h-10 text-accent" onClick={(event) => {
                event.stopPropagation();
                setFailedOriginal(undefined);
                setRetry((value) => value + 1);
              }}>重新加载原图</button>
            </div>
          )}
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
            <div className="meta-label pointer-events-none absolute bottom-4 left-1/2 max-w-[92vw] -translate-x-1/2 truncate text-center">
              {activeImage.caption && <span className="mr-3 text-text">{activeImage.caption}</span>}
              <span className="text-accent">{String(openIndex + 1).padStart(2, "0")}</span>
              <span className="text-text-muted/50"> / {String(images.length).padStart(2, "0")}</span>
            </div>
          )}
        </div>,
        document.body
      )}
    </LazyMotion>
  );
}
