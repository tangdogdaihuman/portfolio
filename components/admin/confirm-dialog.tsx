"use client";

import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";

export default function ConfirmDialog({
  open,
  title,
  body,
  confirmText,
  busy = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmText: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelAction = useRef({ onCancel, busy });
  const descriptionId = useId();

  useEffect(() => {
    cancelAction.current = { onCancel, busy };
  }, [onCancel, busy]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (!cancelAction.current.busy) cancelAction.current.onCancel();
        return;
      }
      if (event.key === "Tab") {
        const focusables = [cancelRef.current, confirmRef.current].filter((el): el is HTMLButtonElement => el !== null);
        if (focusables.length === 0) return;
        const active = document.activeElement;
        const index = focusables.indexOf(active as HTMLButtonElement);
        event.preventDefault();
        const next = event.shiftKey
          ? focusables[(index - 1 + focusables.length) % focusables.length]
          : focusables[(index + 1) % focusables.length];
        (next ?? focusables[0]).focus();
      }
    };

    const maintainFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !dialogRef.current?.contains(event.target)) {
        cancelRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", maintainFocus);
    cancelRef.current?.focus();

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", maintainFocus);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[var(--scrim)] p-4 backdrop-blur-md">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} aria-describedby={descriptionId} aria-busy={busy} className="glass-strong max-h-full w-full max-w-sm overflow-y-auto rounded-[28px] p-6 md:p-7">
        <h2 className="font-display text-xl text-text">{title}</h2>
        <p id={descriptionId} className="mt-3 break-words text-sm leading-relaxed text-text-muted">{body}</p>
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" ref={cancelRef} aria-disabled={busy} onClick={() => { if (!busy) onCancel(); }} className="glass-chip rounded-full px-5 py-2.5 text-sm text-text-muted transition-colors hover:text-text aria-disabled:opacity-50">
            取消
          </button>
          <button type="button" ref={confirmRef} aria-disabled={busy} onClick={() => { if (!busy) onConfirm(); }} className="rounded-full border border-red-400/50 bg-red-400/10 px-5 py-2.5 text-sm font-medium text-red-300 transition-colors hover:bg-red-400/20 aria-disabled:opacity-50">
            {confirmText}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
