"use client";

import { useState } from "react";
import { NOTE_TEMPLATES, noteHasContent, type WorkDraft, type WorkNote } from "@/lib/work-content";
import { moveInArray, newNote, type UpdateDraft } from "@/components/admin/work-form-state";
import { MediaThumb } from "@/components/admin/work-form-shared";
import ConfirmDialog from "@/components/admin/confirm-dialog";

const kinds = Object.keys(NOTE_TEMPLATES) as WorkNote["kind"][];

function NoteFields({ note, draft, change }: {
  note: WorkNote;
  draft: WorkDraft;
  change: (patch: Partial<WorkNote>) => void;
}) {
  const template = NOTE_TEMPLATES[note.kind];
  const { placements, parameters } = note;
  const canSlide = placements.length === 2 && placements.every((p) =>
    draft.assets.some((asset) => asset.id === p.mediaId && asset.mediaType === "image"));
  const [replace, setReplace] = useState<number | null>(null);

  function pick(mediaId: string) {
    const index = placements.findIndex((p) => p.mediaId === mediaId);
    if (replace !== null) {
      if (index !== -1) return;
      change({ layout: "group", placements: placements.map((p, i) => i === replace ? { mediaId, caption: "" } : p) });
      setReplace(null);
      return;
    }
    const next = index !== -1 ? placements.filter((p) => p.mediaId !== mediaId) : [...placements, { mediaId, caption: "" }];
    change({ placements: next, layout: "group" });
  }

  return (
    <div className="studio-note-fields">
      <label className="studio-check">
        <input type="checkbox" checked={note.publish} onChange={(event) => change({ publish: event.target.checked })} />
        随作品发布
        <small>{note.publish ? "发布后访客可见" : "仅自己可见"}</small>
      </label>
      <label>笔记标题<input maxLength={200} placeholder={template.name} value={note.title}
        onChange={(event) => change({ title: event.target.value })} /></label>
      <label>{template.first}<textarea rows={3} maxLength={20000} value={note.first}
        onChange={(event) => change({ first: event.target.value })} /></label>
      <label>{template.second}<textarea rows={3} maxLength={20000} value={note.second}
        onChange={(event) => change({ second: event.target.value })} /></label>
      {draft.assets.length > 0 && (
        <div>
          <div className="studio-row">
            <span>{replace === null ? "选择已有素材" : `替换第 ${replace + 1} 项，请选择新素材`}</span>
            {replace !== null ? (
              <button type="button" onClick={() => setReplace(null)}>取消替换</button>
            ) : placements.length === 2 && (
              <button type="button" onClick={() => change({ placements: [...placements].reverse() })}>互换左右</button>
            )}
          </div>
          <div className="studio-picks">
            {draft.assets.map((asset, i) => {
              const index = placements.findIndex((p) => p.mediaId === asset.id);
              return (
                <button type="button" key={asset.id} className="studio-tile"
                  aria-pressed={index >= 0} aria-label={`选择素材 ${i + 1} ${asset.caption}`}
                  disabled={replace !== null ? index >= 0 : index < 0 && placements.length >= 24}
                  onClick={() => pick(asset.id)}>
                  <MediaThumb asset={asset} draft={draft} />
                  {asset.access === "private" && <span className="studio-mark">私有</span>}
                  {index >= 0 && <span className="studio-order">{index + 1}</span>}
                </button>
              );
            })}
          </div>
          {placements.map((p, i) => (
            <div key={p.mediaId} className="studio-placement">
              <label>{i + 1}
                <input aria-label={`配图 ${i + 1} 的专用图注`} maxLength={300}
                  placeholder={draft.assets.find((asset) => asset.id === p.mediaId)?.caption || "专用图注，选填"}
                  value={p.caption}
                  onChange={(event) => change({ placements: placements.map((item, n) =>
                    n === i ? { ...item, caption: event.target.value } : item) })} />
              </label>
              <button type="button" aria-label={`替换配图 ${i + 1}`} onClick={() => setReplace(i)}>替换</button>
              <button type="button" aria-label={`从这条笔记移除配图 ${i + 1}`} onClick={() => {
                setReplace(null);
                change({ layout: "group", placements: placements.filter((_, n) => n !== i) });
              }}>移除</button>
            </div>
          ))}
          {canSlide && (
            <label className="studio-check">
              <input type="checkbox" checked={note.layout === "slider"} onChange={(e) => change({ layout: e.target.checked ? "slider" : "group" })} />
              两图机位与裁切一致，使用对比滑块
            </label>
          )}
        </div>
      )}
      {parameters.map((row, index) => (
        <div key={index} className="studio-table-row">
          {(["name", "value", "unit", "condition"] as const).map((field, column) => {
            const name = ["参数名", "数值", "单位", "测量条件"][column];
            return <input key={field} maxLength={300} aria-label={`第 ${index + 1} 行${name}`} placeholder={name} value={row[field]}
              onChange={(e) => change({ parameters: parameters.map((item, i) => i === index ? { ...item, [field]: e.target.value } : item) })} />;
          })}
          <button type="button" onClick={() => change({ parameters: parameters.filter((_, i) => index !== i) })}>移除参数</button>
        </div>
      ))}
      <button type="button" className="studio-text-action" disabled={parameters.length >= 50} onClick={() => {
        change({ parameters: [...parameters, { name: "", value: "", unit: "", condition: "" }] });
      }}>＋ 添加参数</button>
    </div>
  );
}

