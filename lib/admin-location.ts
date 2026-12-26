export const MAIN_TABS = ["works", "add", "intro", "detail", "documents", "visitors", "storage"] as const;
export type MainTab = typeof MAIN_TABS[number];

export function isMainTab(value?: string | null): value is MainTab {
  return typeof value === "string" && MAIN_TABS.includes(value as MainTab);
}

export function validEditorId(value?: string | null) {
  return value && /^[a-zA-Z0-9_-]{1,80}$/.test(value) ? value : undefined;
}

export function safeAdminRedirect(raw: string | null) {
  if (!raw?.startsWith("/admin") || raw.includes("\\")) return "/admin";
  const { pathname, searchParams } = new URL(raw, "https://admin.invalid");
  if (pathname === "/admin/totp-setup") return pathname;
  if (pathname !== "/admin") return "/admin";

  const tab = searchParams.get("tab");
  if (tab === "edit") {
    const work = validEditorId(searchParams.get("work"));
    return work ? `/admin?tab=edit&work=${work}` : "/admin";
  }
  if (!isMainTab(tab)) return "/admin";
  const draft = tab === "add" && validEditorId(searchParams.get("draft"));
  return draft ? `/admin?tab=add&draft=${draft}` : `/admin?tab=${tab}`;
}
