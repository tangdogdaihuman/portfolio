"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { NOTE_TEMPLATES, posterFor, type WorkDraft, type WorkAsset, type WorkNote } from "@/lib/work-content";
import type { PreviewFocus } from "@/components/work-showcase";

interface JournalProps {
  workId: string;
  content: WorkDraft;
  preview: boolean;
  jump?: PreviewFocus;
  focus?: PreviewFocus;
  open: (index: number, trigger: HTMLElement, items: WorkAsset[]) => void;
}

function NoteMedia({ note, content, open }: Pick<JournalProps, "content" | "open"> & { note: WorkNote }) {
  const [split, setSplit] = useState(50);
  const items = note.placements.flatMap((placement) => {
    const asset = content.assets.find((item) => item.id === placement.mediaId);
    return asset ? [{ asset, caption: placement.caption || asset.caption }] : [];
  });
  if (!items.length) return null;
  if (note.layout === "slider" && items.length === 2 && items.every((item) => item.asset.mediaType === "image")) {
    return (
      <div className="folio-comparison">
        <div className="folio-pair">
          {items.map(({ asset, caption }, index) => (
            <Image key={asset.id} src={posterFor(asset, content)} alt={asset.alt || caption || (index ? "版本 B" : "版本 A")}
              fill unoptimized style={{ clipPath: index ? `inset(0 0 0 ${split}%)` : undefined }} />
          ))}
          <span style={{ left: `${split}%` }} aria-hidden="true">↔</span>
          <input type="range" min={0} max={100} value={split} aria-label="拖动比较两个版本"
            onChange={(event) => setSplit(Number(event.target.value))} />
        </div>
        <div className="folio-ab">
          <button type="button" onClick={() => setSplit(100)}>A · {items[0].caption || "查看左图"}</button>
          <button type="button" onClick={() => setSplit(50)}>居中</button>
          <button type="button" onClick={() => setSplit(0)}>B · {items[1].caption || "查看右图"}</button>
        </div>
      </div>
    );
  }

  return (
    <div className="folio-plates" data-count={Math.min(3, items.length)}>
      {items.map(({ asset, caption }, i) => {
        const video = asset.mediaType === "video";
        return (
          <figure key={asset.id}>
            <button type="button" className={video ? "" : "cursor-zoom-in"}
              onClick={(event) => open(i, event.currentTarget, items.map((item) => ({ ...item.asset, caption: item.caption })))}
              aria-label={`${video ? "播放" : "放大"}${caption || asset.alt || `笔记素材 ${i + 1}`}`}>
              <Image src={posterFor(asset, content)} alt={asset.alt || caption} width={1080} height={800} unoptimized loading="lazy" />
              {video && <span className="folio-play">▶</span>}
            </button>
            {caption && <figcaption>{caption}</figcaption>}
          </figure>
        );
      })}
    </div>
  );
}

export default function WorkJournal({ content, workId, preview, jump, focus, open }: JournalProps) {
  const [opened, setOpened] = useState<string[]>([]);
  const [restoredKey, setRestoredKey] = useState("");
  const root = useRef<HTMLElement>(null);
  const storageKey = `tzh.notes.${workId}`;

  useEffect(() => {
    if (preview) return;
    const frame = requestAnimationFrame(() => {
      try {
        const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
        if (Array.isArray(saved)) setOpened(saved.filter((id) => typeof id === "string"));
      } catch {}
      setRestoredKey(storageKey);
    });
    return () => cancelAnimationFrame(frame);
  }, [storageKey, preview]);

  useEffect(() => {
    if (preview || restoredKey !== storageKey) return;
    try { sessionStorage.setItem(storageKey, JSON.stringify(opened)); } catch {}
  }, [opened, preview, restoredKey, storageKey]);

  function toggle(id: string) {
    setOpened((current) => current.includes(id) ? current.filter((key) => key !== id) : [...current, id]);
  }

  const lastJump = useRef<PreviewFocus | undefined>(undefined);
  const focusedEntry = content.notes.some((note) => note.id === focus?.noteId);
  useEffect(() => {
    const manual = jump && jump !== lastJump.current;
    const id = manual ? jump.noteId : focus?.noteId;
    if (!id) return;
    const entry = Array.from(root.current?.querySelectorAll<HTMLElement>("[data-note-id]") ?? [])
      .find((el) => el.dataset.noteId === id);
    if (!entry) return;
    let inner = 0;
    const frame = requestAnimationFrame(() => {
      lastJump.current = jump;
      setOpened((current) => current.includes(id) ? current : [...current, id]);
      inner = requestAnimationFrame(() => {
        if (preview) {
          const pane = entry.closest<HTMLElement>("[data-preview-scroll]");
          if (pane) pane.scrollTop += entry.getBoundingClientRect().top - pane.getBoundingClientRect().top - 80;
        } else {
          entry.querySelector("button")?.focus({ preventScroll: true });
          entry.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
        }
      });
    });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(inner); };
  }, [jump, focus, preview, focusedEntry]);

  return (
    <section className="folio-journal" aria-label="制作笔记" ref={root}>
      <header>
        <div className="folio-kicker">Behind the work</div>
        <h2 className="font-display">制作笔记</h2>
      </header>
      <div className="folio-entries">
        {content.notes.map((note, i) => {
          const template = NOTE_TEMPLATES[note.kind];
          const expanded = opened.includes(note.id);
          const panel = `note-${note.id}`;
          return (
            <section key={note.id} className="folio-entry" data-note-id={note.id}>
              <h3>
                <button type="button" aria-expanded={expanded} aria-controls={panel} onClick={() => toggle(note.id)}>
                  <small>{String(i + 1).padStart(2, "0")}</small>
                  <span>{note.title.trim() || template.name}</span>
                  <span aria-hidden="true">{expanded ? "−" : "+"}</span>
                </button>
              </h3>
              <div id={panel} hidden={!expanded}>
                {expanded && (
                  <div className="folio-entry-body">
                    {[note.first, note.second].map((text, index) => text.trim() && (
                      <p key={index}>{template.labels[index] && <strong>{template.labels[index]}</strong>}{text}</p>
                    ))}
                    <NoteMedia content={content} note={note} open={open} />
                    {note.parameters.length > 0 && (
                      <dl className="folio-parameters">
                        {note.parameters.map((p, index) => (
                          <div key={index}>
                            <dt>{p.name}</dt>
                            <dd>{p.value} {p.unit}</dd>
                            {p.condition && <dd>{p.condition}</dd>}
                          </div>
                        ))}
                      </dl>
                    )}
                  </div>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