export default function WorkNotesEditor({ draft, update, focus }: {
  draft: WorkDraft;
  update: UpdateDraft;
  focus: (id: string) => void;
}) {
  const [active, setActive] = useState("");
  const [remove, setRemove] = useState<WorkNote | null>(null);
  const { notes } = draft;

  const add = (kind: WorkNote["kind"]) => {
    const note = newNote(kind);
    update({ notes: [...notes, note] });
    setActive(note.id);
    requestAnimationFrame(() => {
      const target = document.getElementById(`editor-${note.id}`);
      target?.scrollIntoView({ block: "nearest" });
      target?.querySelector<HTMLInputElement>('input:not([type="checkbox"])')?.focus({ preventScroll: true });
    });
  };

  function move(i: number, to: number) {
    update({ notes: moveInArray(notes, i, to) });
    focus(notes[i].id);
  }

  return (
    <section className="studio-block">
      <h3>写制作笔记 <small>选填</small></h3>
      <p className="studio-hint">先留两句话，准备好后再勾选「随作品发布」。整页预览只展示将要公开的内容。</p>
      <div className="studio-options">
        {kinds.map((kind) => (
          <button key={kind} type="button" disabled={notes.length >= 100} onClick={() => add(kind)}>＋ {NOTE_TEMPLATES[kind].name}</button>
        ))}
      </div>
      {notes.map((note, i) => {
        const expanded = active === note.id;
        return (
          <section key={note.id} id={`editor-${note.id}`} className="studio-note">
            <div className="studio-note-head">
              <button type="button" aria-expanded={expanded} onClick={() => {
                setActive(expanded ? "" : note.id);
                if (!expanded) focus(note.id);
              }}>
                <small>{i + 1} · {note.publish && noteHasContent(note) ? "随作品发布" : "仅草稿"}</small>
                <span>{note.title || NOTE_TEMPLATES[note.kind].name}</span>
              </button>
              <button type="button" aria-label={`上移笔记 ${i + 1}`} disabled={i === 0} onClick={() => move(i, i - 1)}>↑</button>
              <button type="button" aria-label={`下移笔记 ${i + 1}`} disabled={i === notes.length - 1} onClick={() => move(i, i + 1)}>↓</button>
              <button type="button" aria-label={`删除笔记 ${i + 1}`} onClick={() => setRemove(note)}>×</button>
            </div>
            {expanded && (
              <NoteFields note={note} draft={draft} change={(patch) => {
                const updated = { ...note, ...patch };
                update({ notes: notes.map((item) => item.id === note.id ? updated : item) });
                if (updated.publish && (patch.publish || (!noteHasContent(note) && noteHasContent(updated)))) focus(note.id);
              }} />
            )}
          </section>
        );
      })}
      <ConfirmDialog open={Boolean(remove)} title="删除这条笔记" body="只移除本稿中的章节和配图引用，作品素材仍会保留。" confirmText="删除笔记"
        onCancel={() => setRemove(null)} onConfirm={() => { update({ notes: notes.filter((n) => n.id !== remove?.id) }); setRemove(null); }} />
    </section>
  );
}
