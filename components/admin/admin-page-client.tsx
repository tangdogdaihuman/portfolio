"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { AnimatePresence, LazyMotion, m } from "framer-motion";
import type { Work } from "@/lib/types";
import ThemeToggle from "@/components/theme-toggle";
import { EASE_OUT, SPRING_SOFT } from "@/components/reveal";
import ConfirmDialog from "@/components/admin/confirm-dialog";
import IntroForm from "@/components/admin/intro-form";
import WorkList from "@/components/admin/work-list";
import type { DraftSummary } from "@/lib/work-content";
import { loadMotionFeatures } from "@/components/motion-features";
import { isMainTab, MAIN_TABS, type MainTab, validEditorId } from "@/lib/admin-location";

function PanelLoading() {
  return <p role="status" className="text-sm text-text-muted">正在加载…</p>;
}

const AddWorkForm = dynamic(() => import("./add-work-form"), { loading: PanelLoading, ssr: false });
const EditWorkForm = dynamic(() => import("./edit-work-form"), { loading: PanelLoading });
const DetailSectionsEditor = dynamic(() => import("./detail-sections-editor"), { loading: PanelLoading });
const DocumentDownloadPanel = dynamic(() => import("./document-download-panel"), { loading: PanelLoading });
const StoragePanel = dynamic(() => import("./storage-panel"), { loading: PanelLoading });
const VisitorsPanel = dynamic(() => import("./visitors-panel"), { loading: PanelLoading });

const MAINTENANCE_STORAGE_KEY = "admin:last-maintenance";
const MAINTENANCE_INTERVAL_MS = 60 * 60 * 1000;

type AdminTab = MainTab | "edit";
type LoadStatus = "loading" | "ready" | "error";
type Intro = { content: string; tagline: string; updatedAt?: string };

function expectedVersion(work: Work) {
  return work.updated_at ? { expectedUpdatedAt: work.updated_at } : {};
}

function getTabLabel(tab: MainTab) {
  if (tab === "works") return "作品列表";
  if (tab === "add") return "新增作品";
  if (tab === "intro") return "个人介绍";
  if (tab === "detail") return "详细介绍";
  if (tab === "documents") return "下载资料";
  if (tab === "visitors") return "访客";
  return "容量";
}

