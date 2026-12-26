"use client";

import { useState } from "react";
import { blankDraft } from "@/lib/work-content";
import WorkEditor, { type EditorCallbacks } from "@/components/admin/work-editor";
import EditWorkForm from "@/components/admin/edit-work-form";

export default function AddWorkForm({ draftId, ...callbacks }: EditorCallbacks & { draftId?: string }) {
  const [session] = useState(() => ({
    id: crypto.randomUUID(), content: blankDraft(), baseUpdatedAt: null, revision: null, synced: false, updatedAt: "",
  }));
  if (draftId) return <EditWorkForm workId={draftId} unpublished {...callbacks} />;
  return <WorkEditor session={session} {...callbacks} />;
}