export default function AdminPageClient({ initialTab, initialId }: { initialTab?: string; initialId?: string }) {
  const validId = validEditorId(initialId);
  const firstTab = isMainTab(initialTab) ? initialTab : "works";
  const editId = initialTab === "edit" && validId ? validId : null;
  const [tab, setTab] = useState<AdminTab>(editId ? "edit" : firstTab);
  const [focusedTab, setFocusedTab] = useState<MainTab>(firstTab);
  const [detailVisited, setDetailVisited] = useState(firstTab === "detail");
  const [documentsVisited, setDocumentsVisited] = useState(firstTab === "documents");
  const [documentUploads, setDocumentUploads] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(editId);
  const [draftId, setDraftId] = useState(firstTab === "add" ? validId : undefined);
  const [startPreview, setStartPreview] = useState(false);
  const [drafts, setDrafts] = useState<DraftSummary[]>([]);
  const [draftsFailed, setDraftsFailed] = useState(false);
  const [works, setWorks] = useState<Work[]>([]);
  const [worksStatus, setWorksStatus] = useState<LoadStatus>("loading");
  const [intro, setIntro] = useState("");
  const [tagline, setTagline] = useState("");
  const [savedIntro, setSavedIntro] = useState<Intro | null>(null);
  const [introError, setIntroError] = useState<string | null>(null);
  const [reloadIntro, setReloadIntro] = useState(false);
  const [detail, setDetail] = useState({ dirty: false, busy: false });
  const [pendingLeave, setPendingLeave] = useState<"home" | "logout" | null>(null);
  const [introStatus, setIntroStatus] = useState<LoadStatus>("loading");
  const [savingIntro, setSavingIntro] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Work | null>(null);
  const [pendingTab, setPendingTab] = useState<MainTab | null>(null);
  const [workBusy, setWorkBusy] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editDirty, setEditDirty] = useState(false);
  const router = useRouter();
  const messageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workBusyRef = useRef(false);
  const worksRequestRef = useRef(0);
  const draftsRequestRef = useRef(0);
  const introRequestRef = useRef(0);
  const editPanelRef = useRef<HTMLDivElement>(null);

  const showMsg = useCallback((text: string, ok: boolean) => {
    if (messageTimerRef.current) {
      clearTimeout(messageTimerRef.current);
    }
    setMessage({ text, ok });
    messageTimerRef.current = setTimeout(() => setMessage(null), 3000);
  }, []);

  const [maintenanceRunning, setMaintenanceRunning] = useState(false);
  const maintenanceRunningRef = useRef(false);

  const runMaintenance = useCallback(async (silent: boolean) => {
    if (maintenanceRunningRef.current) return;
    maintenanceRunningRef.current = true;
    setMaintenanceRunning(true);

    try {
      const response = await fetch("/api/maintenance", { method: "POST" });
      const body = await response.json().catch(() => null) as {
        message?: string;
        succeeded?: number;
        pending?: number | null;
        retention?: {
          rateLimits: number;
          verificationCodes: number;
          auditLogs: number;
          visits: number;
        };
      } | null;

      if (!response.ok) {
        if (!silent) showMsg(body?.message || "清理失败", false);
        return;
      }

      try {
        window.localStorage.setItem(MAINTENANCE_STORAGE_KEY, String(Date.now()));
      } catch {
        // Storage can be unavailable in private mode; the cleanup already succeeded.
      }

      if (!silent) {
        const retentionCount = body?.retention
          ? Object.values(body.retention).reduce((sum, value) => sum + value, 0)
          : 0;
        const total = (body?.succeeded ?? 0) + retentionCount;
        const pending = body?.pending ?? 0;
        if (total > 0) {
          showMsg(
            pending > 0 ? `已清理 ${total} 项，还有 ${pending} 个文件任务待重试` : `已清理 ${total} 项`,
            true
          );
        } else if (pending > 0) {
          showMsg(`没有新内容，还有 ${pending} 个文件任务待重试`, true);
        } else {
          showMsg("没有需要清理的内容", true);
        }
      }
    } catch {
      if (!silent) showMsg("清理失败，请检查网络后重试", false);
    } finally {
      maintenanceRunningRef.current = false;
      setMaintenanceRunning(false);
    }
  }, [showMsg]);

  const maybeRunMaintenance = useCallback(() => {
    try {
      const last = Number(window.localStorage.getItem(MAINTENANCE_STORAGE_KEY) || 0);
      if (Number.isFinite(last) && Date.now() - last < MAINTENANCE_INTERVAL_MS) return;
    } catch {
      // localStorage unavailable; run the pass anyway.
    }
    void runMaintenance(true);
  }, [runMaintenance]);

  useEffect(() => {
    void Promise.resolve().then(maybeRunMaintenance);
  }, [maybeRunMaintenance, tab]);

  const refreshDrafts = useCallback(async () => {
    const request = ++draftsRequestRef.current;
    try {
      const response = await fetch("/api/work-drafts", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load drafts");
      const data = await response.json() as DraftSummary[];
      if (!Array.isArray(data)) throw new Error("Invalid draft list");
      if (request !== draftsRequestRef.current) return;
      setDrafts(data);
      setDraftsFailed(false);
    } catch {
      if (request === draftsRequestRef.current) setDraftsFailed(true);
    }
  }, []);

  const refreshWorks = useCallback(async () => {
    const request = ++worksRequestRef.current;
    setWorksStatus("loading");
    try {
      const response = await fetch("/api/works", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load works");
      const data = await response.json() as Work[];
      if (!Array.isArray(data)) throw new Error("Invalid work list");
      if (request === worksRequestRef.current) {
        setWorks(data);
        setWorksStatus("ready");
      }
      return true;
    } catch {
      if (request === worksRequestRef.current) setWorksStatus("error");
      return false;
    }
  }, []);

  const loadIntro = useCallback(async (keepDraft = false) => {
    const request = ++introRequestRef.current;
    if (keepDraft) setSavingIntro(true);
    else setIntroStatus("loading");
    try {
      const response = await fetch("/api/intro", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load intro");
      const data = await response.json() as Intro;
      if (typeof data.content !== "string" || typeof data.tagline !== "string") throw new Error("Invalid intro");
      if (request !== introRequestRef.current) return;
      setIntro(data.content);
      setTagline(data.tagline);
      setSavedIntro(data);
      setIntroError(null);
      setIntroStatus("ready");
    } catch {
      if (request !== introRequestRef.current) return;
      if (keepDraft) setIntroError("重新加载失败，本地修改已保留，请稍后重试。");
      else setIntroStatus("error");
    } finally {
      if (keepDraft && request === introRequestRef.current) setSavingIntro(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => {
      if (["works", "add", "edit", "storage"].includes(tab) && !worksRequestRef.current) void refreshWorks();
      if (tab === "works" && !draftsRequestRef.current) void refreshDrafts();
      if (tab === "intro" && !introRequestRef.current) void loadIntro();
    });
  }, [tab, refreshWorks, loadIntro, refreshDrafts]);

  const introDirty = savedIntro !== null && (savedIntro.content !== intro || savedIntro.tagline !== tagline);
  const unsaved = introDirty || detail.dirty;
  const saving = savingIntro || detail.busy || documentUploads > 0;
  useEffect(() => {
    if (!unsaved && !saving) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved, saving]);

  useEffect(() => {
    if (tab === "edit") editPanelRef.current?.focus();
  }, [tab]);

  useEffect(() => {
    return () => {
      if (messageTimerRef.current) {
        clearTimeout(messageTimerRef.current);
      }
    };
  }, []);

  const editing = tab === "edit" || tab === "add";
  const openMainTab = (nextTab: MainTab) => {
    if (editing) {
      void refreshWorks();
      void refreshDrafts();
    }
    setEditingId(null);
    setDraftId(undefined);
    setStartPreview(false);
    setEditBusy(false);
    setEditDirty(false);
    setTab(nextTab);
    setFocusedTab(nextTab);
    if (nextTab === "detail") setDetailVisited(true);
    if (nextTab === "documents") setDocumentsVisited(true);
    window.history.replaceState(window.history.state, "", `/admin?tab=${nextTab}`);
    if (editing) document.getElementById(`admin-tab-${nextTab}`)?.focus();
  };

  const setMainTab = (nextTab: MainTab) => {
    if (tab === nextTab) return;
    if (editing) {
      if (editBusy) {
        showMsg("请等待当前操作完成后再离开编辑页", false);
        return;
      }
      if (editDirty) {
        setPendingTab(nextTab);
        return;
      }
    }
    openMainTab(nextTab);
  };

  function openEditor(id: string, mode: "edit" | "add", preview = false) {
    if (mode === "edit") setEditingId(id);
    else setDraftId(id);
    setStartPreview(preview);
    setTab(mode);
    setFocusedTab(mode === "edit" ? "works" : "add");
    window.history.replaceState(window.history.state, "", `/admin?tab=${mode}&${mode === "edit" ? "work" : "draft"}=${encodeURIComponent(id)}`);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  const editorProps = {
    works,
    startPreview,
    onBusyChange: setEditBusy,
    onDirtyChange: setEditDirty,
    onDone: () => openMainTab("works"),
    onCancel: () => setMainTab("works"),
    showMsg,
  };

  function canLeave(target: "home" | "logout") {
    if (documentUploads > 0) {
      showMsg("PDF 正在更新，请完成后再离开。", false);
      return false;
    }
    if (saving || (editing && editBusy)) {
      showMsg("请等待当前操作完成后再离开编辑页", false);
      return false;
    }
    if (editing && editDirty) {
      showMsg("还有修改未保存，请先保存草稿或放弃修改", false);
      return false;
    }
    if (unsaved) setPendingLeave(target);
    return !unsaved;
  }

  const moveTabFocus = (event: KeyboardEvent<HTMLButtonElement>, currentTab: MainTab) => {
    const index = MAIN_TABS.indexOf(currentTab);
    let next: MainTab;
    switch (event.key) {
      case "ArrowLeft": next = MAIN_TABS[(index - 1 + MAIN_TABS.length) % MAIN_TABS.length]; break;
      case "ArrowRight": next = MAIN_TABS[(index + 1) % MAIN_TABS.length]; break;
      case "Home": next = MAIN_TABS[0]; break;
      case "End": next = MAIN_TABS[MAIN_TABS.length - 1]; break;
      default: return;
    }
    event.preventDefault();
    document.getElementById(`admin-tab-${next}`)?.focus();
  };

  const saveIntro = async () => {
    if (introStatus !== "ready" || savingIntro) return;
    setSavingIntro(true);
    try {
      const response = await fetch("/api/intro", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: intro, tagline, expectedUpdatedAt: savedIntro?.updatedAt }),
      });
      if (response.status === 409) {
        setIntroError("其他页面已更新个人介绍。本地修改已保留，请先复制需要的内容，再重新加载。");
        return;
      }
      if (response.status === 401) {
        setIntroError("登录已过期。本地修改已保留，请在新标签页登录后重试保存。");
        return;
      }
      if (!response.ok) throw new Error("Could not save intro");
      const data = await response.json() as { updatedAt?: string };
      if (!data.updatedAt) throw new Error("Missing intro version");
      setSavedIntro({ content: intro, tagline, updatedAt: data.updatedAt });
      setIntroError(null);
      showMsg("已保存", true);
    } catch {
      setIntroError("保存未确认，本地修改已保留，请检查网络后重试。");
    } finally {
      setSavingIntro(false);
    }
  };

  const logout = async () => {
    setLoggingOut(true);
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Could not log out");
      router.replace("/admin/login");
    } catch {
      showMsg("退出登录失败，请检查网络", false);
      setLoggingOut(false);
    }
  };

  const moveWork = async (work: Work, direction: "up" | "down") => {
    if (workBusyRef.current || worksStatus !== "ready") return;

    const index = works.findIndex((item) => item.id === work.id);
    const swapIndex = direction === "up" ? index - 1 : index + 1;
    if (index < 0 || swapIndex < 0 || swapIndex >= works.length) return;

    const other = works[swapIndex];
    if (work.pinned !== other.pinned) {
      showMsg("置顶作品和普通作品分开排序，请先切换置顶状态", false);
      return;
    }

    const updatedWorks = [...works];
    [updatedWorks[index], updatedWorks[swapIndex]] = [updatedWorks[swapIndex], updatedWorks[index]];

    const items: Array<{ id: string; sortOrder: number; expectedUpdatedAt?: string }> = [];
    let previousSortOrder = Infinity;
    let remainingInGroup = works.filter((item) => item.pinned === work.pinned).length;
    for (const [position, item] of updatedWorks.entries()) {
      if (item.pinned !== work.pinned) continue;
      remainingInGroup -= 1;
      const minimumSortOrder = Number.MIN_SAFE_INTEGER + remainingInGroup;
      const slotSortOrder = works[position].sort_order ?? 0;
      const sortOrder = Math.min(previousSortOrder - 1, Math.max(slotSortOrder, minimumSortOrder));
      previousSortOrder = sortOrder;
      if (sortOrder !== item.sort_order || item.id === work.id || item.id === other.id) {
        items.push({ id: item.id, sortOrder, ...expectedVersion(item) });
        updatedWorks[position] = { ...item, sort_order: sortOrder };
      }
    }
    workBusyRef.current = true;
    setWorkBusy(true);

    try {
      const res = await fetch("/api/works/reorder", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });

      if (!res.ok) {
        const refreshed = await refreshWorks();
        const reason = res.status === 409 ? "排序冲突" : "排序失败";
        showMsg(refreshed ? `${reason}，已刷新，请重试` : `${reason}，请重新加载作品列表`, false);
      } else {
        const body = await res.json() as { updated: Array<{ id: string; updatedAt: string }> };
        const versions = new Map(body.updated.map((entry) => [entry.id, entry.updatedAt]));
        if (items.some((item) => !versions.get(item.id))) {
          await refreshWorks();
          return;
        }
        setWorks(updatedWorks.map((item) => {
          const updatedAt = versions.get(item.id);
          return updatedAt ? { ...item, updated_at: updatedAt } : item;
        }));
      }
    } catch {
      const refreshed = await refreshWorks();
      showMsg(refreshed ? "排序失败，已刷新，请重试" : "排序失败，请重新加载作品列表", false);
    } finally {
      workBusyRef.current = false;
      setWorkBusy(false);
    }
  };

  const deleteWork = async (work: Work) => {
    if (workBusyRef.current) return;
    workBusyRef.current = true;
    setWorkBusy(true);
    try {
      const response = await fetch(`/api/works/${work.id}`, {
        method: "DELETE",
        headers: work.updated_at ? { "x-expected-updated-at": work.updated_at } : undefined,
      });
      if (response.ok) {
        setWorks((current) => current.filter((item) => item.id !== work.id));
        await Promise.all([refreshWorks(), refreshDrafts()]);
        showMsg("已删除", true);
      } else {
        const result = await response.json().catch(() => null);
        if (response.status === 409 || response.status === 404) await Promise.all([refreshWorks(), refreshDrafts()]);
        showMsg(result?.message || "删除失败", false);
      }
    } catch {
      showMsg("删除失败，请检查网络后重试", false);
    } finally {
      workBusyRef.current = false;
      setWorkBusy(false);
      setPendingDelete(null);
    }
  };

  const togglePin = async (work: Work) => {
    if (workBusyRef.current || worksStatus !== "ready") return;
    workBusyRef.current = true;
    setWorkBusy(true);
    try {
      const response = await fetch(`/api/works/${work.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned: !work.pinned, ...expectedVersion(work) }),
      });
      if (response.ok) {
        await refreshWorks();
        return;
      }
      if (response.status === 409) {
        const refreshed = await refreshWorks();
        showMsg(refreshed ? "置顶状态冲突，已刷新" : "置顶状态冲突，请重新加载作品列表", false);
        return;
      }
      showMsg("置顶状态更新失败", false);
    } catch {
      showMsg("置顶请求发送失败，请检查网络", false);
    } finally {
      workBusyRef.current = false;
      setWorkBusy(false);
    }
  };

  const selectedTab = tab === "edit" ? "works" : tab;
  useEffect(() => {
    document.getElementById(`admin-tab-${selectedTab}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selectedTab]);

  const worksLoadFeedback = worksStatus === "error" ? (
    <div className="glass mb-4 rounded-2xl p-4 text-sm text-text-muted">
      <p role="alert">作品列表加载失败</p>
      <button type="button" className="mt-2 text-accent hover:underline" onClick={() => void refreshWorks()}>
        重试加载作品
      </button>
    </div>
  ) : worksStatus === "loading" && works.length === 0 ? (
    <p role="status" className="text-sm text-text-muted">正在加载作品…</p>
  ) : null;

  return (
    <LazyMotion features={loadMotionFeatures}>
      <main data-admin-console className={editing ? "mx-auto max-w-[112rem] px-2 pt-20 pb-2 md:px-5" : "mx-auto max-w-4xl px-5 pb-16 pt-24 md:px-6"}>
        <header className="animate-fade-up fixed left-1/2 top-4 z-[70] w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2">
          <nav className="glass-strong flex items-center justify-between gap-2 rounded-full py-1.5 pl-5 pr-1.5">
            <Link href="/" onNavigate={(event) => { if (!canLeave("home")) event.preventDefault(); }} aria-label="TZH. 回前台" data-hover className="font-display text-[0.95rem] tracking-wide text-text">
              TZH<span className="text-accent">.</span>
            </Link>
            <span className="meta-label hidden sm:block">Admin Console</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => { if (canLeave("logout")) void logout(); }}
                disabled={loggingOut}
                data-hover
                className="chip inline-flex h-10 items-center rounded-full px-4 text-[0.68rem] tracking-[0.08em] text-text-muted transition-colors hover:text-text disabled:opacity-50"
              >
                {loggingOut ? "退出中" : "退出"}
              </button>
              <ThemeToggle />
            </div>
          </nav>
        </header>

        <AnimatePresence>
          {message && (
            <m.div
              role={message.ok ? "status" : "alert"}
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.97 }}
              transition={{ duration: 0.35, ease: EASE_OUT }}
              className={`glass-strong fixed bottom-6 left-1/2 z-[80] -translate-x-1/2 rounded-full border px-5 py-2.5 text-[0.78rem] tracking-wide ${
                message.ok
                  ? "border-accent/40 text-accent-strong"
                  : "border-red-400/40 text-red-300"
              }`}
            >
              {message.text}
            </m.div>
          )}
        </AnimatePresence>

        <div className={editing ? "mx-auto mb-2 max-w-3xl overflow-x-auto" : "animate-fade-up mb-8 overflow-x-auto [animation-delay:0.08s]"}>
          <div
            role="tablist"
            aria-label="后台功能"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(selectedTab);
            }}
            className="glass-chip flex min-w-max gap-1 rounded-full p-1"
          >
            {MAIN_TABS.map((item) => (
              <button
                key={item}
                id={`admin-tab-${item}`}
                type="button"
                role="tab"
                aria-selected={selectedTab === item}
                aria-controls={`admin-panel-${item}`}
                tabIndex={focusedTab === item ? 0 : -1}
                onFocus={() => setFocusedTab(item)}
                onKeyDown={(event) => moveTabFocus(event, item)}
                onClick={() => setMainTab(item)}
                data-hover
                className={`relative min-h-10 rounded-full px-2.5 text-[0.75rem] tracking-[0.08em] transition-colors duration-300 sm:px-5 ${
                  selectedTab === item ? "text-text" : "text-text-muted hover:text-text"
                }`}
              >
                {selectedTab === item && (
                  <m.span
                    layoutId="admin-tab-bubble"
                    transition={SPRING_SOFT}
                    className="absolute inset-0 rounded-full border border-accent/40 bg-accent/12"
                  />
                )}
                <span className="relative">{getTabLabel(item)}</span>
              </button>
            ))}
          </div>
        </div>

        <div id="admin-panel-intro" role="tabpanel" aria-labelledby="admin-tab-intro" className="animate-fade-up" hidden={tab !== "intro"}>
          {tab === "intro" && (
            <>
              {introStatus === "loading" && <p role="status" className="text-sm text-text-muted">正在加载个人介绍…</p>}
              {introStatus === "error" && (
                <div className="glass rounded-2xl p-4 text-sm text-text-muted">
                  <p role="alert">个人介绍加载失败</p>
                  <button type="button" className="mt-2 text-accent hover:underline" onClick={() => void loadIntro()}>
                    重试加载个人介绍
                  </button>
                </div>
              )}
              {introError && (
                <div role="alert" className="glass mb-4 rounded-2xl p-4 text-sm text-text">
                  <p>{introError}</p>
                  <button type="button" disabled={savingIntro} className="mt-2 text-accent hover:underline" onClick={() => setReloadIntro(true)}>
                    重新加载最新介绍
                  </button>
                </div>
              )}
              {introStatus === "ready" && (
                <IntroForm intro={intro} setIntro={setIntro} tagline={tagline} setTagline={setTagline} onSave={saveIntro} loading={savingIntro} />
              )}
            </>
          )}
        </div>
        <div id="admin-panel-detail" role="tabpanel" aria-labelledby="admin-tab-detail" className="animate-fade-up" hidden={tab !== "detail"}>
          {detailVisited && <><p className="mb-4 text-sm text-text-muted">这里编辑首页「关于我」。单件作品的制作笔记请在作品列表中编辑。</p><DetailSectionsEditor showMsg={showMsg} onStatusChange={setDetail} /></>}
        </div>
        <div id="admin-panel-documents" role="tabpanel" aria-labelledby="admin-tab-documents" className="animate-fade-up" hidden={tab !== "documents"}>
          {documentsVisited && (
            <DocumentDownloadPanel onUploading={(busy) => setDocumentUploads((count) => count + (busy ? 1 : -1))} />
          )}
        </div>
        <div id="admin-panel-add" role="tabpanel" aria-labelledby="admin-tab-add" hidden={tab !== "add"}>
          {tab === "add" && <AddWorkForm draftId={draftId} {...editorProps} />}
        </div>
        <div id="admin-panel-works" role="tabpanel" aria-labelledby="admin-tab-works" className={editing ? "" : "animate-fade-up"} hidden={selectedTab !== "works"}>
          {tab === "works" && worksLoadFeedback}
          {tab === "works" && draftsFailed && (
            <p role="alert" className="mb-4 text-sm text-text-muted">
              私有草稿加载失败 <button type="button" className="text-accent" onClick={() => void refreshDrafts()}>重试加载草稿</button>
            </p>
          )}
          {tab === "works" && (worksStatus === "ready" || works.length > 0) && (
            <WorkList
              works={works}
              onDelete={setPendingDelete}
              onTogglePin={togglePin}
              drafts={drafts}
              onDraft={(id, preview) => openEditor(id, "add", preview)}
              onEdit={(id, preview) => openEditor(id, "edit", preview)}
              onReorder={moveWork}
              disabled={workBusy || worksStatus !== "ready"}
            />
          )}
          {tab === "edit" && editingId && (
            <div ref={editPanelRef} tabIndex={-1} role="region" aria-label="编辑作品" className="outline-none">
              <EditWorkForm workId={editingId} {...editorProps} />
            </div>
          )}
        </div>
        <div id="admin-panel-visitors" role="tabpanel" aria-labelledby="admin-tab-visitors" className="animate-fade-up" hidden={tab !== "visitors"}>
          {tab === "visitors" && <VisitorsPanel />}
        </div>
        <div id="admin-panel-storage" role="tabpanel" aria-labelledby="admin-tab-storage" className="animate-fade-up" hidden={tab !== "storage"}>
          {tab === "storage" && worksLoadFeedback}
          {tab === "storage" && (
            <StoragePanel
              works={worksStatus === "ready" || works.length > 0 ? works : null}
              onMaintenance={() => void runMaintenance(false)}
              maintenanceRunning={maintenanceRunning}
            />
          )}
        </div>

        <ConfirmDialog
          open={reloadIntro}
          title="重新加载个人介绍"
          body="加载成功后，最新介绍会替换你在这里的修改。"
          confirmText="放弃并重新加载"
          onCancel={() => setReloadIntro(false)}
          onConfirm={() => { setReloadIntro(false); void loadIntro(true); }}
        />
        <ConfirmDialog
          open={pendingLeave !== null}
          title="放弃未保存的介绍"
          body={`${[introDirty && "个人介绍", detail.dirty && "详细介绍"].filter(Boolean).join("和")}还有修改未保存，离开后会丢失。`}
          confirmText="放弃并离开"
          onCancel={() => setPendingLeave(null)}
          onConfirm={() => {
            setPendingLeave(null);
            if (pendingLeave === "logout") void logout();
            else router.push("/");
          }}
        />
        <ConfirmDialog
          open={!!pendingDelete}
          title="删除作品"
          body={pendingDelete ? `将删除《${pendingDelete.title}》以及关联的 R2 图片，此操作无法在后台撤销。` : ""}
          confirmText={workBusy ? "删除中…" : "删除"}
          busy={workBusy}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => pendingDelete && deleteWork(pendingDelete)}
        />
        <ConfirmDialog
          open={pendingTab !== null}
          title="放弃作品修改"
          body="离开会丢弃尚未保存的修改。已保存的草稿和已发布作品会保留。"
          confirmText="放弃并离开"
          onCancel={() => setPendingTab(null)}
          onConfirm={() => {
            if (!pendingTab) return;
            openMainTab(pendingTab);
            setPendingTab(null);
          }}
        />
      </main>
    </LazyMotion>
  );
}
